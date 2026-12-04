# Installation auf anderen Booten

Diese Hilfe gehört zum Programm und wird bei jeder Programmänderung mit aktualisiert. Stand 04.12.2026. Ziel: dieselbe Software (Radar-App, chart-proxy, Node-RED-Flow, Hilfsdienste) auf einem fremden Boot installieren, ohne Code zu ändern. Alles Bootsspezifische steht in Konfiguration, nicht im Quelltext.

## 1. Erledigt (Dezember 2026)

| Was | Wo | Vorher |
|---|---|---|
| Bootsprofil: Name, MMSI, Rufzeichen, Länge, Breite, Rumpfform | `boat.json` im Datenordner des Pi, Setup → Boot | „SUKI“, 14,3 × 8,2 m, Trimaran-Umriss fest im Code |
| Polare: Diagramm, Tabelle bearbeiten, skalieren, Import (PredictWind, Tabelle/CSV) und Export (PredictWind, CSV, OpenCPN/qtVlm) | `polar.txt` im Datenordner, Setup → Polare | `public/polar.txt` (Neel 47) im App-Bundle |
| Geräte-Adressen: Starlink-Antenne; weitere Rechner zum Herunterfahren (Name, IP, SSH-Benutzer, z. B. OpenCPN-Pi, GOAT) | `boat.json` → `hosts`, `pis`, Setup → Netzwerk & Geräte; Abschalten unter Setup → System | `192.168.0.99`, `192.168.100.1` fest im Code |
| Bootsname in Kopfzeile, Logbuch-Druck, Funkspruch, GPX, Starlink-Warnung | aus dem Profil | „SUKI“ fest |
| Setup als Vollbild mit Themen | Kartenbereich, 10 Themen | lange Liste in der Seitenleiste |
| Eigene Karten, Coral-Atlas-Import und Offline-Revier (Kacheln des letzten Kartenausschnitts laden, Kachel-Speicher leeren) verwalten | Setup → Karten & Wetter | Seitenleiste Ebenen |
| Karten-Split: zwei Kartenbilder nebeneinander (A/B), B mit eigener Grundkarte und eigenen Ebenen, standardmäßig verlinkt (gleicher Zoom/Ausschnitt), per Link-Knopf in Bild B trennbar; Wischvergleich mit Trennstrich im Einzelbild | Split-Knopf in der Kopfzeile (Aus → Karte A/B → Wischvergleich → Radar A/B), Ebenen → Ansicht, „Bild B bearbeiten“; Bild B steht in der Karten-Konfiguration und damit in Presets | nur Radar-Split |
| Kartenleiste (OpenCPN-Stil) in jedem Kartenbild: schaltet die Offline-Karten des jeweiligen Bildes, zeigt nur Karten im Ausschnitt dieses Bildes; Balken gleichmäßig auf höchstens 3 Zeilen verteilt | unten im Bild A und B | nur Bild A, ungleich gefüllte Zeilen |
| Oberste Ebene je Bild (welche Karte alles darunter verdeckt, mit Deckkraft) unter „Bild A/B bearbeiten“ bzw. im Einzelbild über der Grundkarte | Seitenleiste Ebenen | nicht sichtbar |
| Seitenleiste Ebenen: oben nur Karten / Wetter; Wetter unterteilt in GRIB (Downloads) / Online (Open-Meteo); Kartenfilter Offline / Online / Alle – Downloads jeweils zuerst | Seitenleiste Ebenen | drei Reiter Karten/Wetter/GRIB |
| Tablet/Touch: Tippflächen ≥ 40 px, größere Häkchen/Schieberegler, Kartenleiste 30 px hoch, kein Hängenbleiben von Hover, kein Auto-Zoom bei Eingabefeldern (iPad); auf schmalen Bildschirmen (< 700 px) legt sich die Seitenleiste über die Karte | automatisch bei Touch-Bedienung | Maus-Größen |
| Kachel-Speicher auf dem Pi: jede angesehene Kachel der speicherbaren Anbieter (OSM, OpenSeaMap, EOX, EMODnet, GEBCO …) bleibt erhalten, auch beim Zoomen in andere Gebiete; Obergrenze 10 GB (`CHART_CACHE_MAX_GB`), am längsten nicht angesehene Kacheln werden alle 6 h zuerst gelöscht. Nur-online-Anbieter (Esri, Google, Mapbox, Stadia, CARTO, MapTiler) werden laut Bedingungen nicht gespeichert | `pi/chart-proxy/cachelimit.mjs`, Setup → Karten & Wetter | ohne Grenze |
| Geräte-Sicherung: Anzeige-, Alarm- und Ebenen-Einstellungen eines Tablets unter einem Gerätenamen auf dem Pi sichern und auf einem anderen Gerät wiederherstellen | `devbackup.json` im Datenordner, Setup → System | nur im Browser |
| Hochformat: Karten- und Radar-Split stehen übereinander statt nebeneinander; Setup zeigt die Themen als Zeile oben, sobald der Kartenbereich schmal ist (z. B. offene Seitenleiste) | automatisch | zwei schmale Streifen, Setup-Inhalt nur 200 px breit |
| CSRF-Schutz: nginx weist ändernde Anfragen ab, die eine fremde Webseite auslöst (Sec-Fetch-Site: cross-site) | `pi/nginx-radar-station.conf` | ungeschützt |
| Anzeigemodus Tag → Dämmerung → Nacht über einen Knopf (Mond im Tagmodus, Sonne bei Dämmerung/Nacht), Taste N | Kopfzeile | Knopf nur Dämmerung ↔ Nacht |
| Ebenen: eine Liste für Online- und Offline-Karten, nach Typ gruppiert (Seekarten, Satellit, Tiefe, Overlays) oder in Zeichenreihenfolge; Filter Alle/Online/Offline, Favoriten | Seitenleiste Ebenen | zwei getrennte Listen API/Lokal |

Leere Profilfelder fallen auf SignalK zurück (`name`, `mmsi`, `design.*`). Jeder weitere Rechner braucht den Abschalt-Schlüssel des Pi (`~/.ssh/power_opencpn.pub`) in seiner `authorized_keys` mit `command="sudo systemctl poweroff",restrict` – der Schlüssel kann dort nichts anderes.

## 2. Noch fest verdrahtet (Inventar)

Wichtigkeit: **A** = blockiert eine Installation auf einem anderen Boot, **B** = falsches Verhalten oder SUKI-Name sichtbar, **C** = nur kosmetisch oder intern.

### Node-RED-Flow (`esp32-mini-dashboard/nodered/build_flow.py`)
- **A** Pi-Adresse `192.168.0.100` für Node-RED und SignalK (REST + WebSocket). Auf dem Pi selbst reicht `127.0.0.1`.
- **A** Cerbo-GX-MQTT `192.168.0.116`. Gehört ins Bootsprofil, leer = kein Victron.
- **A** Supabase-Funktion `mfd-anchor` mit Projekt-URL und **Bootsschlüssel im Quelltext** (`MFD_KEY`). Muss aus dem Repo heraus in eine Geheimnis-Datei auf dem Pi (siehe 4).
- **B** MMSI-Rückfall `211897610` (eigene Schiffe aus der AIS-Liste filtern). Aus dem Bootsprofil lesen.
- **C** Pfade `/home/admin/esp-dash/…`, User-Agent „SUKI-MiniDash“.
- Die Grenzwerte (Batterie, Wind, Tanks, Motor, Kraftstoffkurve) sind schon über `config.json` und die Einstellseite änderbar.

### Dienste auf dem Pi
- **A** `cortex-bridge`: Vesper-Cortex-IP `192.168.0.117` fest. Ins Bootsprofil, leer = Dienst aus.
- **A** `mayara` unterstützt nur Navico-Radare (HALO/Broadband). Boote mit Garmin, Raymarine oder Furuno haben kein Radarbild. Die App muss dann ohne Radar sauber laufen (Karte, AIS, Alarme). Das prüfen und den RDR-Chip ausblenden.
- **B** `suki-button`, `suki-buzzer`, `suki-netacct`, SignalK-Plugins `signalk-plugin-suki-*`: nur Namen, umbenennen mit Übergang.
- **B** `pi-backup` und `chart-sync`: Partner-Pi (`.98`, `.112`) fest in `/etc/pi-backup.conf` bzw. im Sync-Skript. Gehört in die Installer-Abfrage, denn fremde Boote haben oft nur einen Pi.
- **C** Pfade `/home/admin/...` in Service-Dateien, nginx-Konfiguration und `deploy.sh`. Der Installer setzt sie aus `$HOME`.

### ESP32-Anzeigen
- **B** Server-Adresse `192.168.0.100` in `secrets.h` bzw. `build.sh`. WLAN und feste IP sind schon über die Setup-Seite bzw. den Setup-AP einstellbar. Die Server-Adresse gehört dort mit hinein (Standard: Gateway oder mDNS-Name `radar.local`).

### Radar-App (Rest)
- **C** localStorage-Schlüssel `suki-…`: intern und unsichtbar. Umbenennen nur mit Übernahme der alten Werte, sonst verliert jedes Gerät seine Einstellungen.
- **C** macOS-Helfer „SUKI PredictWind Sync“ (`public/pw-sync/install.sh`): App-Name und Pi-Adresse. Der Installer sollte die Pi-Adresse beim Download einsetzen.
- **C** `public/mfd/` (B&G-Seite): Name „SUKI“ in der Oberfläche.

## 3. Supabase

Die Pro-App ist schon mandantenfähig (`create-boat`, Daten je `boat_id`, Zeilenrechte). Für weitere Boote gibt es zwei Wege:

| | Ein Projekt für alle Boote (empfohlen für Boote, die du betreust) | Eigenes Projekt je Eigner |
|---|---|---|
| Einrichtung | `create-boat` im bestehenden Projekt, neuer `mfd_api_key` je Boot | neues Projekt, Migrationen + Functions deployen |
| Daten | bei dir, getrennt über `boat_id` + RLS | beim Eigner |
| Kosten | ein Projekt (Limits beachten: Edge-Function-Aufrufe, DB-Größe) | je Boot ein Projekt (Free-Tier pausiert nach Inaktivität!) |
| Wartung | ein Deploy für alle | jedes Projekt einzeln aktualisieren |

Auf dem Pi stehen dann nur noch **Projekt-URL + Bootsschlüssel**, nie der Service-Role-Key. Wichtig: Der Ankeralarm läuft über Supabase. Ohne Internet greift der lokale Rückfall in Node-RED (`anchorLocalFallback`). Das muss bei jeder Installation eingeschaltet sein.

## 4. Zielbild

1. **Ein Konfigurationsort auf dem Pi**
   - `boat.json`: öffentlich, die App darf es lesen. Name, Kennungen, Maße, Rumpf, Geräte-Adressen (SignalK, Cerbo, Cortex, OpenCPN, Starlink, Plotter, Partner-Pi), vorhandene Module.
   - `secrets.json` (Modus 0600, nie über HTTP lesbar): Supabase-URL + Bootsschlüssel, Telegram-Token, Karten- und Wetter-Keys. Die Karten-Keys liegen heute schon in `keys.json`.
   - chart-proxy, Node-RED (über eine Umgebungsvariable bzw. Datei statt Konstanten in `build_flow.py`), cortex-bridge und Backup lesen daraus.
2. **Installer** `install.sh` für einen frischen Pi (Raspberry Pi OS Lite 64 Bit)
   - Node 22, nginx, SignalK, Node-RED, chart-proxy, Radar-App.
   - Optionale Module abfragen: Radar (nur Navico), Victron, Vesper Cortex, Starlink, ESP-Anzeigen, Helm-Taste, Partner-Pi für Backups und Karten-Sync.
   - Pfade aus `$HOME`, kein fester Benutzer `admin`.
3. **Ersteinrichtung in der App**: Wenn `boat.json` leer ist, öffnet sich Setup → Boot automatisch und fragt Name, MMSI, Maße und Polare ab.
4. **Nicht vorhandene Hardware ausblenden**: kein Radar → kein RDR-Chip und keine Radar-Bedienung; kein Victron → keine Energie-Kacheln; kein Cortex → nur eigene AIS-Berechnung.
5. **Updates je Boot**: versionierte Pakete (Git-Tag), auf dem Pi mit einem Befehl einspielen, statt von deinem Mac aus per `deploy.sh` zu verteilen.

## 5. Darauf achten

- **Karten**: Die Navionics-Dateien aus dem Chart Locker sind für deinen privaten Gebrauch heruntergeladen. Nicht mitinstallieren oder weitergeben, jedes Boot lädt seine eigenen. Bei OSM, OpenSeaMap und Esri gelten die Nutzungsbedingungen je Installation, das betrifft User-Agent und Cache.
- **API-Schlüssel**: Jedes Boot braucht eigene Schlüssel (Open-Meteo, Google, Copernicus, PredictWind, MarineTraffic-Station). Ein gemeinsamer Schlüssel verrechnet alle Boote über dein Konto.
- **AIS-Weiterleitung**: MarineTraffic, VesselFinder usw. vergeben Stationen je Boot. Eigene MMSI und Rufzeichen kommen aus dem Bootsprofil.
- **Radar senden**: Die App schaltet das Radar nie selbst ein. Das bleibt so, und auf fremden Booten erst recht.
- **Haftung**: Alarme (Anker, Kollision, Küste, Wasser) sind Hilfsmittel. Eine kurze Einweisung und ein Hinweis in der App für fremde Crews sind sinnvoll.
- **Fernwartung**: Jedes Boot hängt am Tailscale-Netz des Eigners, nicht an deinem. Du wirst dort eingeladen.
- **Sprache und Einheiten**: Die Oberfläche ist Englisch/Deutsch. Einheiten (kn, m, °C, l) sind heute fest. Für US-Boote kämen ft, gal und °F dazu.
- **Datenschutz**: Ankerplatz-Logbuch, Freunde-Liste und Wachpläne gehören dem Boot. Bei einem Ein-Projekt-Supabase gilt dafür Auftragsverarbeitung.

## 6. Reihenfolge (Vorschlag)

1. `secrets.json` + Node-RED-Konstanten aus `build_flow.py` ins Bootsprofil, MFD-Schlüssel aus dem Repo entfernen. Das ist das größte Risiko: ein Geheimnis im Quelltext.
2. Cerbo, Cortex und Partner-Pi ins Bootsprofil; Module, die nicht konfiguriert sind, aus.
3. Radar optional machen (App ohne mayara sauber).
4. `install.sh` + Ersteinrichtung.
5. Umbenennen `suki-*` (Dienste, Plugins, localStorage mit Übernahme).
6. ESP-Firmware: Server-Adresse in die Setup-Seite.
