#!/usr/bin/env python3
"""Baut den Node-RED-Flow-Tab "ESP32 Mini Dashboard" aus src/*.js + web/*.html
und deployt ihn optional additiv über die Node-RED Admin API.

  python3 build_flow.py            # schreibt flow.json
  python3 build_flow.py --deploy   # schreibt flow.json + POST/PUT /flow auf dem Pi

Nur dieser eine Tab wird angelegt/ersetzt — alle anderen Tabs bleiben unberührt.
"""
import hashlib, json, sys, urllib.request
from pathlib import Path

NODE_RED = 'http://192.168.0.100:1880'
SK = 'http://192.168.0.100:3000/signalk/v1/api/vessels/self'
MFD_FN = 'https://lzvwhzzscsjeivtviyjm.supabase.co/functions/v1/mfd-anchor'
MFD_KEY = '__MFD_API_KEY__'  # Platzhalter; echter Key (anchor_config.mfd_api_key) kommt aus ../../.env und nur beim --deploy hinein
ANCHOR_URL = f'{MFD_FN}?key={MFD_KEY}'
CFG_FILE = '/home/admin/esp-dash/config.json'
WIFI_FILE = '/home/admin/esp-dash/wifi.json'
MARK_FILE = '/home/admin/esp-dash/marks.json'  # bordweite Wegpunkte „hier“
MOB_FILE = '/home/admin/esp-dash/mob.json'    # aktive MOB-Positionen (überleben einen Node-RED-Neustart)
FW_FILE = '/home/admin/esp-dash/fw.json'      # Firmware-Angebot je Display (Version, Größe, SHA-256, Auto/Force)
FW_DIR = '/home/admin/esp-dash/fw'            # <dev>.bin, von build.sh ota hochgeladen
LABEL = 'ESP32 Mini Dashboard'

HERE = Path(__file__).parent
TAB = hashlib.sha1(LABEL.encode()).hexdigest()[:16]


def nid(name):
    return hashlib.sha1(f'{LABEL}/{name}'.encode()).hexdigest()[:16]


nodes = []


def add(name, type_, x, y, wires=(), **props):
    nodes.append({'id': nid(name), 'type': type_, 'z': TAB, 'name': name, 'x': x, 'y': y,
                  'wires': [[nid(w) for w in out] for out in wires], **props})


def fn(name, code, x, y, wires=(), outputs=1):
    add(name, 'function', x, y, wires, func=code, outputs=outputs, timeout=0,
        noerr=0, initialize='', finalize='', libs=[])


def inject(name, x, y, wire, repeat, props, once_delay=1):
    add(name, 'inject', x, y, [[wire]], props=props, repeat=str(repeat), crontab='',
        once=True, onceDelay=str(once_delay), topic='', payload='', payloadType='date')


def http_in(name, url, method, x, y, wire):
    add(name, 'http in', x, y, [[wire]], url=url, method=method, upload=False, swaggerDoc='')


def http_out(name, x, y, headers=None):
    add(name, 'http response', x, y, statusCode='', headers=headers or {})


def str_prop(p, v):
    return {'p': p, 'v': v, 'vt': 'str'}


def num_prop(p, v):
    return {'p': p, 'v': str(v), 'vt': 'num'}


# ── 1) Datenquellen ──────────────────────────────────────────────────────────
y = 60
for topic, path, every in [('id_name', '/name', 60), ('id_mmsi', '/mmsi', 60), ('id_comm', '/communication', 60)]:
    inject(f'SK {topic}', 140, y, 'SignalK GET', every,
           [str_prop('topic', topic), str_prop('url', SK + path), num_prop('requestTimeout', 3000)])
    y += 40
inject('Anker (Supabase)', 150, y, 'Anker-Poll drosseln', 10,
       [str_prop('topic', 'anchor'), num_prop('requestTimeout', 6000)])

# Edge-Function-Aufrufe sparen (Free-Quota): 1x/min, auch bei aktivem Anker. Die Driftprüfung läuft lokal
# in src/evaluate.js; eigene Aktionen aktualisieren den Cache sofort (Anker-up Antwort). cloudOk-Fenster passt dazu.
fn('Anker-Poll drosseln', """\
const now = Date.now();
if (now - (context.get('last') || 0) < 59000) return null;
context.set('last', now);
return msg;""", 255, 200, wires=[['Supabase GET']])

add('SignalK GET', 'http request', 360, 100, [['SK speichern']], method='GET', ret='obj',
    paytoqs='ignore', url='', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[])
add('Supabase GET', 'http request', 360, 200, [['Anker speichern']], method='GET', ret='obj',
    paytoqs='ignore', url=ANCHOR_URL, tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[])

fn('SK speichern', """\
if (msg.statusCode === 200 && msg.payload != null && (typeof msg.payload === 'object' || msg.topic.indexOf('id_') === 0)) {
    flow.set('sk_' + msg.topic, { data: msg.payload, t: Date.now() });
}
return null;""", 560, 100)

fn('Anker speichern', """\
const prev = flow.get('anchor') || {};
if (msg.statusCode === 200 && msg.payload && typeof msg.payload === 'object' && msg.payload.anchor !== undefined) {
    flow.set('anchor', { data: msg.payload, t: Date.now() });
} else {
    prev.err = msg.statusCode || String(msg.payload).slice(0, 120);
    flow.set('anchor', prev);
}
return null;""", 560, 200)

# ── 1a) SignalK-Stream per WebSocket (ersetzt das REST-Polling) ─────────────
# Eine Verbindung, nur die benötigten Pfade, nur bei Änderung und max. 1 Wert/s je Pfad
# (policy "instant" + minPeriod — "ideal" drosselt bei SignalK NICHT, das ergab ~90 Deltas/s).
# Die Deltas werden in dieselbe Baumstruktur geschrieben wie früher die REST-Antworten
# (flow.sk_batt, sk_wind, sk_nav, …) — die Auswertung bleibt dadurch unverändert.
SK_WS = nid('SignalK WS client')
ws_cfg = {'id': SK_WS, 'type': 'websocket-client', 'path': 'ws://192.168.0.100:3000/signalk/v1/stream?subscribe=none',
          'tls': '', 'wholemsg': 'false', 'hb': '0', 'subprotocol': '', 'headers': []}
add('SignalK Stream', 'websocket in', 150, 40, [['SK Delta']], server='', client=SK_WS)
fn('SK Delta', """\
let m;
try { m = typeof msg.payload === 'string' ? JSON.parse(msg.payload) : msg.payload; } catch (e) { return null; }
if (!m || !Array.isArray(m.updates)) return null;           // Hello-Nachricht o. ä.
// AIS: andere Schiffe (Kontext vessels.urn:mrn:imo:mmsi:…) — eigenes Schiff (eigene MMSI) ignorieren
const own = String(flow.get('sk_id_mmsi') ? flow.get('sk_id_mmsi').data : '211897610');
if (m.context && m.context !== 'vessels.self' && m.context.indexOf(own) < 0) {
    const ais = flow.get('ais') || {};
    const id = m.context;
    const tg = ais[id] || { ctx: id };
    const now = Date.now();
    for (const u of m.updates) for (const v of (u.values || [])) {
        const p = v.path, val = v.value;
        // echte Meldezeit verwenden (beim Abo kommen auch alte gespeicherte Positionen)
        const tu = Date.parse(u.timestamp);
        if (p === 'navigation.position' && val) { tg.lat = val.latitude; tg.lon = val.longitude; tg.tPos = isNaN(tu) ? now : Math.min(tu, now); }
        else if (p === 'navigation.courseOverGroundTrue') tg.cog = val;
        else if (p === 'navigation.speedOverGround') tg.sog = val;
        else if (p === 'navigation.headingTrue') tg.hdg = val;
        else if (p === 'navigation.state') tg.state = val;
        else if (p === 'navigation.destination.commonName') tg.dest = val;
        else if (p === 'design.length') tg.len = val && typeof val === 'object' ? val.overall : val;
        else if (p === 'design.beam') tg.beam = val;
        else if (p === 'design.aisShipType') tg.type = val && typeof val === 'object' ? val.name : val;
        else if (p === 'communication.callsignVhf') tg.cs = val;
        else if (p === '' && val && typeof val === 'object') {      // statische Daten kommen als Wurzel-Objekt
            if (val.name) tg.name = val.name;
            if (val.mmsi) tg.mmsi = val.mmsi;
        } else if (p === 'name') tg.name = val;
        else if (p === 'mmsi') tg.mmsi = val;
    }
    if (!tg.mmsi) { const mm = id.match(/mmsi:(\\d+)/); if (mm) tg.mmsi = mm[1]; }
    if (tg.mmsi && String(tg.mmsi) === own) return null;
    tg.t = now;
    ais[id] = tg;
    flow.set('ais', ais);
    return null;
}
const MAP = [['electrical.batteries.', 'batt'], ['environment.wind.', 'wind'], ['navigation.', 'nav'], ['tanks.', 'tanks'],
    ['environment.depth.', 'depth'], ['propulsion.', 'prop'], ['rigging.', 'rig'], ['environment.water.', 'water']];
const now = Date.now();
flow.set('sk_ws_last', now);
for (const u of m.updates) {
    if (!Array.isArray(u.values)) continue;
    const ts = u.timestamp || new Date(now).toISOString();
    for (const v of u.values) {
        if (!v || typeof v.path !== 'string' || !v.path) continue;
        if (v.path === 'environment.outside.pressure') {
            flow.set('sk_baro', { data: { value: v.value, timestamp: ts }, t: now });
            continue;
        }
        const hit = MAP.find((p) => v.path.indexOf(p[0]) === 0);
        if (!hit) continue;
        const key = 'sk_' + hit[1];
        const obj = flow.get(key) || { data: {} };
        if (!obj.data || typeof obj.data !== 'object') obj.data = {};
        const parts = v.path.slice(hit[0].length).split('.');
        let node_ = obj.data;
        for (let i = 0; i < parts.length - 1; i++) {
            if (!node_[parts[i]] || typeof node_[parts[i]] !== 'object') node_[parts[i]] = {};
            node_ = node_[parts[i]];
        }
        node_[parts[parts.length - 1]] = { value: v.value, timestamp: ts, $source: u.$source };
        obj.t = now;
        flow.set(key, obj);
    }
}
return null;""", 360, 40)
inject('SK Abo prüfen 10 s', 150, 0, 'SK Abo', 10, [], once_delay=3)
fn('SK Abo', """\
// (Neu-)Abonnieren, wenn seit 10 s kein Delta kam — z. B. nach Start oder Verbindungsabbruch.
// Erst alles abbestellen, damit keine doppelten Abos entstehen.
const last = flow.get('sk_ws_last') || 0;
const VER = 8;   // bei Änderung der Abo-Liste hochzählen → wird sofort neu abonniert
if (Date.now() - last < 10000 && flow.get('sk_ws_ver') === VER) return null;
flow.set('sk_ws_ver', VER);
const PATHS = ['electrical.batteries.*', 'environment.wind.*', 'navigation.position', 'navigation.headingTrue',
    'navigation.headingMagnetic', 'navigation.speedOverGround', 'navigation.speedThroughWater', 'tanks.*',
    'environment.outside.pressure', 'propulsion.*', 'environment.depth.*', 'rigging.*', 'environment.water.temperature',
    'navigation.courseOverGroundTrue', 'navigation.gnss.horizontalDilution', 'navigation.gnss.satellites', 'navigation.datetime', 'navigation.magneticVariation'];
const AIS = ['navigation.position', 'navigation.courseOverGroundTrue', 'navigation.speedOverGround', 'navigation.headingTrue',
    'navigation.state', 'navigation.destination.commonName', 'design.length', 'design.beam', 'design.aisShipType',
    'communication.callsignVhf', 'name', 'mmsi', ''];
node.status({ fill: 'yellow', text: 'abonniere ' + new Date().toLocaleTimeString() });
return [[
    { payload: JSON.stringify({ context: '*', unsubscribe: [{ path: '*' }] }) },
    { payload: JSON.stringify({ context: 'vessels.self', subscribe: PATHS.map((p) => ({ path: p, policy: 'instant', minPeriod: p.indexOf('environment.wind') === 0 ? 1000 : 2000 })) }) },   // nur bei Änderung; Wind max. 1/s, Rest max. alle 2 s
    // AIS: alle anderen Schiffe, je Pfad max. alle 5 s (SignalK schickt beim Abo sofort alle bekannten Werte)
    { payload: JSON.stringify({ context: 'vessels.*', subscribe: AIS.map((p) => ({ path: p, policy: 'instant', minPeriod: 5000 })) }) },
]];""", 360, 0, [['SignalK Abo senden']])
add('SignalK Abo senden', 'websocket out', 580, 0, server='', client=SK_WS)

# ── 1a') Zweite SignalK-Verbindung nur für die Positionen ALLER GPS-Quellen (Spoofing-Prüfung) ──
# Die Hauptverbindung liefert nur die bevorzugte Quelle (SignalK-Prioritäten, priorities.json);
# sourcePolicy=all umgeht die Auswahl nur für diese Verbindung, Prioritäten bleiben unverändert.
SK_WS_ALL = nid('SignalK WS client alle Quellen')
ws_all_cfg = dict(ws_cfg, id=SK_WS_ALL, path='ws://192.168.0.100:3000/signalk/v1/stream?subscribe=none&sourcePolicy=all')
add('SignalK Positionen alle Quellen', 'websocket in', 150, 80, [['SK Pos Quellen']], server='', client=SK_WS_ALL)
fn('SK Pos Quellen', """\
let m;
try { m = typeof msg.payload === 'string' ? JSON.parse(msg.payload) : msg.payload; } catch (e) { return null; }
if (!m || !Array.isArray(m.updates)) return null;
const now = Date.now();
const ps = flow.get('sk_possrc') || {};
for (const u of m.updates) for (const v of (u.values || [])) {
    if (v.path !== 'navigation.position' || !v.value || typeof v.value.latitude !== 'number' || !u.$source) continue;
    // nur GNSS-Positionen (N2K 129025/129029, NMEA 0183); die AIS-Meldung des eigenen Schiffs (Datahub, PGN 129039, ~alle 40 s, 5–35 m daneben) nicht
    const pgn = u.source && u.source.pgn;
    if (pgn && pgn !== 129025 && pgn !== 129029) continue;
    const tt = Date.parse(u.timestamp);
    ps[u.$source] = { lat: v.value.latitude, lon: v.value.longitude, t: isNaN(tt) ? now : Math.min(tt, now) };
}
// Empfangsgüte je Quelle (Satelliten, HDOP, Fix-Art) für die GPS-Übersicht der Radar-App
const gs = flow.get('sk_gnsssrc') || {};
const GK = { 'navigation.gnss.satellites': 'sats', 'navigation.gnss.horizontalDilution': 'hdop', 'navigation.gnss.methodQuality': 'q' };
for (const u of m.updates) for (const v of (u.values || [])) {
    if (!GK[v.path] || !u.$source || v.value == null) continue;
    const g = gs[u.$source] || (gs[u.$source] = {});
    g[GK[v.path]] = v.value; g.t = now;
}
flow.set('sk_gnsssrc', gs);
flow.set('sk_possrc', ps);
flow.set('sk_possrc_last', now);
return null;""", 360, 80)
inject('SK Abo Quellen prüfen 10 s', 150, 120, 'SK Abo Quellen', 10, [], once_delay=4)
fn('SK Abo Quellen', """\
// (Neu-)Abonnieren, wenn seit 15 s keine Position kam (Start, Verbindungsabbruch)
// Version 3: Abo geändert (GNSS-Güte, kein minPeriod) → einmal neu abonnieren
if (Date.now() - (flow.get('sk_possrc_last') || 0) < 15000 && flow.get('sk_possrc_sub') === 3) return null;
flow.set('sk_possrc_sub', 3);
return [[
    { payload: JSON.stringify({ context: '*', unsubscribe: [{ path: '*' }] }) },
    { payload: JSON.stringify({ context: 'vessels.self', subscribe: [{ path: 'navigation.position', policy: 'instant' },   // ohne minPeriod: der gilt je Pfad, nicht je Quelle, und ließ Quellen tagelang veralten
        { path: 'navigation.gnss.satellites', policy: 'instant' }, { path: 'navigation.gnss.horizontalDilution', policy: 'instant' }, { path: 'navigation.gnss.methodQuality', policy: 'instant' }] }) },
]];""", 360, 120, [['SignalK Abo Quellen senden']])
add('SignalK Abo Quellen senden', 'websocket out', 580, 120, server='', client=SK_WS_ALL)

# ── 1a'') Orca Core: eigene GPS-Antenne (Quelle 254) über die inoffizielle lokale API (nur lesen) ──
# Die Orca sendet ihre GPS-Position nicht auf NMEA 2000; ihr WebSocket-Stream /v1/sensors/delta (Port 8089, mDNS _extractor-ws._tcp)
# liefert alle Busquellen plus die eigenen Sensoren unter Quelle 254. Format nach github.com/matztam/signalk-beluga-core.
# shortcut: feste IP der Orca Core (DHCP-Reservierung im Router nötig), bei Wechsel hier ändern
ORCA_WS = nid('Orca Core WS client')
orca_cfg = dict(ws_cfg, id=ORCA_WS, path='ws://192.168.0.119:8089/v1/sensors/delta?interval=1000')
add('Orca Core Sensoren', 'websocket in', 150, 160, [['Orca Pos']], server='', client=ORCA_WS)
fn('Orca Pos', """\
let d;
try { d = typeof msg.payload === 'string' ? JSON.parse(msg.payload) : msg.payload; } catch (e) { return null; }
const v = d && d.values, a = (d && d.values_age) || {};
if (!v) return null;
const lat = v['navigation.position.254.latitude'], lon = v['navigation.position.254.longitude'];
if (typeof lat !== 'number' || typeof lon !== 'number' || !isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0)) return null;
const ts = Date.parse(d.timestamp), age = a['navigation.position.254.latitude'];   // Alter in ms
const now = Date.now();
const t = Math.min(now, (isNaN(ts) ? now : ts) - (typeof age === 'number' ? age : 0));
const ps = flow.get('sk_possrc') || {};
ps['orca-core.254'] = { lat: lat, lon: lon, t: t };
flow.set('sk_possrc', ps);
const gs = flow.get('sk_gnsssrc') || {}, M = { 1: 'GNSS Fix', 2: 'DGNSS fix', 4: 'RTK fixed integer', 5: 'RTK float' };
const meth = v['navigation.gnss.254.method'];
gs['orca-core.254'] = { sats: v['navigation.gnss.254.satellites'], hdop: v['navigation.gnss.254.HDOP'], q: M[meth] || (meth === 0 ? 'no GNSS' : meth), t: now };
flow.set('sk_gnsssrc', gs);
return null;""", 360, 160)

# ── 1b) Victron: lokaler MQTT-Broker des Cerbo (gleiche Werte wie VRM) ────────
CERBO_BROKER = nid('Cerbo MQTT broker')
configs = [{'id': CERBO_BROKER, 'type': 'mqtt-broker', 'name': 'Cerbo GX (ESP-Dash)', 'broker': '192.168.0.116',
            'port': '1883', 'clientid': '', 'autoConnect': True, 'usetls': False, 'protocolVersion': '4',
            'keepalive': '60', 'cleansession': True, 'autoUnsubscribe': True,
            'birthTopic': '', 'birthQos': '0', 'birthPayload': '', 'birthMsg': {},
            'closeTopic': '', 'closeQos': '0', 'closePayload': '', 'closeMsg': {},
            'willTopic': '', 'willQos': '0', 'willPayload': '', 'willMsg': {}, 'userProps': '', 'sessionExpiry': ''}]
# zusätzlich: weitere Batterien (z. B. Starterbatterie) und einzelne MPPTs mit Namen — wie die Victron-Box der Pro App
CERBO_TOPICS = ['N/+/system/0/#', 'N/+/solarcharger/+/History/Daily/0/Yield', 'N/+/vebus/+/Ac/ActiveIn/L1/V',
                'N/+/solarcharger/+/History/Daily/1/Yield', 'N/+/solarcharger/+/Yield/Power', 'N/+/solarcharger/+/CustomName',
                'N/+/battery/+/Soc', 'N/+/battery/+/Dc/0/Voltage', 'N/+/battery/+/Dc/0/Current', 'N/+/battery/+/CustomName', 'N/+/battery/+/ConsumedAmphours']
for i, t in enumerate(CERBO_TOPICS):
    add(f'Cerbo {i}', 'mqtt in', 150, 880 + i * 40, [['Victron speichern']], topic=t, qos='0',
        datatype='json', broker=CERBO_BROKER, nl=False, rap=True, rh=0, inputs=0)
fn('Victron speichern', """\
// N/<portal>/system/0/Dc/Battery/Soc → vic['system/0/Dc/Battery/Soc'] = value
const parts = msg.topic.split('/');
const vic = flow.get('vic') || {};
vic[parts.slice(2).join('/')] = msg.payload && typeof msg.payload === 'object' ? msg.payload.value : null;
vic._t = Date.now();
flow.set('vic', vic);
if (!flow.get('vic_portal')) { flow.set('vic_portal', parts[1]); return { topic: 'R/' + parts[1] + '/keepalive', payload: '' }; }
return null;""", 400, 920, [['Cerbo keepalive']])
inject('Keepalive 30 s', 140, 1000, 'Keepalive bauen', 30, [], once_delay=2)
fn('Keepalive bauen', """\
// Venus OS publiziert N/-Topics nur, solange regelmäßig ein Keepalive kommt
const p = flow.get('vic_portal');
return p ? { topic: 'R/' + p + '/keepalive', payload: '' } : null;""", 400, 1000, [['Cerbo keepalive']])
add('Cerbo keepalive', 'mqtt out', 640, 960, topic='', qos='0', retain='false', respTopic='',
    contentType='', userProps='', correl='', expiry='', broker=CERBO_BROKER)

# ── 1d) Gewitterwarnungen: MeteoAlarm (offizielle Warnungen der nationalen Wetterdienste), alle 20 min ──
# Region aus der GPS-Position per OpenStreetMap/Nominatim (nur nach > 10 km Ortswechsel); auf See bleibt die
# letzte Region bis 100 km gültig (Küstengewässer). Orange/Rot = Alarm, Gelb = Hinweis (evaluate.js).
inject('Gewitter 20 min', 140, 1160, 'Gewitter Region', 1200, [], once_delay=40)
fn('Gewitter Region', """\
const cfg = flow.get('cfg') || {};
if (cfg.stormAlarmOn === false) { node.status({ fill: 'grey', text: 'aus' }); return null; }
const nav = flow.get('sk_nav');
let lat = null, lon = null;
if (nav && nav.data && nav.data.position && nav.data.position.value) {
    lat = nav.data.position.value.latitude; lon = nav.data.position.value.longitude;
} else {
    const a = flow.get('anchor'); const p = a && a.data && a.data.position;
    if (p) { lat = p.lat; lon = p.lon; }
}
if (typeof lat !== 'number' || typeof lon !== 'number') { node.status({ fill: 'yellow', text: 'keine Position' }); return null; }
const geo = flow.get('storm_geo');
const km = (a, b, c, d) => Math.hypot((c - a) * 111.32, (d - b) * 111.32 * Math.cos(a * Math.PI / 180));
msg.lat = lat; msg.lon = lon;
if (geo && km(geo.lat, geo.lon, lat, lon) < 10 && Date.now() - geo.t < 24 * 3600000) return [null, msg];   // Region bekannt
msg.url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&lat=' + lat.toFixed(4) + '&lon=' + lon.toFixed(4);
msg.headers = { 'User-Agent': 'SUKI-MiniDash/1.0 (sailing yacht dashboard)' };
msg.requestTimeout = 15000;
return [msg, null];""", 360, 1160, [['Nominatim GET'], ['MeteoAlarm URL']], outputs=2)
add('Nominatim GET', 'http request', 560, 1140, [['Region speichern']], method='GET', ret='obj',
    paytoqs='ignore', url='', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[])
fn('Region speichern', """\
const a = msg.statusCode === 200 && msg.payload && msg.payload.address;
const old = flow.get('storm_geo');
const km = (a1, b1, c1, d1) => Math.hypot((c1 - a1) * 111.32, (d1 - b1) * 111.32 * Math.cos(a1 * Math.PI / 180));
const names = a ? ['state', 'region', 'province', 'county', 'state_district'].map((k) => a[k]).filter(Boolean) : [];
if (a && names.length) {
    flow.set('storm_geo', { lat: msg.lat, lon: msg.lon, t: Date.now(), cc: a.country_code, names });
} else if (old && old.names && old.names.length && km(old.lat, old.lon, msg.lat, msg.lon) < 100) {
    // auf See: letzte Küstenregion behalten (Zeitstempel nicht erneuern, damit es weiter versucht wird)
} else {
    flow.set('storm_geo', { lat: msg.lat, lon: msg.lon, t: Date.now(), cc: a ? a.country_code : (old && km(old.lat, old.lon, msg.lat, msg.lon) < 300 ? old.cc : null), names: [] });
}
return msg;""", 760, 1140, [['MeteoAlarm URL']])
fn('MeteoAlarm URL', """\
// MeteoAlarm-Feed des Landes (Atom, legacy) — Landesnamen wie in feeds.meteoalarm.org
const FEED = { it: 'italy', fr: 'france', es: 'spain', pt: 'portugal', gr: 'greece', hr: 'croatia', si: 'slovenia', mt: 'malta',
    me: 'montenegro', cy: 'cyprus', de: 'germany', nl: 'netherlands', be: 'belgium', dk: 'denmark', se: 'sweden', no: 'norway',
    fi: 'finland', gb: 'united-kingdom', ie: 'ireland', at: 'austria', ch: 'switzerland', pl: 'poland', ee: 'estonia', lv: 'latvia',
    lt: 'lithuania', bg: 'bulgaria', ro: 'romania', rs: 'serbia', ba: 'bosnia-herzegovina', is: 'iceland', lu: 'luxembourg',
    hu: 'hungary', cz: 'czechia', sk: 'slovakia', md: 'moldova', il: 'israel', mk: 'republic-of-north-macedonia' };
const geo = flow.get('storm_geo') || {};
const f = geo.cc && FEED[geo.cc];
if (!f) {   // kein MeteoAlarm-Land (oder weit draußen auf See)
    flow.set('storm', { t: Date.now(), ok: true, cc: geo.cc || null, region: '', list: [] });
    node.status({ fill: 'yellow', text: 'keine MeteoAlarm-Region' });
    return null;
}
return { url: 'https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-' + f, requestTimeout: 20000 };""", 960, 1160, [['MeteoAlarm GET']])
add('MeteoAlarm GET', 'http request', 1160, 1160, [['MeteoAlarm speichern']], method='GET', ret='txt',
    paytoqs='ignore', url='', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[])
fn('MeteoAlarm speichern', """\
if (msg.statusCode !== 200 || typeof msg.payload !== 'string') { node.status({ fill: 'red', text: 'Fehler ' + msg.statusCode }); return null; }
const geo = flow.get('storm_geo') || {};
// Namen vergleichbar machen: klein, ohne Akzente/Satzzeichen
const norm = (x) => String(x || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const mine = (geo.names || []).map(norm).filter(Boolean);
const tag = (e, t) => { const m = new RegExp('<cap:' + t + '>([^<]*)</cap:' + t + '>').exec(e); return m ? m[1] : ''; };
const list = [];
let region = '';
for (const e of msg.payload.split('<entry>').slice(1)) {
    const ev = tag(e, 'event'), area = tag(e, 'areaDesc');
    if (!/thunderstorm/i.test(ev)) continue;
    const an = norm(area);
    if (!mine.some((n) => n === an || (an.length > 3 && n.indexOf(an) >= 0) || (n.length > 3 && an.indexOf(n) >= 0))) continue;
    const lvl = /^red/i.test(ev) ? 'red' : /^orange/i.test(ev) ? 'orange' : /^yellow/i.test(ev) ? 'yellow' : null;
    if (!lvl) continue;
    const from = Date.parse(tag(e, 'onset') || tag(e, 'effective')), to = Date.parse(tag(e, 'expires'));
    if (!isFinite(from) || !isFinite(to) || to < Date.now()) continue;
    list.push({ lvl, ev, area, from, to });
    region = area;
}
if (!region && mine.length) region = (geo.names || [])[0];
flow.set('storm', { t: Date.now(), ok: true, cc: geo.cc, region, list });
node.status({ fill: list.length ? 'yellow' : 'green', text: (region || '?') + ': ' + (list.map((w) => w.lvl).join(',') || 'keine') });
return null;""", 1360, 1160)

# ── 1c) Wetter: Open-Meteo (Vorhersage, Sonne) + met.no (Mond), alle 30 min ───
inject('Wetter 30 min', 140, 1080, 'Wetter URL', 1800, [], once_delay=15)
fn('Wetter URL', """\
// Position: live aus SignalK, sonst letzte bekannte aus Supabase
const nav = flow.get('sk_nav');
let lat = null, lon = null;
if (nav && nav.data && nav.data.position && nav.data.position.value) {
    lat = nav.data.position.value.latitude; lon = nav.data.position.value.longitude;
} else {
    const a = flow.get('anchor');
    const p = a && a.data && a.data.position;
    if (p) { lat = p.lat; lon = p.lon; }
}
if (typeof lat !== 'number' || typeof lon !== 'number') { node.status({ fill: 'yellow', text: 'keine Position' }); return null; }
msg.lat = lat; msg.lon = lon;
msg.url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(3) + '&longitude=' + lon.toFixed(3) +
    '&current=temperature_2m,weather_code,is_day,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,' +
    'wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,sunrise,sunset' +
    '&hourly=temperature_2m,weather_code,is_day,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability,precipitation,dew_point_2m,cloud_cover' +
    '&wind_speed_unit=kn&timezone=auto&forecast_days=4';
msg.requestTimeout = 15000;
return msg;""", 360, 1080, [['Open-Meteo GET']])
add('Open-Meteo GET', 'http request', 560, 1080, [['Wetter speichern']], method='GET', ret='obj',
    paytoqs='ignore', url='', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[])
fn('Wetter speichern', """\
if (msg.statusCode !== 200 || !msg.payload || !msg.payload.daily) {
    node.status({ fill: 'red', text: 'Fehler ' + msg.statusCode });
    return null;
}
flow.set('wx', { data: msg.payload, t: Date.now(), lat: msg.lat, lon: msg.lon });
// Zeitzone der aktuellen Position übernehmen (IANA, z. B. Europe/Rome) — bei Wechsel in config.json sichern
const tzNew = msg.payload.timezone;
let tzOk = false;
try { new Date().toLocaleString('en-GB', { timeZone: tzNew }); tzOk = typeof tzNew === 'string'; } catch (e) {}
if (tzOk && tzNew !== flow.get('tz_auto')) {
    flow.set('tz_auto', tzNew);
    const cfg = flow.get('cfg') || {};
    if (cfg.tzAuto !== tzNew || cfg.tz !== undefined) {
        cfg.tzAuto = tzNew;
        delete cfg.tz;   // alte manuelle Einstellung (abgeschafft)
        flow.set('cfg', cfg);
        node.send([null, { payload: JSON.stringify(cfg, null, 2) }]);
    }
}
node.status({ fill: 'green', text: 'ok ' + new Date().toLocaleTimeString() });
// Mond pro Tag bei met.no (Auf-/Untergang + Phase), Offset = Zeitzone der Position
const off = msg.payload.utc_offset_seconds || 0;
const sign = off < 0 ? '-' : '+', a = Math.abs(off);
const offset = sign + String(Math.floor(a / 3600)).padStart(2, '0') + ':' + String(Math.floor((a % 3600) / 60)).padStart(2, '0');
for (const date of msg.payload.daily.time) {
    node.send({
        date: date,
        url: 'https://api.met.no/weatherapi/sunrise/3.0/moon?lat=' + msg.lat.toFixed(3) + '&lon=' + msg.lon.toFixed(3) +
            '&date=' + date + '&offset=' + encodeURIComponent(offset),
        headers: { 'User-Agent': 'SUKI-MiniDash/1.0 (sailing yacht dashboard)' },
        requestTimeout: 15000,
    }, false);
}
return null;""", 760, 1080, [['met.no GET'], ['Config schreiben']], outputs=2)
add('met.no GET', 'http request', 960, 1080, [['Mond speichern']], method='GET', ret='obj',
    paytoqs='ignore', url='', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[])
fn('Mond speichern', """\
const p = msg.payload && msg.payload.properties;
if (msg.statusCode !== 200 || !p) return null;
const moon = flow.get('moon') || {};
moon[msg.date] = { rise: p.moonrise && p.moonrise.time, set: p.moonset && p.moonset.time, phase: p.moonphase };
// nur die letzten 8 Tage behalten
Object.keys(moon).sort().slice(0, -8).forEach((k) => delete moon[k]);
flow.set('moon', moon);
return null;""", 1160, 1080)

# ── 1c2) Windprognose 24 h für die B&G-Anker-App: ECMWF IFS 9 km (weltweit, stündlich) über Open-Meteo, alle 30 min,
#         auf dem Pi zwischengespeichert (Zeus braucht kein Internet). GET /esp-dash/api/windfc → nächste 24 h ab jetzt.
inject('Windprognose 30 min', 140, 1110, 'Windprognose URL', 1800, [], once_delay=25)
fn('Windprognose URL', """\
const nav = flow.get('sk_nav');
let lat = null, lon = null;
if (nav && nav.data && nav.data.position && nav.data.position.value) {
    lat = nav.data.position.value.latitude; lon = nav.data.position.value.longitude;
} else {
    const a = flow.get('anchor');
    const p = a && a.data && a.data.position;
    if (p) { lat = p.lat; lon = p.lon; }
}
if (typeof lat !== 'number' || typeof lon !== 'number') { node.status({ fill: 'yellow', text: 'keine Position' }); return null; }
msg.url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(3) + '&longitude=' + lon.toFixed(3) +
    '&hourly=wind_direction_10m,wind_speed_10m,wind_gusts_10m&models=ecmwf_ifs&wind_speed_unit=kn&timeformat=unixtime&forecast_hours=48';
msg.requestTimeout = 15000;
return msg;""", 360, 1110, [['ECMWF GET']])
add('ECMWF GET', 'http request', 560, 1110, [['Windprognose speichern']], method='GET', ret='obj',
    paytoqs='ignore', url='', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[])
fn('Windprognose speichern', """\
const h = msg.statusCode === 200 && msg.payload && msg.payload.hourly;
if (!h || !h.time) { node.status({ fill: 'red', text: 'Fehler ' + msg.statusCode }); return null; }
flow.set('wfc', { t: Date.now(), hours: h.time.map((t, i) => ({ t: t * 1000, dir: h.wind_direction_10m[i], kn: h.wind_speed_10m[i], gust: h.wind_gusts_10m[i] })) });
node.status({ fill: 'green', text: 'ok ' + new Date().toLocaleTimeString() });
return null;""", 760, 1110)
http_in('GET windfc', '/esp-dash/api/windfc', 'get', 980, 1110, 'Windprognose Antwort')
fn('Windprognose Antwort', """\
const w = flow.get('wfc');
const now = Date.now() - 3600e3, tz = flow.get('tz_auto') || null;
msg.payload = w ? { model: 'ECMWF IFS 9 km', tz, t: w.t, hours: w.hours.filter((x) => x.t >= now && x.dir != null).slice(0, 25) } : { model: 'ECMWF IFS 9 km', tz, t: null, hours: [] };
return msg;""", 1180, 1110, [['windfc antwort']])
http_out('windfc antwort', 1380, 1110)

# ── 1d) Motor: letzte Motorstunden/Temperatur auf dem Pi sichern (Motor aus → keine SignalK-Daten) ──
ENG_FILE = '/home/admin/esp-dash/engine.json'
inject('Motor laden (Start)', 160, 1160, 'Motor lesen', '', [], once_delay=0.5)
add('Motor lesen', 'file in', 380, 1160, [['Motor übernehmen']], filename=ENG_FILE,
    filenameType='str', format='utf8', chunk=False, sendError=False, encoding='none', allProps=False)
fn('Motor übernehmen', """\
try { const v = JSON.parse(msg.payload); if (!flow.get('eng_last')) flow.set('eng_last', v); } catch (e) {}
return null;""", 600, 1160)
inject('Motor sichern 5 min', 160, 1200, 'Motor geändert?', 300, [], once_delay=60)
fn('Motor geändert?', """\
const v = flow.get('eng_last');
if (!v || !v.t || v.t === context.get('savedT')) return null;
context.set('savedT', v.t);
return { payload: JSON.stringify(v) };""", 380, 1200, [['Motor schreiben']])
add('Motor schreiben', 'file', 600, 1200, filename=ENG_FILE, filenameType='str',
    appendNewline=False, createDir=True, overwriteFile='true', encoding='utf8')

# ── 1e) Wachalarm der Radar Station (chart-proxy schreibt den gemeinsamen Alarmzustand, Zeiten = Pi-Uhr) ──
inject('Wache lesen 5 s', 150, 1240, 'Wache Datei', 5, [], once_delay=2)
add('Wache Datei', 'file in', 380, 1240, [['Wache übernehmen']], filename='/home/admin/chart-proxy-data/alarmstate.json',
    filenameType='str', format='utf8', chunk=False, sendError=False, encoding='none', allProps=False)
fn('Wache übernehmen', """\
try { const v = JSON.parse(msg.payload); v.t = Date.now(); flow.set('radar_shared', v); } catch (e) {}
return null;""", 600, 1240)

# ── 1f) SignalK-Prioritäten der Position (welche Quelle SignalK bevorzugt), nur lesen ──
inject('GPS Prioritäten lesen 60 s', 150, 1280, 'GPS Prioritäten Datei', 60, [], once_delay=3)
add('GPS Prioritäten Datei', 'file in', 380, 1280, [['GPS Prioritäten übernehmen']], filename='/home/admin/.signalk/priorities.json',
    filenameType='str', format='utf8', chunk=False, sendError=False, encoding='none', allProps=False)
fn('GPS Prioritäten übernehmen', """\
try {
    const p = (JSON.parse(msg.payload).priorityOverrides || {})['navigation.position'] || [];
    flow.set('sk_posprio', p.map((e) => ({ ref: e.sourceRef, to: e.timeout || 0 })));
} catch (e) {}
return null;""", 620, 1280)

# ── 2) Auswertung ────────────────────────────────────────────────────────────
inject('Tick 1 s', 130, 280, 'Auswertung', 1, [], once_delay=3)
fn('Auswertung', (HERE / 'src' / 'evaluate.js').read_text(), 340, 280)

# ── 3) Konfiguration (persistiert als Datei auf dem Pi) ──────────────────────
inject('Config laden (Start)', 160, 340, 'Config lesen', '', [], once_delay=0.5)
add('Config lesen', 'file in', 380, 340, [['Config übernehmen']], filename=CFG_FILE,
    filenameType='str', format='utf8', chunk=False, sendError=False, encoding='none', allProps=False)
fn('Config übernehmen', """\
try {
    const c = JSON.parse(msg.payload);
    // Migration night/nightAuto → mode/modeAuto (2026-12)
    if (c.mode === undefined) c.mode = c.night ? 'night' : 'dusk';
    if (c.modeAuto === undefined) c.modeAuto = !!c.nightAuto;
    delete c.night; delete c.nightAuto; delete c.briDay; delete c.briNight;
    flow.set('cfg', c); node.status({ fill: 'green', text: 'geladen' }); }
catch (e) { node.status({ fill: 'yellow', text: 'Defaults' }); }
return null;""", 600, 340)

# ── Wachplan (nur lesend; geändert wird er nur in der Radar-App, chart-proxy auf dem Pi) ──
inject('Wachplan-Poll', 150, 1740, 'Wachplan GET', 30, [str_prop('topic', 'watchplan')])
add('Wachplan GET', 'http request', 360, 1740, [['Wachplan speichern']], method='GET', ret='obj',
    paytoqs='ignore', url='http://127.0.0.1:8091/tiles/api/watch/now', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[], requestTimeout=3000)
fn('Wachplan speichern', """\
if (msg.statusCode === 200 && msg.payload && typeof msg.payload === 'object') flow.set('watchplan', { data: msg.payload, t: Date.now() });
return null;""", 560, 1740)

# ── Küstenwache + Starlink-Erinnerung (nur lesend; gerechnet und eingestellt im chart-proxy auf dem Pi) ──
inject('Küstenwache-Poll', 150, 1780, 'Küstenwache GET', 10, [str_prop('topic', 'coastw')])
add('Küstenwache GET', 'http request', 360, 1780, [['Küstenwache speichern']], method='GET', ret='obj',
    paytoqs='ignore', url='http://127.0.0.1:8091/tiles/api/coastwatch', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[], requestTimeout=3000)
fn('Küstenwache speichern', """\
if (msg.statusCode === 200 && msg.payload && typeof msg.payload === 'object') flow.set('coastw', { data: msg.payload, t: Date.now() });
return null;""", 560, 1780)

# ── Vesper Cortex (nur lesend, über den Pi-Dienst cortex-bridge) ─────────────
inject('Cortex-Poll', 150, 1700, 'Cortex GET', 2, [str_prop('topic', 'cortex')])
add('Cortex GET', 'http request', 360, 1700, [['Cortex speichern']], method='GET', ret='obj',
    paytoqs='ignore', url='http://127.0.0.1:8095/state', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[], requestTimeout=1500)
fn('Cortex speichern', """\
if (msg.statusCode === 200 && msg.payload && typeof msg.payload === 'object') flow.set('cortex', { data: msg.payload, t: Date.now() });
return null;""", 560, 1700)

CONFIG_FN = """\
// GET → { config, batteries } | POST → validieren, speichern, Datei schreiben
const DEF = { windAlarmOn: true, windAlarmKn: 25, windHystKn: 2, windSource: 'auto', windAvgSec: 10, windWinMin: 2,
    battAlarmOn: true, battLowSoc: 30, battHystSoc: 3, battLowVolt: 0, battInstance: 'auto',
    waterAlarmOn: true, waterLowPct: 15, waterHystPct: 3, waterInstance: 'auto',
    baroAlarmOn: true, baroLowHpa: 995, baroHystHpa: 1, baroWinMin: 2,
    aisMode: 'cruising', aisCruiseNm: 0.5, aisOffshoreNm: 2, aisTcpaMin: 20, aisRangeNm: 2, aisSource: 'suki',
    sailStyle: 'tacho', sailCloseFrom: 30, sailCloseTo: 50, sosPob: 2, sosDesc: 'sailing trimaran, 14 metres',
    bwSwap: false, bwWarnPct: 75, bwHighPct: 90, fuelWarnPct: 20, fuelLowPct: 10,
    dayInstance: 'auto', dayAlarmOn: true, dayWarnPct: 30, dayLowPct: 15, dayHystPct: 3,
    gpsAlarmOn: true, gpsLostSec: 60, gpsHdopMax: 5, gpsJumpM: 300, gpsMinSats: 4,
    gpsSpoofOn: true, gpsSrcDiffM: 200, gpsCogDiffDeg: 70, gpsSpdDiffKn: 3, gpsTimeDiffS: 30,
    piWarnOn: true, piTempC: 75, piMemPct: 90, piDiskPct: 90, piLoadPerCpu: 1.5, aisTxWarnOn: true, aisTxSilentWarn: true, aisTxVswrWarn: true, aisTxStaleMin: 10, aisTxTrendOn: true, aisTxTrendPct: 50, aisBusWarnOn: true, aisBusMin: 3,
    rigAlarmOn: true, rigWarnT: 3.2, rigAlarmT: 4.2, rigHystT: 0.1, rigScaleT: 5,
    engTempAlarmOn: true, engTempWarnC: 90, engTempAlarmC: 95, engTempHystC: 2,
    engMaxRpm: 3000, engRedRpm: 2500, engGreenFrom: 1800, engGreenTo: 2200, fuelInstance: 'auto', fuelUseSensor: true, fuelCurve: '800:0.8,1000:1.2,1500:2.2,2000:3.8,2500:6.2,3000:9.5',
    planLph: 4, planSog: 5.5, svcInt: 200, svcAt: 0,
    anchorAlarmOn: true, stormAlarmOn: true, ackMinutes: 5, staleSec: 30, testUntil: 0, mode: 'dusk', modeAuto: false,
    soundOn: true, soundNight: 'short', radarSel: 'A' };
const RANGE = { windWinMin: [1, 360], windAlarmKn: [5, 80], windHystKn: [0, 10], windAvgSec: [2, 120], battLowSoc: [5, 95],
    battHystSoc: [0, 20], battLowVolt: [0, 60], waterLowPct: [0, 95], waterHystPct: [0, 20], baroLowHpa: [900, 1050], baroHystHpa: [0, 10], baroWinMin: [1, 360], sosPob: [1, 30], aisCruiseNm: [0.05, 5], aisOffshoreNm: [0.2, 10], aisTcpaMin: [1, 120], aisRangeNm: [0.25, 24], sailCloseFrom: [0, 90], sailCloseTo: [0, 120], bwWarnPct: [10, 100], bwHighPct: [10, 100], fuelWarnPct: [0, 90], fuelLowPct: [0, 90], dayWarnPct: [0, 95], dayLowPct: [0, 95], dayHystPct: [0, 20], rigWarnT: [0.5, 20], rigAlarmT: [0.5, 25], rigHystT: [0, 2], rigScaleT: [1, 30], gpsLostSec: [10, 600], gpsHdopMax: [1, 20], gpsJumpM: [50, 5000], gpsMinSats: [0, 12], gpsSrcDiffM: [50, 5000], gpsCogDiffDeg: [20, 180], gpsSpdDiffKn: [1, 20], gpsTimeDiffS: [2, 3600], piTempC: [50, 85], piMemPct: [50, 99], piDiskPct: [50, 99], piLoadPerCpu: [0.5, 4], aisTxStaleMin: [3, 60], aisTxTrendPct: [20, 300], aisBusMin: [1, 60], engTempWarnC: [40, 130], engTempAlarmC: [40, 130], engTempHystC: [0, 10], engMaxRpm: [1000, 6000], engRedRpm: [500, 6000], engGreenFrom: [0, 6000], engGreenTo: [0, 6000], ackMinutes: [1, 120], staleSec: [5, 300], planLph: [0.5, 50], planSog: [1, 20], svcInt: [10, 2000], svcAt: [0, 100000] };
const BOOL = ['modeAuto', 'soundOn', 'baroAlarmOn', 'rigAlarmOn', 'gpsAlarmOn', 'gpsSpoofOn', 'bwSwap', 'engTempAlarmOn', 'fuelUseSensor', 'windAlarmOn', 'battAlarmOn', 'waterAlarmOn', 'anchorAlarmOn', 'stormAlarmOn', 'dayAlarmOn', 'piWarnOn', 'aisTxWarnOn', 'aisTxSilentWarn', 'aisTxVswrWarn', 'aisTxTrendOn', 'aisBusWarnOn'];
const cfg = Object.assign({}, DEF, flow.get('cfg') || {});

if (msg.req.method === 'POST') {
    const b = msg.payload || {};
    for (const k of Object.keys(RANGE)) {
        if (b[k] === undefined) continue;
        const v = Number(b[k]);
        if (!isFinite(v) || v < RANGE[k][0] || v > RANGE[k][1]) {
            msg.statusCode = 400; msg.payload = { error: k + ' out of range ' + RANGE[k].join('-') }; return [msg, null];
        }
        cfg[k] = v;
    }
    for (const k of BOOL) if (b[k] !== undefined) cfg[k] = !!b[k];
    // Displays senden {mode} oder (alte Firmware) {night}
    if (b.mode !== undefined) {
        if (['day', 'dusk', 'night'].indexOf(b.mode) < 0) { msg.statusCode = 400; msg.payload = { error: 'mode must be day, dusk or night' }; return [msg, null]; }
        cfg.mode = b.mode;
    } else if (b.night !== undefined) cfg.mode = b.night ? 'night' : 'dusk';
    delete cfg.night; delete cfg.nightAuto; delete cfg.briDay; delete cfg.briNight;
    if (['auto', 'true', 'apparent'].indexOf(b.windSource) >= 0) cfg.windSource = b.windSource;
    if (['full', 'short', 'off'].indexOf(b.soundNight) >= 0) cfg.soundNight = b.soundNight;
    if (['tacho', 'classic'].indexOf(b.sailStyle) >= 0) cfg.sailStyle = b.sailStyle;
    if (['anchor', 'cruising', 'offshore'].indexOf(b.aisMode) >= 0) cfg.aisMode = b.aisMode;
    if (['suki', 'cortex'].indexOf(b.aisSource) >= 0) cfg.aisSource = b.aisSource;
    if (['A', 'B'].indexOf(b.radarSel) >= 0) cfg.radarSel = b.radarSel;
    if (typeof b.battInstance === 'string' && /^[\\w-]{1,20}$/.test(b.battInstance)) cfg.battInstance = b.battInstance;
    if (typeof b.sosDesc === 'string') cfg.sosDesc = b.sosDesc.replace(/[^\\w ,.\\-\\/]/g, '').slice(0, 40);
    if (typeof b.fuelInstance === 'string' && /^[\\w.-]{1,30}$/.test(b.fuelInstance)) cfg.fuelInstance = b.fuelInstance;
    if (typeof b.fuelCurve === 'string') {
        const ok = b.fuelCurve.split(',').every((p) => /^\\s*\\d+\\s*:\\s*\\d+(\\.\\d+)?\\s*$/.test(p));
        if (!ok) { msg.statusCode = 400; msg.payload = { error: 'Fuel curve: format rpm:l/h, e.g. 1000:1.2,2000:3.8' }; return [msg, null]; }
        cfg.fuelCurve = b.fuelCurve.replace(/\\s/g, '');
    }
    if (typeof b.dayInstance === 'string' && /^[\\w.-]{1,30}$/.test(b.dayInstance)) cfg.dayInstance = b.dayInstance;
    if (typeof b.waterInstance === 'string' && /^[\\w-]{1,20}$/.test(b.waterInstance)) cfg.waterInstance = b.waterInstance;
    // Zeitzone ist nicht manuell einstellbar — sie kommt automatisch aus der GPS-Position (tzAuto)
    delete cfg.tz;
    if (b.testSeconds !== undefined) cfg.testUntil = Date.now() + Math.min(300, Math.max(0, Number(b.testSeconds) || 0)) * 1000;
    flow.set('cfg', cfg);
    const file = { payload: JSON.stringify(cfg, null, 2) };
    msg.payload = { ok: true, config: cfg };
    return [msg, file];
}
msg.payload = { config: cfg, batteries: flow.get('batt_list') || [], tanks: flow.get('tank_list') || [], fuelTanks: flow.get('fuel_list') || [] };
return [msg, null];"""

http_in('GET config', '/esp-dash/api/config', 'get', 150, 400, 'Config API')
http_in('POST config', '/esp-dash/api/config', 'post', 150, 440, 'Config API')
fn('Config API', CONFIG_FN, 380, 420, [['config antwort'], ['Config schreiben']], outputs=2)
http_out('config antwort', 600, 400, {'Cache-Control': 'no-store'})
add('Config schreiben', 'file', 610, 440, filename=CFG_FILE, filenameType='str',
    appendNewline=False, createDir=True, overwriteFile='true', encoding='utf8')

# ── 3b) WLAN der Displays (je Gerät 2 Netze, DHCP oder feste IP) ─────────────
# Geräte holen ihre Einstellungen jede Minute über /wifi/device (melden dabei IP/SSID/RSSI);
# die Settings-Seite liest /wifi (ohne Passwörter) und schreibt per POST /wifi.
inject('WLAN laden (Start)', 160, 480, 'WLAN lesen', '', [], once_delay=0.5)
add('WLAN lesen', 'file in', 380, 480, [['WLAN übernehmen']], filename=WIFI_FILE,
    filenameType='str', format='utf8', chunk=False, sendError=False, encoding='none', allProps=False)
fn('WLAN übernehmen', """\
try { flow.set('wifi', JSON.parse(msg.payload)); node.status({ fill: 'green', text: 'geladen' }); }
catch (e) { node.status({ fill: 'yellow', text: 'leer' }); }
return null;""", 600, 480)
WIFI_FN = """\
const DEVS = { mini: 'Mini Dash (7")', mini7b: 'Mini Dash 7B (7" 1024x600)', cabin: 'Cabin Watch (3.5")' };
const all = flow.get('wifi') || {};
const stat = flow.get('wifi_status') || {};
const ipok = (s) => /^\\d{1,3}(\\.\\d{1,3}){3}$/.test(s || '') && s.split('.').every((x) => +x <= 255);
const bad = (e) => { msg.statusCode = 400; msg.payload = { error: e }; return [msg, null]; };
const pub = (d) => ({ rev: d.rev || 0, changed: d.changed || 0, by: d.by || '', note: d.note || '',
    nets: [0, 1].map((i) => { const n = (d.nets || [])[i] || {};
        return { ssid: n.ssid || '', hasPass: !!n.pass, dhcp: n.dhcp !== false, ip: n.ip || '', gw: n.gw || '',
                 mask: n.mask || '255.255.255.0', dns: n.dns || '' }; }) });

if (msg.req.method === 'GET' && /\\/device$/.test(msg.req.path)) {          // vom Display
    const q = msg.req.query || {}, dev = q.dev;
    if (!DEVS[dev]) return bad('unknown device');
    stat[dev] = { ssid: q.ssid || '', ip: q.ip || '', rssi: Number(q.rssi), mac: q.mac || '', rev: Number(q.rev) || 0,
                  mode: q.mode || '', fw: q.fw || '', fwres: q.fwres || '', up: Number(q.up) || 0, rst: q.rst || '', pg: String(q.pg || '').slice(0, 40), gh: Number(q.gh) || 0, ts: Date.now() };
    flow.set('wifi_status', stat);
    const d = all[dev] || {};
    msg.payload = { rev: d.rev || 0, nets: d.nets || [] };
    // Firmware-Update anbieten (nur Displays, die ihre Version melden = OTA-fähige Firmware)
    const fws = flow.get('fw') || {}, f = fws[dev];
    if (f && f.ver && q.fw) {
        if (q.fw === f.ver) { if (f.force) { f.force = false; flow.set('fw', fws); } }
        else if (f.auto !== false || f.force)
            msg.payload.fw = { ver: f.ver, size: f.size, sha256: f.sha256, url: '/fw/' + dev + '.bin', force: !!f.force };
    }
    return [msg, null];
}
if (msg.req.method === 'GET') {                                          // Settings-Seite
    const fws = flow.get('fw') || {};
    msg.payload = { now: Date.now(), devices: Object.keys(DEVS).map((k) => ({ id: k, name: DEVS[k], cfg: pub(all[k] || {}), status: stat[k] || null,
                                                                             fw: fws[k] || null })) };
    return [msg, null];
}
const b = msg.payload || {}, dev = b.dev;
if (!DEVS[dev]) return bad('unknown device');
const fromDev = b.source === 'device';
const old = all[dev] || { rev: 0, nets: [] };
const nets = [0, 1].map((i) => {
    const n = (b.nets || [])[i] || {}, o = (old.nets || [])[i] || {};
    const ssid = String(n.ssid || '').trim().slice(0, 32);
    let pass = n.pass;
    if (!fromDev && (pass === undefined || pass === null || pass === '')) pass = ssid === o.ssid ? (o.pass || '') : '';
    return { ssid, pass: String(pass || ''), dhcp: n.dhcp !== false, ip: String(n.ip || '').trim(), gw: String(n.gw || '').trim(),
             mask: String(n.mask || '255.255.255.0').trim(), dns: String(n.dns || '').trim() };
});
for (const n of nets) if (!n.dhcp && ipok(n.ip)) {          // leeres Gateway → x.x.x.1, leere Maske → /24
    if (!n.gw) n.gw = n.ip.split('.').slice(0, 3).join('.') + '.1';
    if (!n.mask) n.mask = '255.255.255.0';
}
if (!nets[0].ssid && !nets[1].ssid) return bad('At least one network is required');
for (let i = 0; i < 2; i++) {
    const n = nets[i], L = 'Network ' + (i + 1) + ': ';
    if (!n.ssid) continue;
    if (n.pass.length && (n.pass.length < 8 || n.pass.length > 63)) return bad(L + 'password must be 8-63 characters');
    if (!n.dhcp && !(ipok(n.ip) && ipok(n.gw) && ipok(n.mask))) return bad(L + 'fixed IP needs a valid IP address (e.g. 192.168.0.10)');
    if (!n.dhcp && n.dns && !ipok(n.dns)) return bad(L + 'invalid DNS address');
}
const rec = { rev: (old.rev || 0) + 1, nets, changed: Date.now(), by: fromDev ? 'device' : 'settings page',
              note: fromDev ? String(b.note || '').slice(0, 80) : '' };
all[dev] = rec;
flow.set('wifi', all);
node.status({ fill: 'green', text: dev + ' rev ' + rec.rev + ' (' + rec.by + ')' });
msg.payload = { ok: true, rev: rec.rev };
return [msg, { payload: JSON.stringify(all, null, 2) }];"""
http_in('GET wifi', '/esp-dash/api/wifi', 'get', 150, 500, 'WLAN API')
http_in('GET wifi device', '/esp-dash/api/wifi/device', 'get', 150, 520, 'WLAN API')
http_in('POST wifi', '/esp-dash/api/wifi', 'post', 150, 540, 'WLAN API')
fn('WLAN API', WIFI_FN, 380, 520, [['wifi antwort'], ['WLAN schreiben']], outputs=2)
http_out('wifi antwort', 600, 500, {'Cache-Control': 'no-store'})
add('WLAN schreiben', 'file', 610, 540, filename=WIFI_FILE, filenameType='str',
    appendNewline=False, createDir=True, overwriteFile='true', encoding='utf8')

# ── 3c) Firmware-Update per WLAN ────────────────────────────────────────────
# build.sh ota legt <dev>.bin nach FW_DIR und meldet Version/Größe/SHA-256 per POST /fw.
# Die Displays bekommen das Angebot über /wifi/device (siehe WLAN API) und laden GET /fw/<dev>.bin.
inject('FW laden (Start)', 160, 600, 'FW lesen Datei', '', [], once_delay=0.5)
add('FW lesen Datei', 'file in', 380, 600, [['FW übernehmen']], filename=FW_FILE,
    filenameType='str', format='utf8', chunk=False, sendError=False, encoding='none', allProps=False)
fn('FW übernehmen', """\
try { flow.set('fw', JSON.parse(msg.payload)); node.status({ fill: 'green', text: 'geladen' }); }
catch (e) { node.status({ fill: 'yellow', text: 'leer' }); }
return null;""", 600, 600)
http_in('POST fw', '/esp-dash/api/fw', 'post', 150, 640, 'FW API')
fn('FW API', """\
// {dev, ver, size, sha256} = neue Firmware (build.sh) · {dev, auto} = Auto-Update an/aus · {dev, force:true} = jetzt aktualisieren
const DEVS = ['mini', 'mini7b', 'cabin'];
const b = msg.payload || {}, dev = b.dev;
const bad = (e) => { msg.statusCode = 400; msg.payload = { error: e }; return [msg, null]; };
if (!DEVS.includes(dev)) return bad('unknown device');
const all = flow.get('fw') || {};
const f = all[dev] || { auto: true };
if (b.ver !== undefined) {
    if (!/^[\\w.-]{1,31}$/.test(String(b.ver))) return bad('invalid version');
    if (!/^[0-9a-f]{64}$/i.test(String(b.sha256 || ''))) return bad('invalid sha256');
    const size = Number(b.size);
    if (!(size > 100000 && size < 3300000)) return bad('invalid size');
    Object.assign(f, { ver: String(b.ver), size, sha256: String(b.sha256).toLowerCase(), uploaded: Date.now(), force: false });
}
if (b.auto !== undefined) f.auto = !!b.auto;
if (b.force) { if (!f.ver) return bad('no firmware uploaded'); f.force = true; }
all[dev] = f;
flow.set('fw', all);
node.status({ fill: 'green', text: dev + ' ' + (f.ver || '-') + (f.auto === false ? ' (manual)' : '') + (f.force ? ' force' : '') });
msg.payload = { ok: true, fw: f };
return [msg, { payload: JSON.stringify(all, null, 2) }];""", 380, 640, [['fw antwort'], ['FW schreiben']], outputs=2)
http_out('fw antwort', 600, 640, {'Cache-Control': 'no-store'})
add('FW schreiben', 'file', 610, 680, filename=FW_FILE, filenameType='str',
    appendNewline=False, createDir=True, overwriteFile='true', encoding='utf8')
http_in('GET fw bin', '/esp-dash/api/fw/:file', 'get', 150, 720, 'FW Datei')
fn('FW Datei', f"""\
const m = /^(mini|mini7b|cabin)\\.bin$/.exec(msg.req.params.file || '');
const f = m && (flow.get('fw') || {{}})[m[1]];
if (!f || !f.ver) {{ msg.statusCode = 404; msg.payload = 'no firmware'; return [null, msg]; }}
msg.filename = '{FW_DIR}/' + m[1] + '.bin';
node.status({{ fill: 'blue', text: m[1] + ' ' + f.ver + ' -> ' + (msg.req.ip || '?') }});
return [msg, null];""", 380, 720, [['FW bin lesen'], ['fw bin antwort']], outputs=2)
add('FW bin lesen', 'file in', 590, 720, [['fw bin antwort']], filename='filename', filenameType='msg',
    format='', chunk=False, sendError=False, encoding='none', allProps=False)
add('FW bin fehlt', 'catch', 590, 760, [['FW 404']], scope=[nid('FW bin lesen')], uncaught=False)
fn('FW 404', """msg.statusCode = 404; msg.payload = 'firmware file missing'; return msg;""", 760, 760, [['fw bin antwort']])
http_out('fw bin antwort', 800, 720, {'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store'})

# ── 4) State + Quittieren (für ESP32 und Simulator) ──────────────────────────
http_in('GET state', '/esp-dash/api/state', 'get', 150, 520, 'State')
fn('State', """\
const st = flow.get('state');
// ?ais=0: Display ist nicht auf dem AIS-Screen → Zielliste weglassen (spart ~7,5 KB je Abruf; Alarme bleiben über alarmKeys)
if (st && msg.req && msg.req.query && msg.req.query.ais === '0' && st.ais) {
    // Wachkalender nur mit ?cal=1 (Kalender-Screen) mitsenden
    msg.payload = Object.assign({}, st, { ais: Object.assign({}, st.ais, { targets: [] }) }, msg.req.query.cal === '1' ? {} : { wcal: null });
    return msg;
}
msg.payload = st || { v: 1, status: 'warn', blink: false, msg: 'Starting ...',
    batt: { st: 'na' }, energy: { ok: false }, weather: { ok: false }, engine: {}, tanks: [], sos: {}, ais: { targets: [] }, sail: { rig: {} }, water: { st: 'na' }, baro: { st: 'na', hist: [] }, wind: { st: 'na', hist: [] }, anchor: { st: 'na' } };
return msg;""", 360, 520, [['state antwort']])
http_out('state antwort', 560, 520, {'Cache-Control': 'no-store'})

# Cabin Watch (3,5"-Display in der Kabine): nur Uhr, Anker, Wind, Bordbatterie, Druck (~1 KB statt ~6 KB)
http_in('GET cabin', '/esp-dash/api/cabin', 'get', 150, 550, 'Cabin')
fn('Cabin', """\
const s = flow.get('state');
if (!s) { msg.payload = { v: 1, stale: true }; return msg; }
const a = s.anchor || {}, m = a.map || {}, w = s.wind || {}, t = (s.weather && s.weather.today) || {};
const d = new Date(s.ts * 1000).toLocaleDateString('en-GB', { timeZone: s.tz || 'UTC', weekday: 'short', day: '2-digit', month: 'short' });
msg.payload = {
    v: 1, ts: s.ts, time: s.time, utc: s.utc, date: d.replace(',', '').toUpperCase(), sr: t.sr || null, ss: t.ss || null,
    status: s.status, blink: s.blink, acked: s.acked, beep: s.beep, keys: s.alarmKeys || [],
    // Warnungen (nur ohne Alarm): erster Text gekürzt + Anzahl, ASCII für die Display-Schrift
    warn: s.status === 'warn' ? String(s.msg || '').split('  |  ')[0].replace(/[^\x20-\x7e]/g, '').slice(0, 90) : '',
    nw: s.status === 'warn' ? String(s.msg || '').split('  |  ').length : 0,
    anc: { st: a.st, act: !!a.act, dist: a.dist, rad: a.rad, depth: m.depth, chain: m.chain, hdg: m.hdg,
           boff: m.boff || null, track: (m.track || []).slice(-60) },
    wind: { st: w.st, kn: w.kn, max: w.max, thr: w.thr, src: w.src || 'AWS', win: w.win, hist: (w.hist || []).slice(-60) },
    batt: { st: (s.batt || {}).st, soc: (s.batt || {}).soc },
    baro: { st: (s.baro || {}).st, hpa: (s.baro || {}).hpa, d: (s.baro || {}).d },
    wp: s.wplan || null,
};
return msg;""", 360, 550, [['cabin antwort']])
http_out('cabin antwort', 560, 550, {'Cache-Control': 'no-store'})

http_in('POST ack', '/esp-dash/api/ack', 'post', 150, 580, 'Quittieren')
fn('Quittieren', """\
const cfg = flow.get('cfg') || {};
const st = flow.get('state') || {};
// je Alarm eigene Quittierdauer: Gewitterwarnungen (MeteoAlarm) 4 h, alle anderen ackMinutes
const now = Date.now(), old = flow.get('ack') || {};
const kUntil = {};
for (const [k, u] of Object.entries(old.kUntil || {})) if (u > now) kUntil[k] = u;
// MOB: Quittung 60 min (stummt den Ton während der Bergung, Position bleibt bis „geborgen“)
for (const k of st.alarmKeys || []) kUntil[k] = now + (k.indexOf('storm_') === 0 ? 240 : k.indexOf('mob_') === 0 ? 60 : (cfg.ackMinutes || 5)) * 60000;
if (st.storm && st.storm.noteKey) kUntil[st.storm.noteKey] = now + 240 * 60000;   // gelbe Gewitterwarnung: Hinweis 4 h ausblenden
flow.set('ack', { until: now + (cfg.ackMinutes || 5) * 60000, keys: st.alarmKeys || [], kUntil });
// Quittierbare Warnungen (nur wenn kein Alarm aktiv): bleiben weg, bis ihre Ursache verschwindet (siehe evaluate.js)
if (!(st.alarmKeys || []).length && (st.warnKeys || []).length) {
    flow.set('warn_ack', Array.from(new Set((flow.get('warn_ack') || []).concat(st.warnKeys))));
}
node.status({ fill: 'blue', text: 'quittiert ' + new Date().toLocaleTimeString() });
msg.payload = { ok: true };
return msg;""", 360, 580, [['ack antwort']])
http_out('ack antwort', 560, 580)

# ── 4a) Mann über Bord: bordweit (Radar-App, später weitere Geräte) ──────────
# POST /mob {action:'set', lat?, lon?, by?} → neue MOB-Position (ohne lat/lon: aktuelle SignalK-Position)
# POST /mob {action:'clear', id} bzw. {action:'clear', id:'all'} → geborgen. Alarm + Anzeige rechnet evaluate.js.
# Wegpunkt „hier“ (POST /mark, z. B. Steuerstand-Taster 3×): gleiches Muster, kein Alarm, max. 20.
for K, F, N, MAXN, Y, COL in (('mob', MOB_FILE, 'MOB', 5, 560, 'red'), ('mark', MARK_FILE, 'Mark', 20, 680, 'blue')):
    inject(f'{N} laden (Start)', 160, Y + 40, f'{N} lesen Datei', '', [], once_delay=0.5)
    add(f'{N} lesen Datei', 'file in', 380, Y, [[f'{N} übernehmen']], filename=F,
        filenameType='str', format='utf8', chunk=False, sendError=False, encoding='none', allProps=False)
    fn(f'{N} übernehmen', f"""\
try {{ const l = JSON.parse(msg.payload); if (Array.isArray(l)) flow.set('{K}', l); node.status({{ fill: l.length ? '{COL}' : 'green', text: l.length + ' {N}' }}); }}
catch (e) {{ node.status({{ fill: 'green', text: 'leer' }}); }}
return null;""", 600, Y)
    http_in(f'POST {K}', f'/esp-dash/api/{K}', 'post', 150, Y + 40, f'{N} API')
    fn(f'{N} API', f"""\
const b = msg.payload || {{}};
const bad = (e) => {{ msg.statusCode = 400; msg.payload = {{ error: e }}; return [msg, null]; }};
let list = (flow.get('{K}') || []).slice();
const now = Date.now();
if (b.action === 'set') {{
    let lat = Number(b.lat), lon = Number(b.lon);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || b.lat == null || b.lon == null) {{
        // keine Position mitgeschickt: eigene Position aus SignalK
        const n = flow.get('sk_nav'), p = n && n.data && n.data.position;
        const v = p && (p.value || (p.values && Object.values(p.values)[0] && Object.values(p.values)[0].value));
        if (!v || typeof v.latitude !== 'number') return bad('no position');
        lat = v.latitude; lon = v.longitude;
    }}
    if (list.length >= {MAXN}) list = list.slice(-{MAXN - 1});
    list.push({{ id: now, lat: +lat.toFixed(6), lon: +lon.toFixed(6), t: now, by: String(b.by || '').replace(/[^\\w .-]/g, '').slice(0, 30) }});
}} else if (b.action === 'clear') {{
    list = b.id === 'all' ? [] : list.filter((m) => m.id !== Number(b.id));
}} else return bad('action set|clear');
flow.set('{K}', list);
node.status({{ fill: list.length ? '{COL}' : 'green', text: list.length + ' {N}' }});
msg.payload = {{ ok: true, {K}: list }};
return [msg, {{ payload: JSON.stringify(list) }}];""", 380, Y + 40, [[f'{K} antwort'], [f'{N} schreiben']], outputs=2)
    http_out(f'{K} antwort', 600, Y + 40, {'Cache-Control': 'no-store'})
    add(f'{N} schreiben', 'file', 610, Y + 80, filename=F, filenameType='str',
        appendNewline=False, createDir=True, overwriteFile='true', encoding='utf8')

# ── 4b) Anker einholen (systemweit über Supabase, nur Stoppen — Setzen geht hier nicht) ──
http_in('POST anchor-up', '/esp-dash/api/anchor-up', 'post', 150, 620, 'Anker-up Request')
fn('Anker-up Request', f"""\
// silence_alarm = Anker inaktiv + Alarm aus + Eskalation zurück + Pushover widerrufen
// (wie der Zeus-MFD-Client). dryRun: nur Auth/Erreichbarkeit prüfen, ändert nichts.
const dry = !!(msg.payload && msg.payload.dryRun);
msg.dryRun = dry;
msg.url = '{MFD_FN}';
msg.method = 'POST';
msg.headers = {{ 'content-type': 'application/json' }};
msg.requestTimeout = 8000;
msg.payload = {{ api_key: '{MFD_KEY}', action: dry ? 'dry_run_noop' : 'silence_alarm' }};
node.status({{ fill: 'yellow', text: dry ? 'dry run' : 'sende anchor up' }});
return msg;""", 380, 620, [['Supabase POST']])
add('Supabase POST', 'http request', 590, 620, [['Anker-up Antwort']], method='POST', ret='obj',
    paytoqs='ignore', url='', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[])
fn('Anker-up Antwort', """\
const code = msg.statusCode;
delete msg.headers;  // Antwort-Header der Edge Function nicht weiterreichen
if (msg.dryRun) {
    // Unbekannte Aktion → 400 heißt: Key gültig, Funktion erreichbar
    const ok = code === 400 && msg.payload && /Unknown action/.test(msg.payload.error || '');
    msg.statusCode = ok ? 200 : 502;
    msg.payload = { ok: ok, dryRun: true, upstream: code };
} else if (code === 200 && msg.payload && msg.payload.ok) {
    // Cache sofort aktualisieren, damit Display/Simulator nicht auf den nächsten 5-s-Poll warten
    const prev = flow.get('anchor') || {};
    const data = Object.assign({}, prev.data || {}, { anchor: msg.payload.anchor });
    flow.set('anchor', { data: data, t: Date.now() });
    context.set('localDragSince', 0);
    node.status({ fill: 'green', text: 'anchor up ' + new Date().toLocaleTimeString() });
    msg.payload = { ok: true };
} else {
    node.status({ fill: 'red', text: 'Fehler ' + code });
    msg.statusCode = 502;
    msg.payload = { ok: false, error: (msg.payload && msg.payload.error) || ('upstream ' + code) };
}
return msg;""", 800, 620, [['anchor-up antwort']])
http_out('anchor-up antwort', 1000, 620)

# ── 4d) Ankeralarm: der Pi rechnet, Supabase benachrichtigt ──
# evaluate.js legt flow.anchor_drift = {drag, dist, lat, lon} ab. Gemeldet wird nur ein Wechsel (Beginn/Ende)
# und während des Alarms alle 5 min der aktuelle Abstand (für die Telegram-Wiederholungen).
# Ohne Internet wird wiederholt, bis Supabase bestätigt. Supabase ruft daraufhin anchor-check auf.
inject('Drift prüfen 5 s', 150, 1820, 'Drift melden', 5, [], once_delay=10)
fn('Drift melden', f"""\
const d = flow.get('anchor_drift');
if (!d) return null;
const sent = flow.get('anchor_drift_sent') || {{}};
const now = Date.now();
if (sent.drag === d.drag && !(d.drag && now - (sent.t || 0) > 300000)) return null;
if (now - (context.get('try') || 0) < 15000) return null;   // höchstens alle 15 s neu versuchen
context.set('try', now);
msg.url = '{MFD_FN}';
msg.method = 'POST';
msg.headers = {{ 'content-type': 'application/json' }};
msg.requestTimeout = 8000;
msg.drag = d.drag;
msg.payload = {{ api_key: '{MFD_KEY}', action: 'drift_report', drag: d.drag, dist_m: d.dist, lat: d.lat, lon: d.lon }};
return msg;""", 340, 1820, [['Supabase POST Drift']])
add('Supabase POST Drift', 'http request', 540, 1820, [['Drift bestätigt']], method='POST', ret='obj',
    paytoqs='ignore', url='', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[])
fn('Drift bestätigt', """\
if (msg.statusCode === 200 && msg.payload && msg.payload.ok) {
    flow.set('anchor_drift_sent', { drag: msg.drag, t: Date.now() });
    node.status({ fill: msg.drag ? 'red' : 'green', text: (msg.drag ? 'Drift gemeldet ' : 'Ende gemeldet ') + new Date().toLocaleTimeString() });
} else {
    node.status({ fill: 'yellow', text: 'Supabase ' + (msg.statusCode || 'offline') + ', neuer Versuch' });
}
return null;""", 740, 1820)

# ── 4e) B&G-App (Zeus, /mfd-anchor/) nur im Bord-LAN: Zustand aus dem Cache, Aktionen über Node-RED ──
# Spart die 3-s-Abfrage der B&G-App bei Supabase; der Bootsschlüssel bleibt im Flow statt in der Seite.
http_in('GET mfd', '/esp-dash/api/mfd', 'get', 150, 1880, 'MFD Zustand')
fn('MFD Zustand', """\
const c = flow.get('anchor') || {};
const st = (flow.get('state') || {}).anchor || {};
const a = c.data && c.data.anchor;
// Bootsdaten aus dem SignalK-Cache (Baumform wie die SignalK-REST-API) – die Seite braucht so keinen Port 3000
const d = (k) => { const o = flow.get('sk_' + k); return (o && o.data) || {}; };
const nv = d('nav'), wd = d('wind'), dp = d('depth');
// wahrer Kurs nur frisch (sonst bliebe der letzte Wert im Speicher stehen); Ersatz: magnetisch + Missweisung
const fr = (l) => l && typeof l.value === 'number' && Date.now() - Date.parse(l.timestamp) < 30000 ? l : null;
const hT = fr(nv.headingTrue), hM = fr(nv.headingMagnetic), mv = nv.magneticVariation;
const hdgT = hT || (hM ? { value: hM.value + (mv && typeof mv.value === 'number' ? mv.value : 0), timestamp: hM.timestamp } : undefined);
const sk = { navigation: { position: nv.position, headingTrue: hdgT, headingMagnetic: hM || undefined },
    environment: { wind: { angleApparent: wd.angleApparent, speedApparent: wd.speedApparent }, depth: { belowKeel: dp.belowKeel, belowTransducer: dp.belowTransducer } } };
msg.payload = { anchor: a ? Object.assign({}, a, { alarming: st.st === 'alarm' }) : null, dist_m: st.dist, local: !!st.local, sk };
return msg;""", 340, 1880, [['mfd antwort']])
http_out('mfd antwort', 540, 1900)
http_in('POST mfd', '/esp-dash/api/mfd', 'post', 150, 1920, 'MFD Aktion')
fn('MFD Aktion', f"""\
const ALLOWED = ['set_anchor', 'drop_anchor_now', 'set_anchor_by_gps', 'update_settings', 'clear_anchor', 'mute_alarm', 'silence_alarm'];
const b = msg.payload || {{}};
if (ALLOWED.indexOf(b.action) < 0) {{ msg.statusCode = 400; msg.payload = {{ ok: false, error: 'unknown action' }}; return [null, msg]; }}
const body = Object.assign({{}}, b, {{ api_key: '{MFD_KEY}' }});
msg.url = '{MFD_FN}';
msg.method = 'POST';
msg.headers = {{ 'content-type': 'application/json' }};
msg.requestTimeout = 8000;
msg.payload = body;
return [msg, null];""", 340, 1940, [['Supabase POST 2'], ['mfd antwort']], outputs=2)

# ── 4c) Anker-Aktionen vom Display/Simulator (systemweit über Supabase mfd-anchor) ──
# Setzen/Ändern berechnet Node-RED aus der Live-Position (SignalK) — das Display schickt nur die Absicht.
http_in('POST anchor', '/esp-dash/api/anchor', 'post', 150, 720, 'Anker-Aktion bauen')
fn('Anker-Aktion bauen', f"""\
const b = msg.payload || {{}};
const st = flow.get('state') || {{}};
const m = (st.anchor && st.anchor.map) || {{}};
const toR = Math.PI / 180;
function dest(lat, lon, brg, d) {{
    const R = 6371000, a = brg * toR, dr = d / R, la1 = lat * toR, lo1 = lon * toR;
    const la2 = Math.asin(Math.sin(la1) * Math.cos(dr) + Math.cos(la1) * Math.sin(dr) * Math.cos(a));
    const lo2 = lo1 + Math.atan2(Math.sin(a) * Math.sin(dr) * Math.cos(la1), Math.cos(dr) - Math.sin(la1) * Math.sin(la2));
    return [la2 / toR, ((lo2 / toR) + 540) % 360 - 180];
}}
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
let body = null, err = null;
switch (b.action) {{
    case 'drop_now':        // wie "Drop Anchor Now" der Pro App: Bug-Position, Radius = 6 × Tiefe
        if (m.blat == null) {{ err = 'no GPS position'; break; }}
        body = {{ action: 'drop_anchor_now', lat: m.blat, lon: m.blon, hdg_deg: m.hdg != null ? m.hdg : 0, depth_m: m.depth }};
        break;
    case 'set': {{          // wie "Set Anchor": Anker = Boot + Peilung × Kette
        if (m.blat == null) {{ err = 'no GPS position'; break; }}
        const brg = num(b.bearing_deg) != null ? b.bearing_deg : (m.hdg != null ? m.hdg : 0);
        const chain = num(b.chain_length_m) != null ? b.chain_length_m : 0;
        const p = dest(m.blat, m.blon, brg, chain);
        body = {{ action: 'set_anchor', lat: p[0], lon: p[1], radius_m: num(b.radius_m) != null ? b.radius_m : 50,
            chain_length_m: chain, bearing_deg: brg, anchor_depth_at_set: m.depth }};
        break;
    }}
    case 'restore':         // letzten Anker wieder scharf schalten (Position bleibt)
        if (m.lat == null) {{ err = 'no previous anchor'; break; }}
        body = {{ action: 'set_anchor', lat: m.lat, lon: m.lon, radius_m: st.anchor.rad || 50,
            chain_length_m: m.chain || 0, bearing_deg: m.brg || 0, anchor_depth_at_set: m.dset }};
        break;
    case 'move': {{         // Kette/Peilung bei aktivem Anker → Anker neu projizieren (wie Pro App)
        if (m.blat == null) {{ err = 'no GPS position'; break; }}
        if (m.alarming) {{ err = 'not while alarming'; break; }}
        const brg = num(b.bearing_deg) != null ? b.bearing_deg : (m.brg || 0);
        const chain = num(b.chain_length_m) != null ? b.chain_length_m : (m.chain || 0);
        const p = dest(m.blat, m.blon, brg, chain);
        body = {{ action: 'set_anchor', lat: p[0], lon: p[1], radius_m: st.anchor.rad || 50,
            chain_length_m: chain, bearing_deg: brg, anchor_depth_at_set: m.dset }};
        break;
    }}
    case 'radius':
        if (num(b.radius_m) == null) {{ err = 'radius_m required'; break; }}
        body = {{ action: 'update_settings', radius_m: b.radius_m }};
        break;
    case 'up':   body = {{ action: 'silence_alarm' }}; break;
    case 'mute': body = {{ action: 'mute_alarm' }}; break;
    case 'dry':  body = {{ action: 'dry_run_noop' }}; msg.dryRun = true; break;
    default: err = 'unknown action';
}}
if (err) {{ msg.statusCode = 400; msg.payload = {{ ok: false, error: err }}; return [null, msg]; }}
body.api_key = '{MFD_KEY}';
msg.url = '{MFD_FN}';
msg.method = 'POST';
msg.headers = {{ 'content-type': 'application/json' }};
msg.requestTimeout = 8000;
msg.payload = body;
node.status({{ fill: 'yellow', text: b.action }});
return [msg, null];""", 380, 720, [['Supabase POST 2'], ['anchor antwort']], outputs=2)
add('Supabase POST 2', 'http request', 590, 700, [['Anker-up Antwort']], method='POST', ret='obj',
    paytoqs='ignore', url='', tls='', persist=False, proxy='', insecureHTTPParser=False,
    authType='', senderr=False, headers=[])
http_out('anchor antwort', 600, 760)

# ── 4b) Radar (B&G HALO über mayara) → kompaktes Rundraster für Screen 9 ──
# mayara (systemd-Dienst auf dem Pi) liefert je Radar-Bereich (HALO Dual Range: A/B) einen
# WebSocket mit Protobuf-Strahlen (2048 je Umdrehung, bis 1024 Werte, Reichweite in m).
# Hier: 512 Richtungen × 192 Entfernungsstufen, je Zelle der stärkste Wert 0…15 (4 Bit).
# GET /esp-dash/api/radar → 20 Byte Kopf + 49152 Byte Raster (2 Zellen je Byte, obere 4 Bit zuerst):
#   'RDR2', u32 Reichweite m, u16 Richtungen, u16 Stufen, u32 Alter ms, u8 Bereich 0 = A / 1 = B, u8 Senden, u16 frei
#
# Ressourcen schonen: Die Verbindung zu mayara besteht nur, solange das ESP (oder der Simulator) das Radar
# abfragt — beide fragen nur auf dem Radar-Screen ab (1×/s). 15 s ohne Abfrage → Verbindung zu, keine Last.
# Nur der gewählte Bereich (radarSel) wird verbunden, ohne permessage-deflate (lokal, spart das Entpacken),
# und der Decoder läuft direkt im Funktionsknoten (keine Node-RED-Nachricht je WebSocket-Paket).
MAYARA = 'ws://127.0.0.1:6502/signalk/v2/api/vessels/self/radars'
RADAR_IDLE_MS = 15000
RADAR_FN = """\
// Verbindungsverwaltung (alle 2 s): verbinden, solange das Radar abgefragt wird; sonst trennen.
const now = Date.now();
const active = now - (flow.get('radar_seen') || 0) < __IDLE__;
const sel = ((flow.get('cfg') || {}).radarSel) === 'B' ? 'B' : 'A', id = 'nav6578' + sel;
let C = context.get('conn');
if (C && (!active || C.id !== id)) { try { C.ws.terminate(); } catch (e) {} C = null; context.set('conn', null); }
if (!active) { node.status({ fill: 'grey', shape: 'ring', text: 'Ruhe (Radar-Screen nicht aktiv)' }); return null; }
if (C && C.ws.readyState <= 1) {
    node.status({ fill: C.ws.readyState === 1 ? 'green' : 'yellow', shape: 'dot', text: id + ' ' + C.rate + ' Pakete/s' });
    C.rate = 0;
    return null;
}

// Protobuf RadarMessage { repeated Spoke spokes = 2 } dekodieren und ins Rundraster eintragen
// (je Zelle das Maximum der 4 Strahlen einer Richtung; Index-Tabelle statt Division je Wert).
const NA = 512, NR = 192, SPR = 2048, STEP = SPR / NA;
function decode(b) {
    const t = Date.now();
    let R = flow.get('radar_' + id);
    if (!R) { R = { cells: new Uint8Array(NA * NR), range: 0, t: 0 }; flow.set('radar_' + id, R); }
    const setCfg = flow.get('radar_set_' + id) || 0, cells = R.cells, n = b.length;
    let i = 0;
    const vi = () => { let v = 0, m = 1, c; do { c = b[i++]; v += (c & 127) * m; m *= 128; } while (c & 128); return v; };
    while (i < n) {
        const key = vi(), f = key >> 3, wt = key & 7;
        if (wt !== 2) { if (wt === 0) vi(); else if (wt === 1) i += 8; else if (wt === 5) i += 4; else break; continue; }
        const len = vi(), end = i + len;
        if (f !== 2) { i = end; continue; }
        let angle = 0, range = 0, d0 = -1, dl = 0;
        while (i < end) {
            const k2 = vi(), f2 = k2 >> 3, w2 = k2 & 7;
            if (w2 === 0) { const v = vi(); if (f2 === 1) angle = v; else if (f2 === 3) range = v; }
            else if (w2 === 2) { const l2 = vi(); if (f2 === 5) { d0 = i; dl = l2; } i += l2; }
            else if (w2 === 1) i += 8;
            else if (w2 === 5) i += 4;
            else i = end;
        }
        i = end;
        if (d0 < 0 || !dl) continue;
        const ai = ((angle % SPR) / STEP) | 0;
        const first = ai !== R.ai;                       // erster von 4 Strahlen dieser Richtung
        R.ai = ai;
        // Strahl reicht bis range m (über die Bildecken hinaus); angezeigt wird bis zur am Plotter
        // eingestellten Reichweite (controls/range) → gleicher Zoom wie am Zeus
        const setR = setCfg || range, frac = range ? Math.min(1, setR / range) : 1;
        if (setR !== R.range || t - R.t > 3000) cells.fill(0);   // neue Reichweite / nach Pause: alte Echos weg
        const L = Math.max(1, Math.round(dl * frac));
        if (L !== R.mapL) { R.map = new Uint16Array(L); for (let j = 0; j < L; j++) R.map[j] = (j * NR / L) | 0; R.mapL = L; }
        const map = R.map, row = ai * NR;
        if (first) cells.fill(0, row, row + NR);
        for (let j = 0; j < L; j++) {
            let v = b[d0 + j];
            if (v === 0 || v > 18) continue;             // leer / Nachleuchten (History)
            if (v > 15) v = 15;                          // Doppler (17/18) wie starkes Echo
            const c = row + map[j];
            if (v > cells[c]) cells[c] = v;
        }
        R.range = setR;
        R.t = t;
    }
}

const ws = new WS('__URL__/' + id + '/spokes', { perMessageDeflate: false });
C = { id, ws, rate: 0 };
context.set('conn', C);
ws.on('message', (data) => { C.rate++; try { decode(data); } catch (e) { node.warn('Radar: ' + e.message); } });
ws.on('error', (e) => node.status({ fill: 'red', shape: 'ring', text: 'mayara: ' + e.message }));
ws.on('close', () => { if (context.get('conn') === C) context.set('conn', null); });
node.status({ fill: 'yellow', shape: 'dot', text: 'verbinde ' + id });
return null;"""
add('Radar Verbindung', 'function', 380, 820, [], func=RADAR_FN.replace('__IDLE__', str(RADAR_IDLE_MS)).replace('__URL__', MAYARA),
    outputs=1, timeout=0, noerr=0, initialize='',
    finalize="const C = context.get('conn');\nif (C) { try { C.ws.terminate(); } catch (e) {} }\ncontext.set('conn', null);",
    libs=[{'var': 'WS', 'module': 'ws'}])
inject('Radar Takt', 150, 820, 'Radar Verbindung', 2, [], once_delay=3)

for i, rid in enumerate(['nav6578A', 'nav6578B']):
    inject(f'Radar Reichweite holen {rid}', 150, 940 + i * 40, f'Radar range {rid}', 2, [], once_delay=5)
    add(f'Radar range {rid}', 'http request', 380, 940 + i * 40, [[f'Radar Reichweite {rid}']], method='GET', ret='obj',
        paytoqs='ignore', url=f'http://127.0.0.1:6502/signalk/v2/api/vessels/self/radars/{rid}/controls', tls='',
        persist=False, proxy='', insecureHTTPParser=False, authType='', senderr=False, headers=[])
    fn(f'Radar Reichweite {rid}', f"""// am Plotter eingestellte Reichweite (m) und Sendestatus (power: 2 = Senden, 1 = Standby)
const c = msg.statusCode === 200 && msg.payload;
if (c && c.range && c.range.value > 0) flow.set('radar_set_{rid}', c.range.value);
flow.set('radar_pw_{rid}', c && c.power ? c.power.value : 0);
return null;""", 600, 940 + i * 40)
http_in('GET radar', '/esp-dash/api/radar', 'get', 150, 900, 'Radar ausliefern')
fn('Radar ausliefern', """\
// immer nur der gewählte Bereich (HALO Dual Range A/B, Einstellung radarSel) — nicht hin- und herspringen.
// Kopf 20 Byte: 'RDR2', u32 Reichweite m, u16 Richtungen, u16 Stufen, u32 Alter ms, u8 Bereich (0 = A, 1 = B), u8 Senden (1/0), u16 frei
const now = Date.now(), NA = 512, NR = 192;
flow.set('radar_seen', now);   // hält die mayara-Verbindung offen (Radar Verbindung)
const sel = ((flow.get('cfg') || {}).radarSel) === 'B' ? 'B' : 'A', id = 'nav6578' + sel;
const R = flow.get('radar_' + id), pw = flow.get('radar_pw_' + id);
const live = !!(R && R.t && now - R.t < 3000 && pw === 2);   // gestoppt / Standby → leeres Bild, keine Geisterechos
const out = Buffer.alloc(20 + NA * NR / 2);
out.write('RDR2', 0, 'ascii');
out.writeUInt32LE(R && R.range ? R.range : (flow.get('radar_set_' + id) || 0), 4);
out.writeUInt16LE(NA, 8); out.writeUInt16LE(NR, 10);
out.writeUInt32LE(R && R.t ? Math.min(0xffffffff, now - R.t) : 0xffffffff, 12);
out[16] = sel === 'B' ? 1 : 0; out[17] = live ? 1 : 0;
if (live) for (let i = 0, o = 20; i < NA * NR; i += 2, o++) out[o] = (R.cells[i] << 4) | R.cells[i + 1];
msg.payload = out;
return msg;""", 380, 900, [['radar antwort']])
http_out('radar antwort', 580, 900, {'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store'})

# ── 5) Web-Seiten: Simulator + Einstellungen ─────────────────────────────────
for i, (name, url, file) in enumerate([('Simulator', '/esp-dash', 'index.html'),
                                       ('Einstellungen', '/esp-dash/settings', 'settings.html')]):
    yy = 660 + i * 40
    http_in(f'GET {name}', url, 'get', 150, yy, f'{name} HTML')
    add(f'{name} HTML', 'template', 360, yy, [[f'{name} antwort']], field='payload',
        fieldType='msg', format='html', syntax='plain', template=(HERE / 'web' / file).read_text(),
        output='str')
    http_out(f'{name} antwort', 560, yy, {'Content-Type': 'text/html; charset=utf-8'})

flow = {'id': TAB, 'label': LABEL, 'disabled': False,
        'info': 'Backend für das Waveshare ESP32-S3 7" Mini-Dashboard. Quelle: '
                'SUKI DASHBOARD PRO/esp32-mini-dashboard/nodered (build_flow.py). '
                'Nicht im Editor ändern — wird beim nächsten Deploy überschrieben.',
        'nodes': nodes, 'configs': configs + [ws_cfg, ws_all_cfg, orca_cfg]}
(HERE / 'flow.json').write_text(json.dumps(flow, indent=2, ensure_ascii=False))
print(f'flow.json geschrieben ({len(nodes)} Nodes, Tab {TAB})')

def mfd_key():
    """MFD_API_KEY aus der Umgebung oder der (git-ignorierten) .env im Repo-Wurzelordner."""
    import os
    k = os.environ.get('MFD_API_KEY')
    env = HERE.parent.parent / '.env'
    if not k and env.exists():
        k = next((l.split('=', 1)[1].strip() for l in env.read_text().splitlines() if l.startswith('MFD_API_KEY=')), None)
    if not k or not k.startswith('mfd-'):
        sys.exit('MFD_API_KEY fehlt (in .env oder Umgebung) — Deploy abgebrochen')
    return k


if '--deploy' in sys.argv:
    hdr = {'Content-Type': 'application/json', 'Node-RED-Deployment-Type': 'flows'}
    # Node-RED vergibt beim Anlegen eine eigene Tab-ID → Tab über das Label finden
    cur = json.loads(urllib.request.urlopen(urllib.request.Request(
        f'{NODE_RED}/flows', headers={'Node-RED-API-Version': 'v2'}), timeout=10).read())
    tab = next((n['id'] for n in cur['flows'] if n['type'] == 'tab' and n.get('label') == LABEL), None)
    exists = tab is not None
    if exists:
        flow['id'] = tab
        for n in nodes:
            n['z'] = tab
    req = urllib.request.Request(f'{NODE_RED}/flow' + (f'/{tab}' if exists else ''),
                                 data=json.dumps(flow).replace(MFD_KEY, mfd_key()).encode(), headers=hdr,
                                 method='PUT' if exists else 'POST')
    print(('Aktualisiert' if exists else 'Angelegt'), urllib.request.urlopen(req, timeout=20).read().decode())
