// Instrumentenwerte für den Tab „Instrumente“: Rohdaten aus SignalK (inst/own), wahrer Wind berechnet,
// wenn SignalK ihn nicht liefert, mit kurzer Glättung (Winkel als Vektoren gemittelt).
import { own, inst } from '../data/signalk.svelte';
import { nr } from '../data/nodered.svelte';
import { navNow } from '../chart/nav.svelte';
import { destCalc, timeTo } from './nav';
import { tools } from '../radar/tools.svelte';
import { settings } from './settings.svelte';
import { D2R, KN, NM, dec, norm2pi, normPi, fmtLat, fmtLon, fmtDist } from './geo';
import { t, isDe } from './i18n.svelte';

const FRESH = 10000;

const raw = (path: string): number | null => {
	const x = inst[path];
	return x && Date.now() - x.t < FRESH ? x.v : null;
};

/** wahrer Wind (wasserbezogen) aus AWS/AWA und STW (oder SOG) */
export function trueWind(aws: number, awa: number, boat: number) {
	const x = aws * Math.sin(awa);
	const y = aws * Math.cos(awa) - boat;
	return { tws: Math.hypot(x, y), twa: Math.atan2(x, y) };
}

// ── Glättung ─────────────────────────────────────────────────────────────────
const TAU = 2500; // ms
const sm: Record<string, { v: number; s: number; c: number; t: number }> = {};
function smooth(key: string, v: number | null, angle = false): number | null {
	if (v == null) {
		delete sm[key];
		return null;
	}
	const now = Date.now();
	const o = sm[key];
	if (!o || now - o.t > 5000) {
		sm[key] = { v, s: Math.sin(v), c: Math.cos(v), t: now };
		return v;
	}
	const k = 1 - Math.exp(-(now - o.t) / TAU);
	o.t = now;
	if (angle) {
		o.s += (Math.sin(v) - o.s) * k;
		o.c += (Math.cos(v) - o.c) * k;
		o.v = Math.atan2(o.s, o.c);
	} else o.v += (v - o.v) * k;
	return o.v;
}

export interface Wind {
	aws: number | null;
	awa: number | null;
	tws: number | null;
	twa: number | null;
	twd: number | null;
	calc: boolean;
}

/** einmal je Anzeigetakt aufrufen (glättet) */
export function readWind(): Wind {
	const aws = smooth('aws', raw('environment.wind.speedApparent'));
	const awa = smooth('awa', raw('environment.wind.angleApparent'), true);
	let tws = raw('environment.wind.speedTrue');
	let twa = raw('environment.wind.angleTrueWater');
	let twd = raw('environment.wind.directionTrue');
	let calc = false;
	const boat = own.stw ?? own.sog;
	if ((tws == null || twa == null) && aws != null && awa != null && boat != null) {
		const tw = trueWind(aws, awa, boat);
		tws = tw.tws;
		twa = tw.twa;
		calc = true;
	}
	tws = smooth('tws', tws);
	twa = smooth('twa', twa, true);
	if (twd == null && twa != null && own.hdg != null) {
		twd = norm2pi(own.hdg + twa);
		calc = true;
	}
	twd = twd == null ? smooth('twd', null) : norm2pi(smooth('twd', twd, true)!);
	return { aws, awa, tws, twa, twd, calc };
}

// ── Boxen ────────────────────────────────────────────────────────────────────
export interface Box {
	id: string;
	label: string; // Kurzbezeichnung (bleibt in beiden Sprachen gleich, z. B. AWS)
	name: string; // ausgeschrieben, übersetzbar
	value: (w: Wind) => string;
	unit: string | (() => string); // Funktion: wechselnder Zusatz (ETA-Wochentag)
	calc?: (w: Wind) => boolean;
	/** Farbe der Box: 'ok' | 'warn' | 'alarm' (Hintergrund) */
	level?: () => string | false | undefined;
	/** Statusbalken: Wert und Grenzen als Anteil 0–1 der Skala */
	bar?: () => { v: number; warn: number; alarm: number } | null;
	/** Mittenbalken −1 (Backbord, links) … +1 (Steuerbord, rechts), z. B. Ruderlage */
	mid?: () => number | null;
}

const kn = (ms: number | null) => (ms == null ? '—' : dec(ms / KN, 1));
const deg = (r: number | null) => (r == null ? '—' : `${Math.round(norm2pi(r) / D2R)}`.padStart(3, '0'));
/** Winkel −180…180 mit Seite: 38 P / 38 S */
const side = (r: number | null) => (r == null ? '—' : `${Math.round(Math.abs(normPi(r)) / D2R)}° ${normPi(r) < 0 ? t('P') : t('S')}`);

export const BOXES: Box[] = [
	{ id: 'aws', label: 'AWS', name: 'Apparent wind speed', value: (w) => kn(w.aws), unit: 'kn' },
	{ id: 'awa', label: 'AWA', name: 'Apparent wind angle', value: (w) => side(w.awa), unit: '' },
	{ id: 'tws', label: 'TWS', name: 'True wind speed', value: (w) => kn(w.tws), unit: 'kn', calc: (w) => w.calc },
	{ id: 'twa', label: 'TWA', name: 'True wind angle', value: (w) => side(w.twa), unit: '', calc: (w) => w.calc },
	{ id: 'twd', label: 'TWD', name: 'True wind direction', value: (w) => deg(w.twd), unit: '°T', calc: (w) => w.calc },
	{ id: 'sog', label: 'SOG', name: 'Speed over ground', value: () => kn(own.sog), unit: 'kn' },
	{ id: 'stw', label: 'STW', name: 'Speed through water', value: () => kn(own.stw), unit: 'kn' },
	{ id: 'cog', label: 'COG', name: 'Course over ground', value: () => deg(own.cog), unit: '°T' },
	{ id: 'hdg', label: 'HDG', name: 'Heading', value: () => deg(own.hdg), unit: '°T' },
	{
		id: 'vmg',
		label: 'VMG',
		name: 'Velocity made good (wind)',
		value: (w) => {
			const v = raw('performance.velocityMadeGood');
			if (v != null) return kn(Math.abs(v));
			const b = own.stw ?? own.sog;
			return b != null && w.twa != null ? kn(Math.abs(b * Math.cos(w.twa))) : '—';
		},
		unit: 'kn'
	},
	{ id: 'dpt', label: 'DPT', name: 'Depth', value: () => (own.depth != null && Date.now() - own.depthT < FRESH ? dec(own.depth, 1) : '—'), unit: 'm' },
	{ id: 'wtemp', label: 'WTEMP', name: 'Water temperature', value: () => tempC(raw('environment.water.temperature')), unit: '°C' },
	{ id: 'atemp', label: 'AIR', name: 'Air temperature', value: () => tempC(raw('environment.outside.temperature')), unit: '°C' },
	{ id: 'baro', label: 'BARO', name: 'Air pressure', value: () => { const p = raw('environment.outside.pressure'); return p == null ? '—' : dec(p / 100, 1); }, unit: 'hPa' },
	{ id: 'heel', label: 'HEEL', name: 'Heel', value: () => side(raw('navigation.attitude.roll')), unit: '' },
	{ id: 'rudder', label: 'RUDDER', name: 'Rudder angle', value: () => side(raw('steering.rudderAngle')), unit: '',
		mid: () => { const r = raw('steering.rudderAngle'); return r == null ? null : Math.max(-1, Math.min(1, normPi(r) / (35 * D2R))); } }, // volle Skala ±35°
	{ id: 'pos', label: 'POS', name: 'Position', value: () => (own.pos ? `${fmtLat(own.pos.lat)}\n${fmtLon(own.pos.lon)}` : '—'), unit: '' },
	{ id: 'rigp', label: 'RIG P', name: 'Rig load port', value: () => tons('port'), unit: 't', level: () => rigOn() && nr.rig?.pst, bar: () => rigBar('port') },
	{ id: 'rigs', label: 'RIG S', name: 'Rig load starboard', value: () => tons('sb'), unit: 't', level: () => rigOn() && nr.rig?.sst, bar: () => rigBar('sb') },
	{ id: 'rpm', label: 'RPM', name: 'Engine speed', value: () => { const e = eng(); return e ? String(e.rpm ?? (e.on ? '—' : 0)) : '—'; }, unit: 'rpm' },
	{ id: 'ehrs', label: 'ENG H', name: 'Engine hours', value: () => { const h = eng()?.hrs; return h == null ? '—' : dec(h, 1); }, unit: 'h' },
	{
		id: 'etemp', label: 'ENG T', name: 'Engine temperature', unit: '°C',
		value: () => { const e = eng(); return e?.tempLive && e.temp != null ? String(e.temp) : '—'; },
		level: () => eng()?.tempLive && eng()?.tst, // ok / warn / alarm wie Mini Dash
		bar: () => {
			const e = eng();
			if (!e?.tempLive || e.temp == null || e.talarm == null || e.twarn == null) return null;
			const lo = 20, hi = e.talarm + 10; // Skala 20 °C … 10 °C über Alarm
			const f = (x: number) => Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
			return { v: f(e.temp), warn: f(e.twarn), alarm: f(e.talarm) };
		}
	},
	// aktive Navigation (Routen-Tab / Gehe zu)
	{ id: 'btw', label: 'BTW', name: 'Bearing to waypoint', value: () => deg(navNow()?.c.btw ?? null), unit: '°T' },
	{ id: 'dtw', label: 'DTW', name: 'Distance to waypoint', value: () => { const n = navNow(); return n ? fmtDist(n.c.dtw) : '—'; }, unit: '' },
	{
		id: 'xte', label: 'XTE', name: 'Cross-track error', unit: '',
		value: () => { const x = navNow()?.c.xte; return x == null ? '—' : `${fmtDist(Math.abs(x))} ${x > 0 ? 'S' : 'P'}`; },
		level: () => { const x = navNow()?.c.xte; return x != null && Math.abs(x) > settings.navXte && 'warn'; }
	},
	{ id: 'ttw', label: 'TTG', name: 'Time to waypoint (at VMG)', unit: '', value: () => { const n = navNow(); return hm(n ? timeTo(n.c.dtw, n.c.vmg) : null); } },
	// Ziel = Ende der aktiven Route, sonst der Zielmarker aus dem Instrumente-Tab
	{ id: 'dtd', label: 'DTD', name: 'Distance to destination', value: () => { const d = dest(); return d ? fmtDist(d.dist) : '—'; }, unit: '' },
	{ id: 'ttd', label: 'TTD', name: 'Time to destination (at VMG)', value: () => { const d = dest(); return hm(d ? timeTo(d.dist, d.vmg) : null); }, unit: '' },
	// Uhrzeit groß, ab morgen der Wochentag klein dahinter (sonst zu breit für die Box)
	{
		id: 'eta', label: 'ETA', name: 'Arrival at destination (at VMG)',
		value: () => { const at = etaAt(); return at ? at.toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' }) : '—'; },
		unit: () => { const at = etaAt(); return at && at.toDateString() !== new Date().toDateString() ? at.toLocaleDateString(loc(), { weekday: 'short' }) : ''; }
	},
	{ id: 'trip', label: 'TRIP', name: 'Trip log', value: () => nmVal(raw('navigation.trip.log')), unit: 'nm' },
	{ id: 'log', label: 'LOG', name: 'Total log', value: () => nmVal(raw('navigation.log'), 0), unit: 'nm' }
];

const dest = () => destCalc(own.pos, own.cog, own.sog, navNow()?.c ?? null, tools.markers.find((m) => m.id === settings.destId)?.pos ?? null);
const loc = () => (isDe() ? 'de-DE' : 'en-GB');
const etaAt = () => { const d = dest(), s = d ? timeTo(d.dist, d.vmg) : null; return s == null ? null : new Date(Date.now() + s * 1000); };
/** Sekunden → h:mm */
const hm = (s: number | null) => { if (s == null) return '—'; const m = Math.round(s / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };

/** Rigg-Last kommt über Node-RED (Cyclops → SignalK → Grenzwerte), nur frisch anzeigen */
const rigOn = () => nr.ok && Date.now() - nr.t < FRESH;
function tons(side: 'port' | 'sb') {
	const v = rigOn() ? nr.rig?.[side] : null;
	return v == null ? '—' : dec(v, 2);
}
/** Motor über Node-RED (Grenzen wie Mini Dash), nur frisch */
const eng = () => (rigOn() ? nr.engine : null);
/** Rigg: 0 … Skala des Mini Dash (sonst 1,35 × Alarm) */
function rigBar(side: 'port' | 'sb') {
	const r = rigOn() ? nr.rig : null, v = r?.[side];
	if (!r || v == null) return null;
	const max = r.scale ?? r.alarm * 1.35, f = (x: number) => Math.min(1, Math.max(0, x / max));
	return { v: f(v), warn: f(r.warn), alarm: f(r.alarm) };
}
function tempC(k: number | null) {
	return k == null ? '—' : dec(k - 273.15, 1);
}
function nmVal(m: number | null, d = 1) {
	return m == null ? '—' : dec(m / NM, d);
}

export const DEFAULT_BOXES = ['aws', 'awa', 'tws', 'twd', 'sog', 'stw', 'dpt', 'cog', 'rigp', 'rigs'];
