# Pi-Wartung (Winterbetrieb)

Wöchentlicher Neustart beider Pis, nur wenn das Boot still liegt (SOG < 0,5 kn, aktuelle Daten),
keine Ankerwache läuft und kein Alarm ansteht. Sonst wird auf die nächste Woche verschoben.

- OpenCPN-Pi (.112): sonntags 12:00
- SignalK-Pi (.100): sonntags 12:20 (versetzt, damit Tailscale währenddessen über den OpenCPN-Pi läuft)

Installation je Pi (`WHEN` = `Sun 12:00` bzw. `Sun 12:20`):

```bash
scp suki-weekly-reboot suki-weekly-reboot.service admin@PI:/tmp/
ssh admin@PI 'sudo install -m 755 /tmp/suki-weekly-reboot /usr/local/sbin/ && sudo install -m 644 /tmp/suki-weekly-reboot.service /etc/systemd/system/ \
  && printf "[Unit]\nDescription=SUKI weekly reboot timer\n\n[Timer]\nOnCalendar=WHEN\nPersistent=false\n\n[Install]\nWantedBy=timers.target\n" | sudo tee /etc/systemd/system/suki-weekly-reboot.timer \
  && sudo systemctl daemon-reload && sudo systemctl enable --now suki-weekly-reboot.timer'
```

Prüfen: `suki-weekly-reboot --dry-run`, Protokoll: `journalctl -t suki-weekly-reboot`, nächster Lauf: `systemctl list-timers suki-weekly-reboot.timer`.

Hardware-Watchdog: systemd `RuntimeWatchdogSec=1min` ist auf beiden Pis bereits Standard (Debian 13).
Tailscale: beide Pis bieten 192.168.0.0/24 an (.100 primär, .112 Ersatz), Schlüsselablauf abgeschaltet.

## Alarm-Summer (SignalK-Pi .100)

Aktiver Piezo SFM-27 (3–24 V) an **GPIO17 = Pin 11 (+, rot)** und **GND = Pin 9 (−, schwarz)**. Der Dienst `suki-buzzer`
folgt dem Alarmton von Node-RED (`state.beep`, gleicher Takt wie das Mini Dash: voll 0,5 s an/aus, nachts kurzer Piep alle 2 s).
Quittieren am Display macht ihn still; „Sound“ aus in den Mini-Dash-Settings schaltet ihn mit ab.
Direkt am Pin läuft der Summer mit 3,3 V (leiser); lauter mit 12 V über ein kleines MOSFET-Modul, das GPIO17 schaltet.

```bash
scp suki-buzzer suki-buzzer.service admin@192.168.0.100:/tmp/
ssh admin@192.168.0.100 'sudo install -m 755 /tmp/suki-buzzer /usr/local/bin/ && sudo install -m 644 /tmp/suki-buzzer.service /etc/systemd/system/ \
  && sudo systemctl daemon-reload && sudo systemctl enable --now suki-buzzer'
```

Probeton (2 s): `sudo systemctl stop suki-buzzer; suki-buzzer --test; sudo systemctl start suki-buzzer`

## AIS-Upload-Wächter

`ais-upload-watchdog` (Timer alle 5 min) zählt per iptables-Regel die UDP-Pakete an MarineTraffic
(5.9.207.224:13975). Kommt 30 min lang nichts, obwohl Signal K eine frische eigene Position hat,
wird Signal K einmal neu gestartet und per Telegram gemeldet; Entwarnung, sobald wieder gesendet wird.

```bash
scp ais-upload-watchdog ais-upload-watchdog.service ais-upload-watchdog.timer ais-upload-watchdog.default admin@192.168.0.100:/tmp/
ssh admin@192.168.0.100 'sudo install -m 755 /tmp/ais-upload-watchdog /usr/local/bin/ && sudo install -m 644 /tmp/ais-upload-watchdog.{service,timer} /etc/systemd/system/ && sudo install -m 600 /tmp/ais-upload-watchdog.default /etc/default/ais-upload-watchdog && sudo systemctl daemon-reload && sudo systemctl enable --now ais-upload-watchdog.timer'
```

Telegram: `TG_TOKEN` und `TG_CHAT` in `/etc/default/ais-upload-watchdog` eintragen, dann
`sudo ais-upload-watchdog --test`. Zustand: `sudo ais-upload-watchdog --status`, Log: `journalctl -t ais-upload-watchdog`.

## Gegenseitiges Image-Backup (`pi-backup.sh`)
Läuft auf .100 (03:00) und .98 (05:00) per `pi-backup.timer` täglich, sichert aber nur alle 7 Tage
(`/etc/pi-backup.conf`, `INTERVAL_DAYS`) per `image-backup` auf die SSD des Partners (NFS, Slots A/B abwechselnd).
Installiert unter `/usr/local/sbin/pi-backup.sh`; diese Datei ist die Referenz.

- Vor dem Aktualisieren wird geprüft, ob die Root-Partition im Image noch für die Daten (+1 GB) reicht.
  Sonst wird das Image neu angelegt (`image-backup` vergrößert Images nicht und bricht mit „No space left“ ab).
  Reserve beim Neuanlegen: `EXTRA_MB` (seit 2026-12-01: 8000).
- Karten: .100 sichert seit 2026-12-04 **mit** Karten (Image ≈ 93 GB je Slot, GOAT-SSD 457 GB, einfachere Wiederherstellung). .98 schließt `/home/pi/Documents/charts/SUKI` (70 GB) per `EXCLUDE_DIRS` in `/etc/pi-backup.conf` aus (.100 hat nur 234 GB).
- Bei jedem Ende werden hängengebliebene Image-Mounts (`/tmp/img-backup-mnt`) und Loop-Geräte gelöst
  und die NFS-Freigabe ausgehängt.
- Log: `/var/log/pi-backup.log` bzw. `journalctl -u pi-backup`.
