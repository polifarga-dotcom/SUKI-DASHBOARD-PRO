// AIS-Kollisionsalarm kommt aus Node-RED (ein Alarm für Radar-App, Mini Dash, Cabin Watch und Piezo).
// Die App zeigt ihn an, quittiert dort und schreibt die gewählte Voreinstellung als Grenzwerte nach Node-RED.
import { settings, type AlarmPreset } from '../lib/settings.svelte';
import type { AisFeed } from './coastwatch.svelte';
import { NM, type LatLon } from '../lib/geo';
import { tools } from '../radar/tools.svelte';

const BASE = '/esp-dash/api';

export interface NrAisAlarm {
	key: string; // 'ais_' + MMSI
	mmsi: string;
	name: string;
	cpa: number; // m
	tcpa: number; // s
	acked: boolean;
}

export const nr = $state({
	ok: false,
	t: 0,
	mode: '' as string, // anchor = aus, cruising, offshore
	/** gewählte Alarmquelle; src = tatsächlich aktive (Cortex stumm → suki) */
	source: 'suki' as 'suki' | 'cortex',
	src: 'suki' as 'suki' | 'cortex',
	cortexProfile: '' as string,
	/** Bordzeitzone aus der GPS-Position (Node-RED) */
	tz: '' as string,
	/** Rigg-Last aus den Cyclops-Sensoren in t, Status ok/warn/alarm wie der Rigg-Alarm am Mini Dash */
	rig: null as null | { port: number | null; sb: number | null; pst: string; sst: string; warn: number; alarm: number; scale?: number },
	/** aktive Rigg-Alarme aus Node-RED (Schlüssel rig_port / rig_sb) */
	rigAlarms: [] as NrRigAlarm[],
	/** Motor aus Node-RED: Drehzahl nur frisch (≤ 30 s), Temperatur mit Live-Kennung und Status ok/warn/alarm */
	engine: null as null | {
		on: boolean; rpm: number | null; temp: number | null; tempLive: boolean; hrs: number | null; tst: string; twarn?: number; talarm?: number;
		max?: number; red?: number; g0?: number; g1?: number; svcInt?: number; svcLeft?: number | null; lph?: number | null; est?: boolean;
		fuelPct?: number | null; fuelL?: number | null; day?: boolean; dayPct?: number | null; dayL?: number | null; daySt?: string; totalL?: number | null;
		rangeH?: number | null; rangeNm?: number | null; rangePlan?: boolean; planLph?: number; planSog?: number; sog?: number | null;
	},
	/** Rigg-Alarm-Einstellung in Node-RED (gilt für Mini Dash, Cabin Watch, Piezo und diese App) */
	rigCfg: null as null | { on: boolean; warn: number; alarm: number },
	aisAlarms: [] as NrAisAlarm[],
	/** GPS-Überwachung (Node-RED): Status, Alter der Position, HDOP, Satelliten, Sprungweite */
	gps: null as null | { st: 'ok' | 'warn' | 'alarm'; age: number | null; hdop: number | null; sats: number | null; jumpM: number | null; spoof?: { k: 'src' | 'time' | 'cog' | 'spd'; v: number | number[] }[]; srcN?: number; srcM?: number | null; used?: string | null; srcs?: GpsSrc[] },
	/** aktive GPS-Alarme (gps_lost / gps_jump) */
	gpsAlarms: [] as string[],
	/** GPS-Überwachung in Node-RED: Alarm ein, Position verloren nach s, Sprung ab m; Warnung ab HDOP / unter Satelliten */
	gpsCfg: null as null | GpsCfg,
	/** Zustand SignalK-Pi (Node-RED, bordweit): Warnung ein und Grenzen, gilt auch für Mini Dash und Cabin Watch */
	piCfg: null as null | PiCfg,
	/** eigener AIS-Sender (Cortex TransponderStatus über Node-RED): Probleme (englische Schlüssel) und Rohzustand */
	aistx: null as null | AisTx,
	/** Warnung AIS-Sender in Node-RED (bordweit) */
	aisTxCfg: null as null | AisTxCfg,
	/** AIS fehlt auf dem NMEA-2000-Bus (MFD ohne AIS), bordweit in Node-RED bewertet */
	aisbus: null as null | AisBus,
	/** bordweiter Ankeralarm (Supabase mfd-anchor, über Node-RED): gleicher Zustand wie Pro App, B&G-App und Mini Dash */
	anchor: null as null | { act: boolean; dist: number | null; rad: number | null; lat: number | null; lon: number | null; chain: number; brg: number; hdg: number | null; prev: boolean; alarming: boolean; muted: boolean; gps: boolean },
	/** in Node-RED quittierte Alarm-Schlüssel */
	acked: [] as string[],
	/** Energie vom Cerbo (Node-RED, wie Mini Dash Screen 2) und Tanks aus SignalK */
	energy: null as null | Energy,
	tanks: [] as Tank[],
	/** Hauptbatterie mit Alarmschwelle (Mini Dash) */
	batt: null as null | { st: string; soc: number | null; thr: number }
});

export interface Energy {
	ok: boolean;
	shore: { on: boolean; w: number | null; v: number | null };
	inv: { st: string; w: number | null };
	ac: { w: number | null; hist?: (number | null)[] };
	dc: { w: number | null; hist?: (number | null)[] };
	pv: { w: number | null; a: number | null; today: number | null; yest: number | null; mppts: { n: string; w: number | null; kwh: number | null }[]; hist?: (number | null)[] };
	bat: { soc: number | null; v: number | null; a: number | null; w: number | null; st: string; ttg: string; ttf?: string; n: string; hist?: (number | null)[] };
	bats: { n: string; soc: number | null; v: number | null; a: number | null }[];
}
export interface Tank {
	name: string;
	kind: 'water' | 'fuel' | 'black';
	pct: number | null;
	l: number | null;
	cap: number | null;
	st: 'ok' | 'warn' | 'high' | 'na';
}

/** Ankeralarm fernbedienen (drop_now / up / radius / mute) wie das Mini Dash; liefert Fehlertext oder '' */
export async function anchorAction(body: { action: 'drop_now' | 'set' | 'restore' | 'move' | 'radius' | 'up' | 'mute' | 'dry'; radius_m?: number; chain_length_m?: number; bearing_deg?: number }) {
	try {
		const r = await fetch(`${BASE}/anchor`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(12000) });
		const d = await r.json().catch(() => ({}));
		poll();
		return r.ok ? '' : String(d.error ?? r.status);
	} catch (e) {
		return String((e as Error).message ?? e);
	}
}

export interface NrMob {
	id: number;
	lat: number;
	lon: number;
	t: number;
}
/** bordweite MOB-Positionen bzw. Wegpunkte „hier“ aus Node-RED als Marker übernehmen (eigene Marker bleiben unberührt) */
export function syncShared(kind: 'mob' | 'mark', list: NrMob[]) {
	const ids = new Set(list.map((m) => m.id));
	const keep = tools.markers.filter((m) => !m.shared || m.kind !== kind || ids.has(m.id));
	const add = list.filter((m) => !keep.some((x) => x.id === m.id)).map((m) => ({ id: m.id, pos: { lat: m.lat, lon: m.lon }, kind, label: kind === 'mob' ? 'MOB' : 'WP ' + (list.indexOf(m) + 1), t: m.t, shared: true }));
	if (add.length || keep.length !== tools.markers.length) tools.markers = [...keep, ...add];
}
/** MOB bordweit auslösen; false = Node-RED nicht erreichbar (dann nur lokal) */
export async function mobSet(pos: LatLon) {
	try {
		const r = await fetch(`${BASE}/mob`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set', lat: pos.lat, lon: pos.lon, by: 'Radar app' }), signal: AbortSignal.timeout(3000) });
		if (!r.ok) return false;
		syncShared('mob', (await r.json()).mob ?? []);
		return true;
	} catch {
		return false;
	}
}

/** Grenzwerte, die Node-RED für eine Voreinstellung bekommt */
export function nrConfigFor(p: AlarmPreset, cpaM: number, tcpaS: number) {
	if (p === 'off') return { aisMode: 'anchor' };
	const tcpa = Math.round(Math.min(120, Math.max(1, tcpaS / 60)));
	const cpa = Math.round((cpaM / NM) * 100) / 100;
	if (p === 'offshore') return { aisMode: 'offshore', aisOffshoreNm: Math.min(10, Math.max(0.2, cpa)), aisTcpaMin: tcpa };
	return { aisMode: 'cruising', aisCruiseNm: Math.min(5, Math.max(0.05, cpa)), aisTcpaMin: tcpa };
}

let pushTimer: ReturnType<typeof setTimeout> | undefined;
/** Voreinstellung nach Node-RED schreiben (entprellt, Schieberegler) */
export function pushAisConfig() {
	clearTimeout(pushTimer);
	pushTimer = setTimeout(() => {
		fetch(`${BASE}/config`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(nrConfigFor(settings.alarmPreset, settings.cpaLimit, settings.tcpaLimit))
		}).catch(() => {});
	}, 400);
}

/** AIS-Alarmquelle für alle Anzeigen: eigene Rechnung (SUKI) oder Vesper Cortex */
export function setAisSource(src: 'suki' | 'cortex') {
	nr.source = src;
	return fetch(`${BASE}/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aisSource: src }) })
		.then(poll)
		.catch(() => {});
}

/** Service-Zähler zurücksetzen wie am Mini Dash: Service erledigt bei Motorstunde h */
export function setServiceAt(h: number) {
	return fetch(`${BASE}/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ svcAt: h }) })
		.then((r) => (r.ok ? poll().then(() => true) : false))
		.catch(() => false);
}

/** quittiert in Node-RED alle gerade aktiven Alarme (wie die Taste am Mini Dash) */
export function nrAck() {
	return fetch(`${BASE}/ack`, { method: 'POST' }).catch(() => {});
}

export interface NrRigAlarm {
	key: string;
	side: 'port' | 'sb';
	tons: number | null;
	acked: boolean;
}
export function parseRig(s: any): NrRigAlarm[] {
	const acked = new Set<string>(s?.ackedKeys ?? []);
	return ((s?.alarmKeys ?? []) as string[])
		.filter((k) => k === 'rig_port' || k === 'rig_sb')
		.map((key) => {
			const side = key === 'rig_port' ? 'port' : 'sb';
			return { key, side, tons: s?.sail?.rig?.[side] ?? null, acked: acked.has(key) };
		});
}

let rigTimer: ReturnType<typeof setTimeout> | undefined;
/** Rigg-Alarm in Node-RED ändern (entprellt, Schieberegler) */
export function setRigConfig(c: Partial<{ on: boolean; warn: number; alarm: number }>) {
	if (!nr.rigCfg) return;
	Object.assign(nr.rigCfg, c);
	clearTimeout(rigTimer);
	const { on, warn, alarm } = nr.rigCfg;
	rigTimer = setTimeout(() => {
		rigTimer = undefined;
		fetch(`${BASE}/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rigAlarmOn: on, rigWarnT: warn, rigAlarmT: alarm }) }).catch(() => {});
	}, 400);
}
export interface GpsCfg { on: boolean; lostSec: number; jumpM: number; hdop: number; minSats: number; spoof: boolean; srcM: number; cogDeg: number; spdKn: number; timeS: number }
let gpsTimer: ReturnType<typeof setTimeout> | undefined;
/** GPS-Überwachung in Node-RED ändern (entprellt, gilt für alle Geräte) */
export function setGpsConfig(c: Partial<GpsCfg>) {
	if (!nr.gpsCfg) return;
	Object.assign(nr.gpsCfg, c);
	clearTimeout(gpsTimer);
	const g = nr.gpsCfg;
	gpsTimer = setTimeout(() => {
		fetch(`${BASE}/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gpsAlarmOn: g.on, gpsLostSec: g.lostSec, gpsJumpM: g.jumpM, gpsHdopMax: g.hdop, gpsMinSats: g.minSats, gpsSpoofOn: g.spoof, gpsSrcDiffM: g.srcM, gpsCogDiffDeg: g.cogDeg, gpsSpdDiffKn: g.spdKn, gpsTimeDiffS: g.timeS }) }).catch(() => {});
	}, 400);
}
/** eine GPS-Quelle aus Node-RED: Alter s, Empfangsgüte, Abstand zur genutzten Position, SignalK-Priorität (0 = keine) */
export interface GpsSrc { id: string; age: number | null; sats: number | null; hdop: number | null; q: string | null; dM: number | null; prio: number; to: number | null; used: boolean }
export interface Xpdr { mmsiOk: boolean; silentOff: boolean; startup: boolean; gpsFix: boolean; reportSent: boolean; integrity: boolean; vswrOk: boolean; vswr: number | null; txAge: number | null; trend?: { learn: number; base: number | null; now: number | null; pct: number | null }; ch: { f: number; rssi: number; rx: number; tx: number }[] }
export interface AisTx { on: boolean; iss: string[]; data: Xpdr | null }
export interface AisTxCfg { on: boolean; silent: boolean; vswr: boolean; staleMin: number; trend: boolean; trendPct: number; busOn: boolean; busMin: number }
export interface AisBus { on: boolean; min: number; feed: AisFeed | null; cxTargets: number; badSince: number | null; warn: boolean }
let txTimer: ReturnType<typeof setTimeout> | undefined;
/** Warnung AIS-Sender in Node-RED ändern (entprellt) */
export function setAisTxConfig(c: Partial<AisTxCfg>) {
	if (!nr.aisTxCfg) return;
	Object.assign(nr.aisTxCfg, c);
	clearTimeout(txTimer);
	const x = nr.aisTxCfg;
	txTimer = setTimeout(() => {
		fetch(`${BASE}/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aisTxWarnOn: x.on, aisTxSilentWarn: x.silent, aisTxVswrWarn: x.vswr, aisTxStaleMin: x.staleMin, aisTxTrendOn: x.trend, aisTxTrendPct: x.trendPct, aisBusWarnOn: x.busOn, aisBusMin: x.busMin }) }).catch(() => {});
	}, 400);
}
export interface PiCfg { on: boolean; tempC: number; memPct: number; diskPct: number; loadPerCpu: number }
let piTimer: ReturnType<typeof setTimeout> | undefined;
/** Grenzen für die SignalK-Pi-Warnung in Node-RED ändern (entprellt) */
export function setPiConfig(c: Partial<PiCfg>) {
	if (!nr.piCfg) return;
	Object.assign(nr.piCfg, c);
	clearTimeout(piTimer);
	const p = nr.piCfg;
	piTimer = setTimeout(() => {
		fetch(`${BASE}/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ piWarnOn: p.on, piTempC: p.tempC, piMemPct: p.memPct, piDiskPct: p.diskPct, piLoadPerCpu: p.loadPerCpu }) }).catch(() => {});
	}, 400);
}
async function loadRigConfig() {
	try {
		const c = (await (await fetch(`${BASE}/config`, { cache: 'no-store' })).json())?.config;
		if (c && Number.isFinite(c.rigAlarmT)) nr.rigCfg = { on: c.rigAlarmOn !== false, warn: c.rigWarnT, alarm: c.rigAlarmT };
		if (c) nr.piCfg = { on: c.piWarnOn !== false, tempC: c.piTempC ?? 75, memPct: c.piMemPct ?? 90, diskPct: c.piDiskPct ?? 90, loadPerCpu: c.piLoadPerCpu ?? 1.5 };
		if (c) nr.aisTxCfg = { on: c.aisTxWarnOn !== false, silent: c.aisTxSilentWarn !== false, vswr: c.aisTxVswrWarn !== false, staleMin: c.aisTxStaleMin ?? 10, trend: c.aisTxTrendOn !== false, trendPct: c.aisTxTrendPct ?? 50, busOn: c.aisBusWarnOn !== false, busMin: c.aisBusMin ?? 3 };
		if (c) nr.gpsCfg = { on: c.gpsAlarmOn !== false, lostSec: c.gpsLostSec ?? 60, jumpM: c.gpsJumpM ?? 300, hdop: c.gpsHdopMax ?? 5, minSats: c.gpsMinSats ?? 4, spoof: c.gpsSpoofOn !== false, srcM: c.gpsSrcDiffM ?? 200, cogDeg: c.gpsCogDiffDeg ?? 70, spdKn: c.gpsSpdDiffKn ?? 3, timeS: c.gpsTimeDiffS ?? 30 };
	} catch {
		/* Node-RED nicht erreichbar: Einstellung bleibt ausgeblendet */
	}
}

export function parseState(s: any): NrAisAlarm[] {
	const keys: string[] = s?.alarmKeys ?? [];
	const acked = new Set<string>(s?.ackedKeys ?? []);
	const tg = new Map<string, any>((s?.ais?.targets ?? []).map((t: any) => [t.m, t]));
	return keys
		.filter((k) => k.startsWith('ais_'))
		.map((key) => {
			const mmsi = key.slice(4);
			const t = tg.get(mmsi);
			return { key, mmsi, name: t?.nm || mmsi, cpa: (t?.cpa ?? 0) * NM, tcpa: (t?.tcpa ?? 0) * 60, acked: acked.has(key) };
		});
}

async function poll() {
	try {
		const r = await fetch(`${BASE}/state`, { cache: 'no-store' });
		if (!r.ok) throw new Error(String(r.status));
		const s = await r.json();
		nr.aisAlarms = parseState(s);
		nr.mode = s?.ais?.mode ?? '';
		nr.tz = typeof s?.tz === 'string' ? s.tz : '';
		nr.rig = s?.sail?.rig ?? null;
		nr.engine = s?.engine ?? null;
		// am Mini Dash geänderte Grenzen übernehmen (nicht während eigener Eingabe)
		if (nr.rig && nr.rigCfg && !rigTimer) Object.assign(nr.rigCfg, { warn: nr.rig.warn, alarm: nr.rig.alarm });
		nr.rigAlarms = parseRig(s);
		nr.gps = s?.gps ?? null;
		nr.aistx = s?.aistx ?? null;
		nr.aisbus = s?.aisbus ?? null;
		nr.gpsAlarms = ((s?.alarmKeys ?? []) as string[]).filter((k) => k === 'gps_lost' || k === 'gps_jump' || k === 'gps_spoof');
		nr.acked = s?.ackedKeys ?? [];
		nr.energy = s?.energy ?? null;
		nr.tanks = Array.isArray(s?.tanks) ? s.tanks : [];
		nr.batt = s?.batt ?? null;
		// alarming = lokale Driftprüfung des Pi oder Alarm aus Supabase (evaluate.js)
		const a = s?.anchor, m = a?.map;
		nr.anchor = m ? { act: !!a.act, dist: a.dist ?? null, rad: a.rad ?? null, lat: m.lat ?? null, lon: m.lon ?? null, chain: m.chain ?? 0, brg: m.brg ?? 0, hdg: m.hdg ?? null, prev: m.lat != null, alarming: a.st === 'alarm', muted: !!m.muted, gps: m.blat != null } : null;
		if (Array.isArray(s?.mob)) syncShared('mob', s.mob);
		if (Array.isArray(s?.marks)) syncShared('mark', s.marks);
		nr.source = s?.ais?.cortex ? 'cortex' : 'suki';
		nr.src = s?.ais?.src === 'cortex' ? 'cortex' : 'suki';
		nr.cortexProfile = s?.ais?.cortex?.profile ?? '';
		nr.ok = true;
		nr.t = Date.now();
		// AIS-Alarm am Mini Dash umgeschaltet → Anzeige hier angleichen
		if (nr.mode === 'anchor' && settings.alarmPreset !== 'off') settings.alarmPreset = 'off';
		else if (nr.mode && nr.mode !== 'anchor' && settings.alarmPreset === 'off') settings.alarmPreset = 'custom';
	} catch {
		nr.ok = false;
	}
}

export function startNodeRed() {
	poll();
	loadRigConfig();
	const t = setInterval(poll, 2000);
	return () => clearInterval(t);
}
