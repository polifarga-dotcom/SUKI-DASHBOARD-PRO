// Vesper Cortex → SUKI: liest die lokale Cortex-WebSocket-API (nur lesend) und liefert den AIS-Alarmstand
// als JSON an Node-RED: GET http://127.0.0.1:8095/state. Node 22, keine Abhängigkeiten.
// Protokoll: ws://HOST:8000/v3/openChannel?generateToken → "N:ChannelIdentifier{token}" →
// GET /v3/subscribeChannel/<Kanal>?token=… ; Nachrichten "<id>:<Typ><json>".
// DeviceInfo (enthält das Cortex-WLAN-Passwort) wird bewusst NICHT abonniert.
import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';

// Cortex-Adresse zentral im Bootsprofil der Radar-App (Setup → Netzwerk → Vesper Cortex); CORTEX_HOST überschreibt
const BOAT_FILE = process.env.BOAT_FILE ?? '/home/admin/chart-proxy-data/boat.json';
export function cortexHost(env = process.env.CORTEX_HOST, file = BOAT_FILE) {
	if (env) return env;
	try {
		return String(JSON.parse(readFileSync(file, 'utf8')).hosts?.cortex || '').split(':')[0].trim();
	} catch {
		return '';
	}
}
let HOST = '';
const PORT = Number(process.env.PORT ?? 8095);
const CHANNELS = ['TargetCalculations', 'CollisionProfiles', 'CollisionProfileControl', 'MonitorModeControl', 'ActiveAlarm', 'AlarmSound', 'TransponderStatus'];
const TARGET_TTL = 600e3; // Ziel ohne Update → weg (Cortex sendet nur Änderungen; ruhende Ziele melden sich lange nicht)
const SILENT = 30e3; // so lange ohne Nachricht → Cortex gilt als offline
const VSWR_FILE = process.env.VSWR_FILE ?? new URL('./vswr.json', import.meta.url).pathname;
const RECONNECT = 15e3; // ruhige Lage sendet nichts: dann neu verbinden, das liefert die volle Zielliste (= Lebenszeichen)

export function parse(raw) {
	const m = /^([^:]*):([A-Za-z]+)([\s\S]*)$/.exec(String(raw));
	if (!m) return null;
	let data = null;
	try {
		data = m[3] ? JSON.parse(m[3]) : null;
	} catch {
		return null;
	}
	return { type: m[2], data };
}

export function newStore() {
	return { last: 0, targets: new Map(), profiles: [], profileId: null, monitorMode: null, activeAlarm: null, alarmSound: null, xpdr: null, tx: null, txAt: 0, vswr: { hours: [], cur: null } };
}

/** eine Nachricht in den Stand übernehmen */
export function apply(st, type, data, now = Date.now()) {
	st.last = now;
	if (type === 'TargetCalculations') {
		for (const t of Array.isArray(data) ? data : [data]) if (t && t.mmsi != null) st.targets.set(String(t.mmsi), { ...t, t: now });
	} else if (type === 'CollisionProfiles') st.profiles = data?.collisionProfiles ?? [];
	else if (type === 'CollisionProfileControl') st.profileId = data?.profileId ?? null;
	else if (type === 'MonitorModeControl') st.monitorMode = data?.mode ?? null;
	else if (type === 'ActiveAlarm') st.activeAlarm = data;
	else if (type === 'AlarmSound') st.alarmSound = data;
	else if (type === 'TransponderStatus' && data) {
		// eigener AIS-Sender; txCount steigt mit jedem gesendeten Bericht → Zeitpunkt des letzten Anstiegs merken
		const tx = Math.max(0, ...(data.channels ?? []).map((c) => c.txCount ?? 0));
		if (tx !== st.tx) (st.tx = tx), (st.txAt = now);
		st.xpdr = { ...data, t: now };
		if (Number.isFinite(data.vswrLevel)) vswrAdd(st.vswr, data.vswrLevel, now);
	}
}

/** Stand für Node-RED: Alarmflags je Ziel, TCPA in s ab jetzt */
export function snapshot(st, now = Date.now()) {
	const targets = [];
	for (const [k, t] of st.targets) {
		if (now - t.t > TARGET_TTL) {
			st.targets.delete(k);
			continue;
		}
		targets.push({
			m: k,
			cpaA: !!t.cpaAlarmTriggered,
			guardA: !!t.guardAlarmTriggered,
			proxA: !!t.proximityAlarmTriggered,
			lost: !!t.isLost,
			filt: !!t.isFiltered,
			pri: t.priority ?? null,
			ds: t.dangerState ?? null,
			cpa: t.hasCpa && Number.isFinite(t.cpa) ? +t.cpa.toFixed(3) : null,
			tcpa: t.hasCpa && Number.isFinite(t.tcpa) ? Math.round(t.tcpa - now / 1000) : null,
			r: Number.isFinite(t.range) ? +t.range.toFixed(3) : null,
			b: Number.isFinite(t.bearing) ? Math.round(t.bearing) : null
		});
	}
	const p = st.profiles.find((x) => x.id === st.profileId) ?? null;
	return {
		ok: st.last > 0 && now - st.last < SILENT,
		age: st.last ? Math.round((now - st.last) / 1000) : null,
		profile: p,
		profiles: st.profiles,
		monitorMode: st.monitorMode,
		activeAlarm: st.activeAlarm,
		alarmSound: st.alarmSound,
		xpdr: xpdrSnap(st, now),
		targets
	};
}

// ── Antennen-Frühwarnung: Normalwert lernen ─────────────────────────────────
// Der Rohwert vswrLevel schwankt stark (Minuten: 47…179) und hat keine dokumentierte Einheit. Deshalb je Stunde
// den Median bilden; Normalwert = Median der Stundenwerte der letzten 30 Tage, aktuell = Median der letzten 6 Stunden.
// shortcut: der Normalwert wandert mit (30 Tage); eine sehr langsame Verschlechterung über Monate fällt nicht auf.
export const VSWR = { learnH: 7 * 24, minHours: 100, keepH: 30 * 24, nowH: 6 };
const median = (a) => {
	const b = [...a].sort((x, y) => x - y), m = b.length >> 1;
	return b.length ? (b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2) : null;
};
/** Messwert aufnehmen; liefert true, wenn eine Stunde abgeschlossen wurde (dann speichern) */
export function vswrAdd(v, val, now) {
	const h = Math.floor(now / 36e5);
	let done = false;
	if (v.cur && v.cur.h !== h) {
		if (v.cur.xs.length >= 10) {
			v.hours.push([v.cur.h, median(v.cur.xs)]);
			done = true;
		}
		v.hours = v.hours.filter(([x]) => x > h - VSWR.keepH);
		v.cur = null;
	}
	v.cur ??= { h, xs: [], t: 0 };
	if (now - v.cur.t >= 5000) (v.cur.xs.push(val), (v.cur.t = now)); // höchstens alle 5 s, ~720 Werte je Stunde
	return done;
}
/** Lernstand und Vergleich: learn 0…1, base = Normalwert, now = aktuell, pct = Abweichung in % (null beim Lernen) */
export function vswrState(v) {
	const hs = v.hours;
	const span = hs.length ? hs[hs.length - 1][0] - hs[0][0] + 1 : 0;
	const learn = Math.min(1, span / VSWR.learnH, hs.length / VSWR.minHours);
	if (learn < 1) return { learn: +learn.toFixed(2), base: null, now: null, pct: null };
	const base = median(hs.slice(0, -VSWR.nowH).map(([, m]) => m));
	const cur = median(hs.slice(-VSWR.nowH).map(([, m]) => m));
	return { learn: 1, base, now: cur, pct: base > 0 ? Math.round((cur / base - 1) * 100) : null };
}

/** Sender-Zustand kompakt; txAge = s seit dem letzten gesendeten Bericht (ab Dienststart gezählt) */
export function xpdrSnap(st, now = Date.now()) {
	const x = st.xpdr;
	if (!x || now - x.t > SILENT) return null;
	return {
		mmsiOk: x.mmsiConfigured !== false,
		silentOff: x.silentModeIsOff !== false,
		startup: x.startupComplete !== false,
		gpsFix: x.gpsPositionFix !== false,
		reportSent: x.positionReportSent !== false,
		integrity: x.integrityCheck !== false,
		vswrOk: x.acceptableVSWR !== false,
		vswr: x.vswrLevel ?? null,
		txAge: st.txAt ? Math.round((now - st.txAt) / 1000) : null,
		trend: vswrState(st.vswr),
		ch: (x.channels ?? []).map((c) => ({ f: c.frequency, rssi: c.rssi, rx: c.rxCount, tx: c.txCount }))
	};
}

function run() {
	const st = newStore();
	try {
		const j = JSON.parse(readFileSync(VSWR_FILE, 'utf8'));
		if (Array.isArray(j.hours)) st.vswr.hours = j.hours.filter((x) => Array.isArray(x) && x.length === 2 && x.every(Number.isFinite));
	} catch {}
	let saved = st.vswr.hours.length;
	setInterval(() => {
		// abgeschlossene Stunden sichern (Neustart verliert höchstens die laufende Stunde)
		if (st.vswr.hours.length === saved && st.vswr.hours.at(-1)?.[0] === st.vswr.saveH) return;
		try {
			writeFileSync(VSWR_FILE, JSON.stringify({ hours: st.vswr.hours }));
			saved = st.vswr.hours.length;
			st.vswr.saveH = st.vswr.hours.at(-1)?.[0];
		} catch (e) {
			console.log(`vswr save: ${e.message}`);
		}
	}, 60e3);
	let ws = null;
	const connect = () => {
		HOST = cortexHost(); // bei jedem Verbindungsversuch neu → Änderung im Setup greift ohne Neustart
		if (!HOST) return (ws = null);
		ws = new WebSocket(`ws://${HOST}:8000/v3/openChannel?generateToken`);
		const sock = ws;
		sock.onmessage = (ev) => {
			const m = parse(ev.data);
			if (!m) return;
			if (m.type === 'ChannelIdentifier' && m.data?.token) {
				const tok = encodeURIComponent(m.data.token);
				for (const c of CHANNELS)
					fetch(`http://${HOST}:8000/v3/subscribeChannel/${c}?token=${tok}`, { signal: AbortSignal.timeout(5e3) }).catch((e) => console.log(`subscribe ${c}: ${e.message}`));
				return;
			}
			apply(st, m.type, m.data);
		};
		sock.onclose = () => {
			if (ws === sock) ws = null;
		};
		sock.onerror = () => {};
	};
	setInterval(() => {
		// stumm oder getrennt → neu verbinden
		if (ws && Date.now() - Math.max(st.last, ws.t0) < RECONNECT) return;
		try {
			ws?.close();
		} catch {}
		connect();
		if (ws) ws.t0 = Date.now();
	}, 5e3);
	connect();
	if (ws) ws.t0 = Date.now();

	http
		.createServer((req, res) => {
			if (req.method === 'GET' && req.url === '/state') {
				res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
				res.end(JSON.stringify(snapshot(st)));
			} else {
				res.writeHead(404);
				res.end();
			}
		})
		.listen(PORT, '127.0.0.1', () => console.log(`cortex-bridge: ${HOST || '(no Cortex in boat profile)'} → http://127.0.0.1:${PORT}/state`));
}

if (import.meta.url === `file://${process.argv[1]}`) run();
