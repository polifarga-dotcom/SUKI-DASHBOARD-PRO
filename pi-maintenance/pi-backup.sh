#!/bin/bash
# Image-Backup dieses Pi auf die SSD des Partner-Pi (per NFS).
#
# Wird täglich vom systemd-Timer gestartet, sichert aber nur, wenn das
# letzte erfolgreiche Backup mindestens INTERVAL_DAYS alt ist. So klappt es
# auch, wenn das Boot am geplanten Tag ausgeschaltet war.
#
# Aufruf:  sudo pi-backup.sh           (normal, wie der Timer)
#          sudo pi-backup.sh --force   (sofort sichern, Intervall + Fahrt-Check ignorieren)

set -uo pipefail

CONF=/etc/pi-backup.conf
STATE_DIR=/var/lib/pi-backup
LOG=/var/log/pi-backup.log
MNT=/mnt/partner
REMOTE_DIR=/mnt/backup-store

FORCE=0
[ "${1:-}" = "--force" ] && FORCE=1

[ "$EUID" -eq 0 ] || { echo "Bitte mit sudo starten."; exit 1; }
[ -r "$CONF" ] || { echo "Konfiguration $CONF fehlt (install.sh ausführen)."; exit 1; }
# shellcheck source=/dev/null
. "$CONF"

mkdir -p "$STATE_DIR" "$MNT"
exec > >(tee -a "$LOG") 2>&1

log() { echo "$(date '+%F %T') [$HOST_TAG] $*"; }

# Nur eine Instanz gleichzeitig
exec 9>/run/pi-backup.lock
flock -n 9 || { log "Backup läuft bereits – Abbruch."; exit 0; }

# --- 1. Ist ein Backup fällig? ---------------------------------------------
LAST_OK=$(cat "$STATE_DIR/last-success" 2>/dev/null || echo 0)
AGE_DAYS=$(( ( $(date +%s) - LAST_OK ) / 86400 ))
if [ "$FORCE" -eq 0 ] && [ "$AGE_DAYS" -lt "$INTERVAL_DAYS" ]; then
    exit 0
fi
log "Backup fällig (letztes erfolgreiches vor $AGE_DAYS Tagen)."

# --- 2. Boot in Fahrt? Dann nicht sichern ----------------------------------
# Liefert Exit 0, wenn Signal K eine aktuelle Fahrt über Grund > MAX_SOG_KN meldet.
# Keine/alte Daten oder Signal K nicht erreichbar => gilt als "nicht in Fahrt".
underway() {
    python3 - "$SIGNALK_URL" "$MAX_SOG_KN" <<'EOF'
import datetime, json, sys, urllib.request
url, max_kn = sys.argv[1], float(sys.argv[2])
try:
    with urllib.request.urlopen(url + "/signalk/v1/api/vessels/self/navigation/speedOverGround", timeout=5) as r:
        d = json.load(r)
except Exception:
    sys.exit(1)
v, ts = d.get("value"), d.get("timestamp")
if v is None:
    sys.exit(1)
if ts:
    t = datetime.datetime.fromisoformat(ts.replace("Z", "+00:00"))
    if (datetime.datetime.now(datetime.timezone.utc) - t).total_seconds() > 120:
        sys.exit(1)
sys.exit(0 if v * 1.943844 > max_kn else 1)
EOF
}

if [ "$FORCE" -eq 0 ] && underway; then
    log "Boot ist in Fahrt (SOG > $MAX_SOG_KN kn) – Backup verschoben."
    exit 0
fi

# --- 3. Partner erreichbar? (nach dem Booten bis zu 2 Minuten warten) ------
for _ in $(seq 1 24); do
    ping -c1 -W2 "$PARTNER_IP" >/dev/null 2>&1 && break
    sleep 5
done
if ! ping -c1 -W2 "$PARTNER_IP" >/dev/null 2>&1; then
    log "FEHLER: Partner $PARTNER_IP nicht erreichbar."
    exit 1
fi

# --- 4. Aufräumen bei jedem Ende (auch bei Fehler/Abbruch) ------------------
STOPPED=()
# Start in derselben Reihenfolge wie gestoppt: Ein .socket muss vor seinem
# .service laufen, sonst verweigert systemd den Socket ("already active").
start_stopped_services() {
    for s in "${STOPPED[@]}"; do
        systemctl start "$s" && log "Dienst gestartet: $s"
    done
    STOPPED=()
}
# Nach dem Backup: läuft alles wieder, was vorher lief? Fehlendes neu starten.
SNAPSHOT=""
running_units() {
    systemctl list-units --type=service --state=running --no-legend --plain | awk '{print $1}'
    systemctl list-units --type=socket --state=active --no-legend --plain | awk '{print $1}'
}
restart_unit() {
    local u=$1 svc
    if [[ "$u" == *.socket ]]; then
        # Socket kann nur binden, wenn sein Service nicht schon den Port hält
        svc="${u%.socket}.service"
        systemctl stop "$svc"
        systemctl start "$u"
        systemctl start "$svc"
    else
        systemctl start "$u"
    fi
}
verify_services() {
    [ -n "$SNAPSHOT" ] || return 0
    local u missing=() pass
    for pass in 1 2 3; do
        sleep 15
        missing=()
        for u in $SNAPSHOT; do
            systemctl is-active --quiet "$u" || missing+=("$u")
        done
        [ "${#missing[@]}" -eq 0 ] && { log "Kontrolle: alle Dienste laufen wieder."; SNAPSHOT=""; return 0; }
        [ "$pass" -lt 3 ] || break
        for u in "${missing[@]}"; do
            log "WARNUNG: $u läuft nicht – starte neu (Versuch $pass)."
            restart_unit "$u"
        done
    done
    log "FEHLER: Diese Dienste laufen nach dem Backup NICHT: ${missing[*]}"
    SNAPSHOT=""
    return 1
}
# Reste von image-backup lösen (bei einem Fehler bleibt dessen Image-Mount samt Loop-Gerät hängen und
# blockiert dann auch das Aushängen der NFS-Freigabe)
release_image() {
    local t l
    for t in $(findmnt -rn -o TARGET | grep '^/tmp/img-backup-mnt'); do
        umount "$t" || umount -l "$t"
        log "Aufgeräumt: $t ausgehängt."
    done
    for l in $(losetup -n -O NAME,BACK-FILE 2>/dev/null | awk -v m="$MNT/" 'index($2, m) == 1 {print $1}'); do
        losetup -d "$l" && log "Aufgeräumt: $l gelöst."
    done
}
cleanup() {
    start_stopped_services
    verify_services
    release_image
    mountpoint -q "$MNT" && { umount "$MNT" || log "WARNUNG: $MNT ließ sich nicht aushängen."; }
}
trap cleanup EXIT
trap 'log "Abgebrochen."; exit 1' INT TERM

# --- 5. Partner-SSD einhängen ----------------------------------------------
if ! mount -t nfs -o rw,hard,timeo=600 "$PARTNER_IP:$REMOTE_DIR" "$MNT"; then
    log "FEHLER: NFS-Freigabe $PARTNER_IP:$REMOTE_DIR lässt sich nicht einhängen."
    exit 1
fi

# --- 6. Slot A/B wählen (abwechselnd, das ältere wird überschrieben) -------
LAST_SLOT=$(cat "$STATE_DIR/last-slot" 2>/dev/null || echo B)
if [ "$LAST_SLOT" = A ]; then SLOT=B; else SLOT=A; fi
IMG="$MNT/${HOST_TAG}-${SLOT}.img"

# Zusätzlich ausgeschlossene Ordner (EXCLUDE_DIRS in $CONF, Leerzeichen-getrennt, absolute Pfade).
# Gedacht für große, anders gesicherte Daten – z. B. Seekarten, die per chart-sync auf dem Partner liegen.
IB_EXCL=(); DU_EXCL=()
for d in ${EXCLUDE_DIRS:-}; do
    case "$d" in /?*) IB_EXCL+=(-o "--exclude=$d"); DU_EXCL+=("--exclude=$d") ;; *) log "WARNUNG: EXCLUDE_DIRS-Eintrag '$d' ist kein absoluter Pfad – ignoriert." ;; esac
done
[ ${#DU_EXCL[@]} -gt 0 ] && log "Ausgeschlossen: ${EXCLUDE_DIRS}"

# Belegter Platz, den image-backup kopiert (gleiche Ausschlüsse wie image-backup), in MB
data_mb() { du -xsm --exclude=/mnt --exclude=/tmp --exclude=/var/swap --exclude=/media --exclude=/proc --exclude=/sys --exclude=/run --exclude=/dev "${DU_EXCL[@]}" / 2>/dev/null | cut -f1; }
# Größe der Root-Partition (Nr. 2) im Image, in MB
img_root_mb() { local v; v=$(sfdisk -J "$1" 2>/dev/null | python3 -c 'import json,sys; p=json.load(sys.stdin)["partitiontable"]["partitions"]; print(p[1]["size"]*512//1048576)' 2>/dev/null); echo "${v:-0}"; }

# Ist das vorhandene Image zu klein für die inzwischen gewachsenen Daten? Dann neu anlegen:
# image-backup vergrößert ein Image beim Aktualisieren nicht und bricht sonst mit "No space left" ab.
if [ -f "$IMG" ]; then
    DATA_MB=$(data_mb); ROOT_MB=$(img_root_mb "$IMG")
    if [ "$ROOT_MB" -eq 0 ]; then
        log "WARNUNG: Partitionsgröße von $(basename "$IMG") nicht lesbar – aktualisiere ohne Größenprüfung."
    elif [ "$ROOT_MB" -lt $(( DATA_MB + 1024 )) ]; then
        log "Image $(basename "$IMG") zu klein (${ROOT_MB} MB, Daten ${DATA_MB} MB) – wird neu erstellt."
        rm -f "$IMG"
    fi
fi

if [ ! -f "$IMG" ]; then
    # Größe aus den tatsächlich gesicherten Daten (ohne EXCLUDE_DIRS), nicht aus df – sonst wäre das Image so groß wie mit Karten
    USED_MB=$(data_mb)
    INIT_MB=$(( USED_MB + USED_MB / 10 + 1024 ))
    FREE_MB=$(df --output=avail -BM "$MNT" | tail -1 | tr -dc '0-9')
    NEED_MB=$(( INIT_MB + EXTRA_MB + 1024 ))
    if [ "$FREE_MB" -lt "$NEED_MB" ]; then
        log "FEHLER: Zu wenig Platz auf Partner-SSD ($FREE_MB MB frei, ~$NEED_MB MB nötig)."
        exit 1
    fi
fi

# --- 7. Dienste mit Datenbanken kurz anhalten ------------------------------
[ -n "$STOP_SERVICES" ] && SNAPSHOT=$(running_units)
for s in $STOP_SERVICES; do
    if ! systemctl cat "$s" >/dev/null 2>&1; then
        log "Hinweis: Dienst $s existiert nicht – übersprungen."
    elif systemctl is-active --quiet "$s"; then
        systemctl stop "$s" && STOPPED+=("$s") && log "Dienst gestoppt: $s"
    fi
done

# --- 8. Image erstellen bzw. inkrementell aktualisieren ---------------------
START=$(date +%s)
if [ -f "$IMG" ]; then
    log "Aktualisiere $(basename "$IMG") ..."
    image-backup "${IB_EXCL[@]}" "$IMG"
else
    log "Erstelle neues Image $(basename "$IMG") (${INIT_MB} MB + ${EXTRA_MB} MB Reserve) ..."
    image-backup "${IB_EXCL[@]}" --initial "$IMG,$INIT_MB,$EXTRA_MB"
fi
RC=$?

# Dienste sofort wieder starten und kontrollieren, nicht erst am Ende
start_stopped_services
verify_services || SERVICES_FAILED=1

if [ "$RC" -ne 0 ]; then
    log "FEHLER: image-backup beendet mit Code $RC. Slot $SLOT ist evtl. unbrauchbar, das andere Image ist unverändert."
    exit 1
fi

# --- 9. Erfolg festhalten (auch auf der Partner-SSD, für den Ernstfall) ----
DUR=$(( ( $(date +%s) - START ) / 60 ))
SIZE=$(du -h --apparent-size "$IMG" | cut -f1)
NOW=$(date '+%F %T')
cat > "$MNT/LETZTES-BACKUP-${HOST_TAG}.txt" <<EOF
Neuestes Image von $HOST_TAG ($(hostname), $(hostname -I | awk '{print $1}')):
  $REMOTE_DIR/${HOST_TAG}-${SLOT}.img
  erstellt: $NOW   Größe: $SIZE   Dauer: ${DUR} min
Vorheriges Image (Reserve): $REMOTE_DIR/${HOST_TAG}-${LAST_SLOT}.img
EOF
sync

date +%s > "$STATE_DIR/last-success"
echo "$SLOT" > "$STATE_DIR/last-slot"
log "Fertig: Slot $SLOT, $SIZE, ${DUR} min."
# Image ist gut, aber ein Dienst kam nicht zurück: Unit als fehlgeschlagen markieren
[ "${SERVICES_FAILED:-0}" -eq 0 ] || exit 2
exit 0
