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
| Ankeralarm setzen (Alarme → Anker): „Anker fällt jetzt“ beim Fallenlassen, Ankerposition = Bugposition, Radius 6 × Tiefe. „Über Kettenlänge setzen“, wenn die Kette schon draußen ist: Ankerposition = Boot + Kettenlänge in der eingestellten Peilung (folgt dem Kurs, bis von Hand verschoben), Radius aus dem Regler. „Wiederherstellen“ holt den zuletzt aktiven Ankeralarm zurück. Der Ankeralarm der Vesper Cortex wird nicht mitgesetzt | Node-RED → Supabase `mfd-anchor`, ohne Internet lokaler Rückfall; `AnchorCard.svelte` | gleicher Alarm auf allen Geräten |
| Komplett-Sicherung: „Sicherung erstellen“ lädt eine Datei `suki-backup-JJJJ-MM-TT.json.gz` mit allen App-Daten des Pi (Verbrauch, Logbuch, Kielspur, Routen, Ankerplätze, Wachplan, Lagerhaltung, Alarme, Geräte-Sicherungen, Mini-Dash-Einstellungen) und den Einstellungen dieses Geräts, zum Ablegen in einem Cloud-Speicher. „Aus Datei wiederherstellen“ ersetzt die enthaltenen Dateien (neuere, nicht enthaltene bleiben), legt vorher eine Sicherheitskopie auf dem Pi ab (die letzten 3 bleiben) und startet chart-proxy und Node-RED kurz neu. Neue Datendateien kommen automatisch mit; nicht enthalten sind Karten, Caches, PredictWind-Spiegel, API-Schlüssel, SignalK-Token und WLAN-Zugangsdaten. Dateien über 20 MB werden übersprungen und gemeldet | chart-proxy `backup.mjs`, Sicherheitskopien unter `backups/` im Datenordner; Setup → System | nur im Browser |
| Geräte-Sicherung: Anzeige-, Alarm- und Ebenen-Einstellungen eines Tablets unter einem Gerätenamen auf dem Pi sichern und auf einem anderen Gerät wiederherstellen | `devbackup.json` im Datenordner, Setup → System | nur im Browser |
| Hochformat: Karten- und Radar-Split stehen übereinander statt nebeneinander; Setup zeigt die Themen als Zeile oben, sobald der Kartenbereich schmal ist (z. B. offene Seitenleiste) | automatisch | zwei schmale Streifen, Setup-Inhalt nur 200 px breit |
| CSRF-Schutz: nginx weist ändernde Anfragen ab, die eine fremde Webseite auslöst (Sec-Fetch-Site: cross-site) | `pi/nginx-radar-station.conf` | ungeschützt |
| Anzeigemodus Tag → Dämmerung → Nacht über einen Knopf (Mond im Tagmodus, Sonne bei Dämmerung/Nacht), Taste N | Kopfzeile | Knopf nur Dämmerung ↔ Nacht |
| Instrumenten-Boxen frei auf der Karte: im Instrumente-Editor zweite Checkbox „Karte“; jede Box einzeln mit Maus oder Finger verschiebbar, gleiches Aussehen wie in der Seitenleiste | Seitenleiste Instrumente → Anpassen; Auswahl und Lage je Gerät auf dem Pi (`devprefs.json`, Schlüssel = zufällige Geräte-ID im Browser) | nur in der Seitenleiste |
| Kacheln DTD, TTD und ETA: Distanz, Zeit und Ankunft bis zum Ziel bei VMG. Ziel ist das Ende der aktiven Route (Rest über alle Wegpunkte), ohne Route der Zielmarker aus dem Instrumente-Tab; ETA ab morgen mit Wochentag | Seitenleiste Instrumente → Anpassen, auch als Box auf der Karte | — |
| Ebenen-Presets speichern alles zur Kartenansicht: Grundkarte, alle Ebenen mit Deckkraft und Versatz (auch Wetter), Seezeichen, Bild B des Splitscreens, dazu Zoom, Radar-Deckkraft, Karte an/aus, Deckkraft der ganzen Karte, Split-Modus (Aus/Split/Wischen), Kopplung A/B und Wischposition. Ältere Presets ohne diese Felder lassen sie unverändert | Ebenen → Presets; auf dem Pi für alle Geräte (`presets.json`) | Split-Modus und Karte an/aus wurden nicht gespeichert |
| AIS-Details: Link zu VesselFinder per MMSI und zu MarineTraffic als Karte an der Position des Ziels (MarineTraffic hat keine Schiffsseite per MMSI mehr; es geht nur die Position hin). Nur bei Schiffs-MMSI, nicht SART/MOB/AtoN. Normale Links, die App fragt nichts im Hintergrund ab; die MMSI geht erst beim Antippen an den Dienst, ohne Referrer | Seitenleiste Ziele → AIS-Ziel wählen | keine Links |
| Fusion-Radio steuern: Seitenleisten-Tab „Radio“ mit Ein/Aus, Quelle, Titel oder Sender, Zurück/Wiedergabe/Weiter, Stumm und Lautstärke je Zone (0–24). Läuft über das SignalK-Plugin signalk-fusion-stereo (Alarmausgabe aufs Radio aus). Lesen ohne Anmeldung; zum Steuern einmal „Freigabe anfragen“ und in SignalK unter Security → Access Requests „SUKI app – Fusion radio“ mit Lese-/Schreibrecht freigeben. Token nur auf dem Pi (`sk-token.json`), der chart-proxy lässt nur Radio-Befehle durch | Seitenleiste → Radio; `pi/chart-proxy/fusion.mjs` | — |
| Kopfzeile: Wort „Radar“ entfernt; Einstellungen (Zahnrad) ganz rechts in der Kopfzeile statt als Seitenleisten-Tab | Kopfzeile | Setup-Tab in der Seitenleiste |
| Kopfzeile auf dem Handy (bis 700 px Breite): nur MOB, Sammelknopf STATUS (Farbe = schlechtester Zustand von SK, GPS, AIS, Starlink; Radar aus zählt nicht), laufende Wache mit Countdown, Stumm (nur wenn Töne aus), Glocke und Mehr-Menü mit Wachalarm, Seekarte, Split, Tag/Nacht, Alarmtöne stumm, Seitenleiste, Einstellungen und Update. HDG/COG/SOG/Tiefe/Position entfallen dort (Instrumenten-Boxen nutzen). Tablet und Desktop unverändert | Kopfzeile | Kopfzeile rechts abgeschnitten |
| CM93-Vektorkarten lagegenau: jedes Objekt bekommt den WGS84-Versatz der Abdeckungsfläche, in der es liegt (eine Zelle hat oft mehrere Flächen mit verschiedenem Versatz). Kachel-URL mit Renderer-Version, damit der Browser-Cache alte Kacheln nicht weiter zeigt | chart-proxy `cm93.mjs` | ein Versatz je Zelle, im Hafen Marina di Ragusa rund 130 m daneben, Handversatz half nicht |
| System-Screen (Batterie-Knopf in der Kopfzeile, auf dem Handy im Mehr-Menü): Energiefluss vom Cerbo GX wie Mini Dash (Landstrom, Wechselrichter/Lader, AC- und DC-Verbraucher, Solar, Hauptbatterie), alle Batterien mit Ladestand, Solar mit Tagesertrag und je MPPT, alle Tanks, Shelly-Schalter im Bord-LAN direkt schalten (ein Tipp, ohne Rückfrage). Shellys (Gen2, ohne Passwort) sucht der Pi selbst im eigenen /24 und merkt sie per ID; ändert sich die IP, sucht er bei Ausfall höchstens alle 10 min neu, oder per „Erneut suchen“ | Kopfzeile → System; chart-proxy `shelly.mjs`, Geräteliste `shelly.json`; Energie/Tanks aus Node-RED `/esp-dash/api/state` | nur Mini Dash und Pro App (Shelly über Cloud) |
| Verbrauchsstatistik (kleiner Diagramm-Knopf an Wasser, Diesel, Hauptbatterie und Solar im System-Screen; Fäkalientanks bewusst ohne Statistik, zu ungenau): heute, gestern, 7 Tage, 30 Tage, dieser und letzter Monat, Ø pro Tag, Zähler „seit Reset“ (Reset lässt den Tagesverlauf stehen), Balken der letzten 30 Tage. Tanks: Stand über 5 min geglättet (Mittel der mittleren Hälfte, gegen Schwappen), Totband 1 % bzw. mind. 2 l; fallend = Verbrauch, steigend = Tanken bzw. Wassermacher . Zusammenhängendes Befüllen wird als Ereignis mit Menge und l/h gelistet (abgeschlossen nach 30 min ohne Anstieg, ab 3 % bzw. 5 l). Batterie: geladen/entladen in kWh und Ah, Solar in kWh, kleinster Ladestand. Dazu dieses und letztes Jahr sowie ein Datumsfilter (Von/Bis, frei wählbar innerhalb der gespeicherten Tage). Tagesgrenze in Bordzeit; Tageswerte bleiben ab dem 1.1. des Vorjahres erhalten. Jahressummen je Tank und Batterie bleiben dauerhaft (Vergleich mit Vorjahren, z. B. Wassermacher-Produktion pro Jahr) und lassen sich einzeln löschen (Papierkorb, mit Rückfrage) | chart-proxy `usage.mjs`, Daten `usage.json`, alle 10 s aus Node-RED; Kopfzeile → System | keine Statistik |
| Solarstatistik: Ertrag in kWh aus den Tageszählern der Laderegler (Cerbo GX), Spitzenleistung, Ø pro Tag, gleiche Zeiträume, Datumsfilter, seit Reset und dauerhafte Jahressummen wie bei den Tanks; dazu Ertrag je Laderegler (MPPT) mit Anteil für den Datumsfilter. Gezählt wird der Zuwachs der Zähler, damit ein abweichender Mitternachts-Reset des Cerbo nichts doppelt zählt | chart-proxy `usage.mjs`, System-Screen → Solar | keine |
| Lagerhaltung (Kisten-Knopf in der Kopfzeile, auf dem Handy im Mehr-Menü), vier Reiter. Artikel: Name, Kategorie oder Unterkategorie, Lagerort (Raum oder Behälter in einem Raum), Menge mit Einheit aus der Einheitenliste, optional Mindestbestand, Mindesthaltbarkeit und Notiz. Minus/Plus ändert die Menge um 1; Antippen des Namens öffnet Bearbeiten, Umlagern (anderer Lagerort) und Löschen. Volltextsuche mit Live-Trefferliste über Name, Notiz, Kategorie, Raum und Behälter (alle Wörter müssen vorkommen), dazu Filter Raum, Behälter, Kategorie (Hauptkategorie schließt ihre Unterkategorien ein) und Status (Einkaufsliste = unter Mindestbestand mit fehlender Menge; abgelaufen oder läuft in 30 Tagen ab). Markierung rot = abgelaufen oder leer bei gesetztem Mindestbestand, gelb = läuft bald ab oder unter Mindestbestand; die Zahl am Kopfzeilen-Knopf zählt diese Artikel. Keine Alarme | chart-proxy `inventory.mjs`, Daten `inventory.json` im Datenordner (in der Komplett-Sicherung) | keine |
| Lagerhaltung → Räume: Räume selbst anlegen (z. B. Technikraum, Werkstatt, Gästekabine Steuerbord), darin Kisten, Schränke oder Regale. Umbenennen direkt im Feld; ein Behälter zieht per Raumauswahl samt Inhalt in einen anderen Raum um; „n Artikel“ zeigt den Inhalt. Löschen geht erst, wenn nichts mehr darin liegt (bei Kategorien und Einheiten: wenn nichts mehr sie benutzt). Reiter Kategorien: Hauptkategorien mit eigenen Unterkategorien (zwei Ebenen). Reiter Einheiten: Liste der Mengeneinheiten, im Artikel nur auswählbar. Anfangs vorgegeben: Lebensmittel, Getränke, Ersatzteile, Medizin, Haushalt, Sonstiges und Stk, kg, g, l, ml, Pkg; die erste Fassung (Einheit/Lagerort als Text) wird übernommen, der alte Lagerort-Text landet in der Notiz | Lagerhaltung → Räume, Kategorien, Einheiten | — |
| NFC-Tags an Kisten und Schränken: Link-Knopf bei Raum oder Behälter zeigt einen Link (…/#inv=ID). Ihn als URL-Eintrag auf einen NFC-Tag schreiben (z. B. App NFC Tools). Scannt das Telefon den Tag, öffnet der Browser die App direkt in der Lagerhaltung, gefiltert auf diesen Raum oder Behälter; neue Artikel landen dort. Funktioniert auf iPhone und Android ohne eigene App, Telefon im Bord-WLAN | Lagerhaltung → Räume → Link-Knopf | — |
| AIS-Sender-Warnung und Kopfzeilen-Knopf „AIS“: liest den Senderstatus der Vesper Cortex (TransponderStatus über `cortex-bridge`). Warnt bei Silent Mode (abschaltbar), kein eigener Positionsbericht seit X min (3–60, Standard 10), Antennenfehler/VSWR (abschaltbar), fehlendem GPS-Fix, Selbsttestfehler, fehlender MMSI oder ohne Status von der Cortex. Knopf grün = OK, orange = Problem; antippen zeigt Details je AIS-Kanal (Signal, RX/TX). Warnung quittierbar, auch auf Mini Dash und Cabin Watch | Alarme → AIS-Sender (Cortex), Einstellungen bordweit in Node-RED (`aisTxWarnOn`, `aisTxSilentWarn`, `aisTxVswrWarn`, `aisTxStaleMin`) | — |
| Antennen-Frühwarnung mit Lernphase: Die Cortex-Brücke bildet jede Stunde den Median des Antennenwerts (vswrLevel, Rohwert ohne Einheit) und lernt 7 Tage (mind. 100 Stundenwerte) den Normalwert von SUKI (Median der letzten 30 Tage). Danach Warnung „Antenne schlechter als üblich“, wenn die letzten 6 Stunden um X % darüber liegen (20–300 %, Standard 50). Keine absolute Gut/Schlecht-Einstufung, weil Vesper den Wert nicht dokumentiert. Lernstand und Abweichung im AIS-Popup | Alarme → AIS-Sender (Cortex) → Frühwarnung; Daten `/home/admin/cortex-bridge/vswr.json`; Node-RED `aisTxTrendOn`, `aisTxTrendPct` | — |
| Vitalwerte der Rechner (Temperatur, Last je Kerne, RAM, Platte, Laufzeit, Unterspannung/Drosselung) alle 5 min, unter jedem Abschalt-Knopf; orange ab den Grenzen unter Alarme → Zustand SignalK-Pi. Dieser Pi misst sich jede Minute; Unterspannung, Drosselung oder überschrittene Grenzen (Vorgabe 75 °C, 90 % RAM/Platte, Last 1,5 je Kern) melden eine Warnung in der App sowie auf Mini Dash und Cabin Watch (Node-RED liest die Werte über die Küstenwache-Abfrage; Grenzen bordweit in Node-RED-`config.json`) | Setup → System; dieser Pi lokal, weitere Rechner per Schlüssel `~/.ssh/vitals_pi`, der dort per `command=` nur den Messbefehl darf (Zeile aus `VITALS_CMD` in `chart-proxy/vitals.mjs`) | keine Anzeige |
| Alarm- und Anomalie-Schwellen einstellbar: verlorenes Ziel (Minuten), Squall (Abstand, Vorlauf), Seewetter (Hinweis/Alarm ab Bft), Wachalarm (volle Lautstärke nach), GPS (verloren nach, Sprung ab, HDOP, Satelliten), Starlink-Erinnerung (draußen ab, erinnern innerhalb), Anomalie-Erkennung (Frischwasser je Stunde und nachts, Diesel, Rigg %, Motor wärmer/kälter, Stromverbrauch %) | Seitenleiste Alarme; GPS in Node-RED-`config.json`, Starlink in `starlink.json`, Anomalie in `anomaly.json` (gelten bordweit), Rest je Gerät | fest im Code (1 sm/20 min, Bft 7/10, 2 min, 60 s/300 m/HDOP 5/4 Sat., 12/6 sm, 100 l/15 l/8 l/15 %/5 °C/8 °C/40 %) |
| Ebenen: eine Liste für Online- und Offline-Karten, nach Typ gruppiert (Seekarten, Satellit, Tiefe, Overlays), in Zeichenreihenfolge oder „Aktiv“ (eingeschaltete zuerst); Wetter (Online und GRIB): Filter Alle / Aktiv / Favoriten; Filter Alle/Online/Offline, Favoriten | Seitenleiste Ebenen | zwei getrennte Listen API/Lokal |

Leere Profilfelder fallen auf SignalK zurück (`name`, `mmsi`, `design.*`). Jeder weitere Rechner braucht den Abschalt-Schlüssel des Pi (`~/.ssh/power_opencpn.pub`) in seiner `authorized_keys` mit `command="sudo systemctl poweroff",restrict` – der Schlüssel kann dort nichts anderes.

## 2. Noch fest verdrahtet (Inventar)

Wichtigkeit: **A** = blockiert eine Installation auf einem anderen Boot, **B** = falsches Verhalten oder SUKI-Name sichtbar, **C** = nur kosmetisch oder intern.

### Node-RED-Flow (`esp32-mini-dashboard/nodered/build_flow.py`)
- **A** Pi-Adresse `192.168.0.100` für Node-RED und SignalK (REST + WebSocket). Auf dem Pi selbst reicht `127.0.0.1`.
- **A** Cerbo-GX-MQTT `192.168.0.116`. Gehört ins Bootsprofil, leer = kein Victron.
- **A** Supabase-Funktion `mfd-anchor` mit Projekt-URL und **Bootsschlüssel im Quelltext** (`MFD_KEY`). Muss aus dem Repo heraus in eine Geheimnis-Datei auf dem Pi (siehe 4).
- **B** MMSI-Rückfall `211897610` (eigene Schiffe aus der AIS-Liste filtern). Aus dem Bootsprofil lesen.
- **C** Pfade `/home/admin/esp-dash/…`, User-Agent „SUKI-MiniDash“.
- Die Grenzwerte (Batterie, Wind, Tanks, Motor, Kraftstoffkurve, GPS) sind schon über `config.json` und die Einstellseite bzw. die Alarm-Seitenleiste änderbar.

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
