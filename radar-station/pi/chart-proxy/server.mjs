// SUKI chart-proxy: Kachel-Proxy für Karten/Satellitenbilder mit Cache, Revier-Download, zentralen API-Keys,
// Kielspur-Aufzeichnung (SignalK) und Allen-Coral-Atlas-Dateien. Läuft auf dem Pi hinter nginx (/tiles/ → :8091).
// Node 22, keine externen Pakete.
import http from 'node:http';
import { promises as fs, createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { PROVIDERS, byId } from './providers.mjs';
import { tileBBox3857, countTiles, iterTiles, overlapsBounds } from './tilemath.mjs';
import { trackStore, trackStats, mergeStats, dayKey } from './track.mjs';
import { WX_MODELS, wxModel, wxStore } from './wx.mjs';
import { anchStore, cleanOwn, coastQuery, coastConvert, ENDPOINTS } from './anchorages.mjs';
import { cleanWatch, watchNow, watchList } from './watch.mjs';
import { cleanRoute, MAX_ROUTES, toGpx } from './routes.mjs';
import { checkRoute } from './routecheck.mjs';
import { planRoute } from './router.mjs';
import { cleanPlotter, listDirs, sendGpx, gpxName } from './plotter.mjs';
import { pwStore } from './pwstore.mjs';
import { logStore, snapshot, events, voyage, hourDue, syncAll, syncDelay, tripOut, mergeTrips, tripEntries, toRow, cleanEdit, patchEntry, markDirty, markDeleted, ENTRY_EDIT, TRIP_EDIT } from './logbook.mjs';
import { tick as anchTick, editVisit, emptyLog, editProfile, ackNotice, osmName, mapName, AUTO_NAME } from './anchorlog.mjs';
import { starlinkStep, starlinkAck, cleanStarlink } from './land.mjs';
import { VITALS_CMD, parseVitals } from './vitals.mjs';
import { cleanPrefs, DEV_ID, MAX_DEVICES } from './devprefs.mjs';
import { KINDS as INV_KINDS, loadInv, cleanEntry as invClean, upsert as invUpsert, remove as invRemove, reorder as invReorder } from './inventory.mjs';
import { shellyStore } from './shelly.mjs';
import { usageStep, usageReset, usageView, usageDeleteYear, backfillYears, dropBlack, emptyUsage } from './usage.mjs';
import { networkInterfaces } from 'node:os';
import { fetchHistory, accumulate, liveStatus } from './starlink.mjs';
import { coastCells, gebco, depthTile, coastTile, coastRgba } from './coastdata.mjs';
import { sonarStore, sonarTile } from './sonar.mjs';
import { evaluate as coastEval, nearestCoast, cleanCfg as coastCfgClean } from './coastwatch.mjs';
import { spawn } from 'node:child_process';
import { tideUrl, tideConvert } from './tides.mjs';
import { wwmiwsUrl, parseBulletins, forPosition, metareaFor, AREAS } from './seawarn.mjs';
import { seaMapSvg } from './seamap.mjs';
import { chartStore, safeRel, CHART_EXT, CONVERT_EXT } from './charts.mjs';
import { cleanBoat, validPolar } from './boat.mjs';
import { sample as anomSample, step as anomStep, list as anomList, learning as anomLearning, describe as anomDescribe, cleanFlow } from './anomaly.mjs';
import { cm93Store } from './cm93.mjs';
import { backupRoots, createBackup, readBackup, stageRestore, applyStaged } from './backup.mjs';
import { enforceLimit } from './cachelimit.mjs';
import { advanceNav } from './navadvance.mjs';

const PORT = Number(process.env.PORT ?? 8091);
const DATA = process.env.CHART_DATA ?? '/home/admin/chart-proxy-data';
const CACHE = process.env.CHART_CACHE ?? '/home/admin/chart-cache';
// Kachel-Speicher (alle angesehenen Kacheln der „cache“-Anbieter): Obergrenze, älteste Zugriffe fliegen zuerst raus
const CACHE_MAX = (Number(process.env.CHART_CACHE_MAX_GB) || 10) * 1e9;
const SIGNALK = process.env.SIGNALK_WS ?? 'ws://127.0.0.1:3000/signalk/v1/stream?subscribe=none';
const NODERED = process.env.NODERED ?? 'http://127.0.0.1:1880/esp-dash/api';
const SK_SELF = SIGNALK.replace(/^ws/, 'http').replace(/\/stream.*$/, '/api/vessels/self');
const UA = 'Radar-Station/0.3 (private yacht, chart-proxy)';

// Komplett-Sicherung: zwischengelagerte Wiederherstellung übernehmen, bevor irgendetwas die Dateien liest
const BACKUP_ROOTS = backupRoots(DATA, process.env.ESP_DASH ?? '/home/admin/esp-dash');
const RESTORE_DIR = path.join(DATA, '.restore');
{
	const touched = await applyStaged(RESTORE_DIR, BACKUP_ROOTS).catch((e) => (console.error('restore', e), []));
	if (touched.length) console.log('restore applied:', touched.join(', '));
	if (touched.includes('esp-dash')) execFile('sudo', ['-n', '/usr/bin/systemctl', 'restart', 'nodered'], () => {}); // Node-RED liest seine Dateien nur beim Start
}
await fs.mkdir(path.join(DATA, 'coral'), { recursive: true });
await fs.mkdir(CACHE, { recursive: true });
// früh deklariert: Timer weiter unten (Logbuch) laufen schon, während der Start noch Karten einliest
let coastSeg = null, depth = null;
let waterFlow = null; // offener Hahn (Anomalie-Erkennung) → über /coastwatch an Node-RED (bordweiter Alarm)

// ── Persistente Einstellungen ────────────────────────────────────────────────
async function readJson(file, def) {
	try {
		return JSON.parse(await fs.readFile(path.join(DATA, file), 'utf8'));
	} catch {
		return def;
	}
}
async function writeJson(file, obj, mode = 0o644) {
	const p = path.join(DATA, file);
	// eigener Temp-Name je Schreibvorgang: zwei gleichzeitige Schreiber dürfen sich die Datei nicht zerstückeln
	const tmp = `${p}.${crypto.randomUUID().slice(0, 8)}.tmp`;
	await fs.writeFile(tmp, JSON.stringify(obj), { mode });
	await fs.rename(tmp, p);
}
/** Lesen → ändern → schreiben einer JSON-Datei nacheinander (App-PUT und PredictWind-Import teilen sich routes.json) */
const locks = new Map();
function locked(file, fn) {
	const run = (locks.get(file) ?? Promise.resolve()).then(fn, fn);
	const tail = run.catch(() => {});
	locks.set(file, tail);
	tail.then(() => locks.get(file) === tail && locks.delete(file));
	return run;
}

// ── Herunterfahren der Pis ───────────────────────────────────────────────────
// Bootsprofil: Name, Kennungen, Maße, Geräte-Adressen (boat.json); OpenCPN-Pi leer = keine Abschaltfunktion
let boat = cleanBoat(await readJson('boat.json', {}));
// Shelly-Geräte im eigenen /24 (privates IPv4 des Pi, nicht Tailscale 100.x)
const lanIp = Object.values(networkInterfaces()).flat().find((a) => a?.family === 'IPv4' && !a.internal && /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(a.address))?.address;
const shelly = lanIp ? shellyStore(lanIp.replace(/\d+$/, ''), { load: () => readJson('shelly.json', []), save: (d) => writeJson('shelly.json', d) }) : null;
const OPENCPN_KEY = path.join(process.env.HOME ?? '/home/admin', '.ssh/power_opencpn'); // ein Schlüssel für alle Rechner
function reachable(host, port, ms = 1500) {
	return new Promise((resolve) => {
		const s = net.connect({ host, port, timeout: ms }, () => (s.destroy(), resolve(true)));
		s.on('error', () => resolve(false));
		s.on('timeout', () => (s.destroy(), resolve(false)));
	});
}
// Neustart per eigenem Schlüssel, dort auf command="sudo systemctl reboot",restrict beschränkt
const REBOOT_KEY = path.join(process.env.HOME ?? '/home/admin', '.ssh/reboot_pi');
/** anderen Rechner herunterfahren/neu starten: Schlüssel ist dort auf genau einen Befehl beschränkt → kein Befehl nötig */
function powerOffPi(pi, key = OPENCPN_KEY) {
	return new Promise((resolve) =>
		execFile('ssh', ['-i', key, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '-o', 'StrictHostKeyChecking=accept-new', `${pi.user}@${pi.host}`], { timeout: 15000 }, (err, _o, e) => {
			// Abbruch der Verbindung durch den herunterfahrenden Pi zählt als Erfolg
			if (!err || /closed by remote|Connection reset|closed\.$/m.test(String(e))) return resolve({ ok: true });
			resolve({ ok: false, err: String(e || err.message).trim().split('\n').pop().slice(0, 200) });
		})
	);
}

// Vitalwerte: dieser Pi jede Minute lokal (App-Warnung), die anderen alle 5 min per eigenem Schlüssel (dort nur VITALS_CMD erlaubt)
const VITALS_KEY = path.join(process.env.HOME ?? '/home/admin', '.ssh/vitals_pi');
const vitals = { self: null, pis: {} }; // pis: host → { t, v } bzw. { t, err }
const runVitals = (cmd, args) =>
	new Promise((resolve) => execFile(cmd, args, { timeout: 15000 }, (err, out, e) => resolve(err && !String(out).trim() ? { err: String(e || err.message).trim().split('\n').pop().slice(0, 200) } : { v: parseVitals(out) })));
async function vitalsSelf() {
	vitals.self = { t: Date.now(), ...(await runVitals('sh', ['-c', VITALS_CMD])) };
}
async function vitalsTick() {
	const t = Date.now();
	const hasKey = await fs.access(VITALS_KEY).then(() => true, () => false);
	await Promise.all(boat.pis.map(async (p) => {
		if (!hasKey) return (vitals.pis[p.host] = { t, err: 'no key' });
		if (!(await reachable(p.host, 22))) return (vitals.pis[p.host] = { t, err: 'offline' });
		vitals.pis[p.host] = { t, ...(await runVitals('ssh', ['-i', VITALS_KEY, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '-o', 'StrictHostKeyChecking=accept-new', `${p.user}@${p.host}`])) };
	}));
}
vitalsSelf().catch((e) => console.error('vitals:', e.message));
setInterval(() => vitalsSelf().catch((e) => console.error('vitals:', e.message)), 60e3);
vitalsTick().catch((e) => console.error('vitals:', e.message));
setInterval(() => vitalsTick().catch((e) => console.error('vitals:', e.message)), 5 * 60e3);

let keys = await readJson('keys.json', {});
let config = await readJson('config.json', {});
// Gemeinsamer Alarmzustand aller Browser/Geräte (Stumm + Wachalarm). Zeiten in der Datei = Pi-Uhr
// (Node-RED liest sie für Kabinen-/7"-Display), über HTTP relativ, damit falsch gehende Geräteuhren egal sind.
let shared = { sound: true, untilAt: 0, watchOn: false, watchMin: 15, lastAt: Date.now(), ...(await readJson('alarmstate.json', {})) };
const sharedOut = (now = Date.now()) => ({
	sound: shared.sound, untilIn: Math.max(0, shared.untilAt - now), watchOn: shared.watchOn, watchMin: shared.watchMin, lastAgo: now - shared.lastAt
});
const status = {}; // id → { ok, err, t }

function opts(p) {
	const o = {};
	for (const [k, d] of Object.entries(p.options ?? {})) o[k] = config[p.id]?.[k] ?? d.default;
	return o;
}

/** Varianten-Schlüssel (Optionen + dynamische Werte) → eigener Cache-Ordner, damit z. B. Jahrgänge nicht mischen */
function variant(p) {
	const o = { ...opts(p) };
	for (const [k, f] of Object.entries(p.dynamic ?? {})) o[k] = f();
	if (p.id === 'copernicus') o.to = new Date().toISOString().slice(0, 10);
	const s = JSON.stringify(o);
	return s === '{}' ? 'v' : crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);
}

// ── Upstream-URL bauen ────────────────────────────────────────────────────────
const googleSession = { token: '', exp: 0, key: '', fail: '', failAt: 0 };

async function googleToken(key) {
	if (googleSession.token && googleSession.key === key && Date.now() < googleSession.exp - 3600e3) return googleSession.token;
	// abgelehnt (z. B. EWR-Konto ohne Satellitenkacheln): 10 min nicht erneut fragen, Googles Begründung weitergeben
	if (googleSession.fail && googleSession.key === key && Date.now() - googleSession.failAt < 600e3) throw Object.assign(new Error(googleSession.fail), { code: 502 });
	const r = await fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ mapType: 'satellite', language: 'en-US', region: 'US' })
	});
	if (!r.ok) {
		const msg = (await r.json().catch(() => ({})))?.error?.message ?? '';
		// fester Text (in der App übersetzt) für die EWR-Sperre, sonst Googles eigene Meldung
		const fail = /not available for your account and region/.test(msg) ? 'Google no longer delivers satellite tiles to Google Cloud accounts in the EU/EEA (a Google restriction, not a fault of the app or the key). Use Esri, Mapbox or MapTiler instead.' : `Google session ${r.status} ${msg}`.trim().slice(0, 200);
		Object.assign(googleSession, { fail, failAt: Date.now(), key });
		throw Object.assign(new Error(googleSession.fail), { code: 502 });
	}
	const j = await r.json();
	Object.assign(googleSession, { token: j.session, exp: Number(j.expiry) * 1000 || Date.now() + 86400e3, key });
	return j.session;
}

/** Schlüssel des Anbieters; keyFrom = teilt den Schlüssel eines anderen (z. B. alle Esri-Karten) */
const keyOf = (p) => keys[p.keyFrom ?? p.id] ?? '';

async function upstreamUrl(p, z, x, y) {
	const key = keyOf(p);
	if (p.needsKey && !key) throw Object.assign(new Error('no key'), { code: 412 });
	const o = opts(p);
	for (const [k, f] of Object.entries(p.dynamic ?? {})) o[k] = f();
	const fill = (s) =>
		s.replace(/\{(\w+)\}/g, (m, k) =>
			k === 'z' ? z : k === 'z2' ? z - 2 : k === 'x' ? x : k === 'y' ? y : k === 'key' ? encodeURIComponent(key) : o[k] !== undefined ? encodeURIComponent(o[k]) : m
		);
	if (p.type === 'xyz') return fill(p.url);
	if (p.type === 'google') return fill(p.url).replace('{session}', encodeURIComponent(await googleToken(key)));
	if (p.type === 'wms') {
		const [a, b, c, d] = tileBBox3857(z, x, y);
		if (p.id === 'copernicus') {
			o.to = new Date().toISOString().slice(0, 10);
			o.from = new Date(Date.now() - Number(o.days) * 86400e3).toISOString().slice(0, 10);
		}
		const q = new URLSearchParams({
			SERVICE: 'WMS',
			VERSION: '1.1.1',
			REQUEST: 'GetMap',
			LAYERS: fill(p.layers).replace(/%2F/g, '/'),
			STYLES: '',
			SRS: 'EPSG:3857',
			BBOX: [a, b, c, d].map((v) => v.toFixed(2)).join(','),
			WIDTH: '256',
			HEIGHT: '256',
			FORMAT: p.format ?? 'image/png',
			TRANSPARENT: p.transparent ? 'TRUE' : 'FALSE'
		});
		let extra = p.extraParams ? '&' + p.extraParams.replace(/\{(\w+)\}/g, (m, k) => (o[k] !== undefined ? encodeURIComponent(o[k]) : m)) : '';
		return `${fill(p.url)}?${q}${extra}`;
	}
	throw new Error('unsupported type');
}

// ── Kachel holen (Cache → Upstream → stale) ──────────────────────────────────
const inflight = new Map();
let active = 0;
const queue = [];
const MAX_PARALLEL = 8;
function slot() {
	return new Promise((res) => {
		if (active < MAX_PARALLEL) {
			active++;
			res();
		} else queue.push(res);
	});
}
function release() {
	const n = queue.shift();
	if (n) n();
	else active--;
}

const cachePath = (p, z, x, y) => path.join(CACHE, p.id, variant(p), String(z), String(x), `${y}.${p.ext}`);

async function fetchUpstream(p, z, x, y) {
	let url;
	try {
		url = await upstreamUrl(p, z, x, y);
	} catch (e) {
		status[p.id] = { ok: false, err: String(e.message ?? e).slice(0, 200), t: Date.now() };
		throw Object.assign(e, { code: e.code ?? 502 });
	}
	await slot();
	try {
		const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
		const ct = r.headers.get('content-type') ?? '';
		if (!r.ok || !ct.startsWith('image/')) {
			const txt = ct.startsWith('image/') ? '' : (await r.text()).slice(0, 200);
			throw Object.assign(new Error(`${r.status} ${txt}`), { code: r.status === 404 ? 404 : 502 });
		}
		const buf = Buffer.from(await r.arrayBuffer());
		status[p.id] = { ok: true, t: Date.now() };
		return { buf, ct };
	} catch (e) {
		status[p.id] = { ok: false, err: String(e.message ?? e).slice(0, 200), t: Date.now() };
		throw e;
	} finally {
		release();
	}
}

/** liefert {buf, ct, src} – src: cache | net | stale */
async function getTile(p, z, x, y, { forceNet = false } = {}) {
	const cp = cachePath(p, z, x, y);
	const caching = p.mode === 'cache';
	let st = null;
	if (caching) {
		try {
			st = await fs.stat(cp);
		} catch {
			/* nicht im Cache */
		}
		const fresh = st && Date.now() - st.mtimeMs < (p.ttlDays ?? 30) * 86400e3;
		// Zugriffszeit merken (nur atime; mtime bleibt das Alter für ttlDays) → Grundlage für die Obergrenze
		if (fresh && !forceNet) fs.utimes(cp, new Date(), st.mtime).catch(() => {});
		if (fresh && !forceNet) return { buf: await fs.readFile(cp), ct: `image/${p.ext === 'jpg' ? 'jpeg' : p.ext}`, src: 'cache' };
	}
	const k = cp;
	if (!inflight.has(k))
		inflight.set(
			k,
			fetchUpstream(p, z, x, y)
				.then(async (r) => {
					if (caching) {
						await fs.mkdir(path.dirname(cp), { recursive: true });
						await fs.writeFile(cp, r.buf);
					}
					return { ...r, src: 'net' };
				})
				.finally(() => inflight.delete(k))
		);
	try {
		return await inflight.get(k);
	} catch (e) {
		if (st) return { buf: await fs.readFile(cp), ct: `image/${p.ext === 'jpg' ? 'jpeg' : p.ext}`, src: 'stale' };
		throw e;
	}
}

// ── Revier-Download ──────────────────────────────────────────────────────────
const jobs = new Map();
const MAX_JOB_TILES = 60000;

function startPrefetch(p, bbox, zmin, zmax) {
	const total = countTiles(bbox, zmin, zmax);
	const id = crypto.randomUUID().slice(0, 8);
	const job = { id, provider: p.id, bbox, zmin, zmax, total, done: 0, failed: 0, cached: 0, state: 'running', started: Date.now() };
	jobs.set(id, job);
	(async () => {
		const it = iterTiles(bbox, zmin, zmax);
		const worker = async () => {
			for (let n = it.next(); !n.done; n = it.next()) {
				if (job.state !== 'running') return;
				const [z, x, y] = n.value;
				try {
					const r = await getTile(p, z, x, y);
					if (r.src === 'cache') job.cached++;
					else await new Promise((res) => setTimeout(res, 60)); // höflich zum Anbieter
				} catch {
					job.failed++;
				}
				job.done++;
			}
		};
		await Promise.all([worker(), worker(), worker(), worker()]);
		if (job.state === 'running') job.state = 'done';
		job.finished = Date.now();
		invalidateSizes();
		const old = [...jobs.values()].filter((j) => j.state !== 'running').sort((a, b) => b.started - a.started).slice(20);
		for (const j of old) jobs.delete(j.id);
	})();
	return job;
}

// Cache-Größe: Verzeichnis-Durchlauf ist bei großen Revieren teuer (SD-Karte) → 60 s merken
let sizeMemo = null;
let sizeMemoAt = 0;
const invalidateSizes = () => (sizeMemo = null);

async function dirSize(dir) {
	let bytes = 0;
	let files = 0;
	async function walk(d) {
		let ents;
		try {
			ents = await fs.readdir(d, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of ents) {
			const p = path.join(d, e.name);
			if (e.isDirectory()) await walk(p);
			else {
				bytes += (await fs.stat(p)).size;
				files++;
			}
		}
	}
	await walk(dir);
	return { bytes, files };
}

// ── Kielspur aus SignalK ─────────────────────────────────────────────────────
// Tagesdateien unter DATA/track, Aufbewahrung in Tagen (Einstellungen → Kielspur)
const trk = trackStore(path.join(DATA, 'track'));
await trk.init();
let trackCfg = { days: 30, ...(await readJson('track-cfg.json', {})) };
{
	// einmalige Übernahme der alten 48-h-Datei
	const old = await readJson('track.json', null);
	if (Array.isArray(old)) {
		for (const p of old) await trk.append(p);
		await fs.rename(path.join(DATA, 'track.json'), path.join(DATA, 'track.json.migrated'));
	}
}
let lastPt = (await trk.read(Date.now() - 86400e3)).at(-1) ?? null;
let lastFix = null;
const dayStatCache = new Map();
const pruneTrack = () => trk.prune(trackCfg.days).catch(() => {});
pruneTrack();
setInterval(pruneTrack, 6 * 3600e3);

// ── Wettermodelle (Open-Meteo), auf dem Pi gespeichert ──
// PredictWind-GRIBs und -Routen, vom Mac per rsync nach DATA/pw synchronisiert
const pw = pwStore(path.join(DATA, 'pw'), { update: (fn) => locked('routes.json', async () => writeJson('routes.json', await fn(await readJson('routes.json', [])))) });
const wx = wxStore(path.join(DATA, 'wx'), fetch, path.join(DATA, 'wx-usage.json'), () => keys.openmeteo);
const anch = anchStore(path.join(DATA, 'anchorages'));
const coast = anchStore(path.join(DATA, 'coast'), fetch, coastQuery, coastConvert);
setInterval(() => wx.prune(3).catch(() => {}), 6 * 3600e3);
const pruneTiles = () => enforceLimit(CACHE, CACHE_MAX).then((n) => n && (invalidateSizes(), console.log(`tile cache: ${n} old tiles removed`)), () => {});
setTimeout(pruneTiles, 120e3);
setInterval(pruneTiles, 6 * 3600e3);

// ── Logbuch: stündlich ein Eintrag auf See (sonst alle 6 h), Ablegen/Ankommen, Ereignisse aus Node-RED (Alarme, Anker, Motor, MOB) und Wachwechsel ──
const book = logStore(path.join(DATA, 'logbook'));
await book.init();
await writeJson('trips.json', mergeTrips(await readJson('trips.json', []))); // alte ms-Zeiten einmalig auf ISO
const getJson = (u) => fetch(u, { signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const nrState = () => getJson(`${NODERED}/state?ais=0`);
// Verbrauchsstatistik (Tanks, Hauptbatterie): alle 10 s aus Node-RED, jede Minute gespeichert
const usage = dropBlack(backfillYears({ ...emptyUsage(), ...(await readJson('usage.json', {})) }));
let usageTz = '', usageDirty = false;
setInterval(async () => {
	const s = await nrState();
	if (!s) return;
	usageTz = s.tz || usageTz;
	usageStep(usage, s);
	usageDirty = true;
}, 10e3);
setInterval(() => usageDirty && writeJson('usage.json', usage).then(() => (usageDirty = false)).catch(() => {}), 60e3);
async function logEntry(k, txt, by) {
	const [sk, nr] = await Promise.all([getJson(SK_SELF), nrState()]);
	const e = { t: Date.now(), k, ...snapshot(sk, nr), ...(vst.trip && { trip: vst.trip.id }), ...(txt && { txt }), ...(by && { by }) };
	await book.append(e);
	return e;
}
const tideCache = new Map();
const seaCache = new Map(); // METAREA → {at, date, parts}
// Fahrtzustand übersteht Neustarts (sonst nach jedem Neustart unterwegs erneut „Departed“)
const vst = await readJson('logvoyage.json', {});
if (Array.isArray(vst.del)) for (const id of vst.del.splice(0)) markDeleted(vst, 'e', id); // Format vor 2026-12-10
let snap = null;
const hourly = () =>
	setTimeout(async () => {
		if (hourDue(vst)) await logEntry('h').catch(() => {});
		await writeJson('logvoyage.json', vst).catch(() => {});
		hourly();
	}, 3600e3 - (Date.now() % 3600e3) + 2000);
hourly();
let nrPrev = null, watchPrev;
setInterval(async () => {
	const [sk, cur] = await Promise.all([getJson(SK_SELF), nrState()]);
	snap = snapshot(sk, cur);
	const plan = await readJson('watchplan.json', null);
	const w = plan ? (watchNow(plan).now?.label ?? '') : '';
	const was = vst.moving;
	const off = !!coastSeg && snap.lat != null && nearestCoast(coastSeg, snap, 12 * 1852 + 100) > 12 * 1852;
	const v = voyage(vst, { ...snap, t: Date.now(), off, anchor: !!cur?.anchor?.act });
	for (const p of v.pts) await book.append(p).catch(() => {});
	if (v.ended) await locked('trips.json', async () => writeJson('trips.json', mergeTrips(await readJson('trips.json', []), [tripOut(v.ended)])));
	for (const txt of [...v.ev, ...events(nrPrev, cur, watchPrev, w)]) await logEntry('e', txt).catch(() => {});
	if (vst.moving !== was || v.pts.length) await writeJson('logvoyage.json', vst).catch(() => {});
	if (vst.moving !== was) logSync(); // Fahrtbeginn/-ende sofort melden
	if (cur) nrPrev = cur;
	watchPrev = w;
	if (cur) await anchorLogTick(cur).catch((e) => console.error('anchorlog:', e.message));
}, 30e3);

// ── Logbuch-Abgleich mit Supabase (Pro-App): alle 30 min ein Aufruf mit allen neuen Einträgen, offline bleibt alles im Puffer (Cursor in logvoyage.json).
// Schlüssel = Boot-Key der SignalK-Bridge (suki-bridge); die Antwort bringt Notizen und Fahrtstart/-ende aus der Pro-App zurück.
const LOGSYNC_URL = process.env.LOGSYNC_URL ?? 'https://lzvwhzzscsjeivtviyjm.supabase.co/functions/v1/logbook-sync';
const BRIDGE_CFG = process.env.BRIDGE_CFG ?? '/home/admin/.signalk/plugin-config-data/suki-bridge.json';
let syncing = false, syncFails = 0, syncTimer = null;
async function logSync() {
	if (syncing) return;
	syncing = true;
	try {
		const key = JSON.parse(await fs.readFile(BRIDGE_CFG, 'utf8').catch(() => '{}'))?.configuration?.api_key;
		if (!key) throw new Error('no boat key in suki-bridge config');
		const post = async (b) => {
			const r = await fetch(LOGSYNC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(60e3), body: JSON.stringify({ api_key: key, ...b }) });
			if (!r.ok) throw new Error(`HTTP ${r.status}`);
			return r.json();
		};
		const save = async (r) => {
			await writeJson('logvoyage.json', vst);
			if (r.trips?.length || r.deleted?.trips?.length) await locked('trips.json', async () => writeJson('trips.json', mergeTrips(await readJson('trips.json', []), r.trips ?? [], r.deleted?.trips ?? [])));
		};
		const calls = await syncAll(vst, book, post, save, () => readJson('trips.json', []));
		if (syncFails) console.log(`logsync: online again, buffer uploaded in ${calls} call(s)`);
		syncFails = 0;
	} catch (e) {
		if (!syncFails++) console.error('logsync:', e.message); // offshore nur die erste Meldung, nicht alle 30 min
	} finally {
		syncing = false;
		clearTimeout(syncTimer);
		syncTimer = setTimeout(logSync, syncDelay(syncFails));
	}
}
syncTimer = setTimeout(logSync, 60e3);

// ── Ankerplatz-Logbuch: Besuche, Boote vor Anker (≥ 6 h), Wiedersehen (≥ 1 h) – siehe anchorlog.mjs ──
const alog = await readJson('anchorlog.json', emptyLog());
const alogKey = () => JSON.stringify([alog.visits, alog.notices, alog.profiles]);
let alogSaved = alogKey(), alogT = Date.now();
async function saveAlog(force = false) {
	const v = alogKey();
	// Zähler (cand, seen) nur alle 10 min auf die SD-Karte, Besuche sofort
	if (!force && v === alogSaved && Date.now() - alogT < 600e3) return;
	await writeJson('anchorlog.json', alog);
	alogSaved = v;
	alogT = Date.now();
}
// Plätze mit automatischem Namen („Anchorage Datum“): lokalen Namen aus der Karte holen (Bucht/Strand/Ort, sonst OSM-Ankerplatz).
// Bei Netzfehler alle 30 min erneut; vom Nutzer umbenannte Plätze bleiben unberührt.
const nameTry = new Map();
let naming = false;
async function nameAuto() {
	for (const a of await readJson('my-anchorages.json', [])) {
		if (!AUTO_NAME.test(a.name) || Date.now() - (nameTry.get(a.id) ?? 0) < 1800e3) continue;
		nameTry.set(a.id, Date.now());
		let name = await mapName(a, ENDPOINTS);
		if (!name) name = osmName((await anch.get(Math.floor(a.lat), Math.floor(a.lon)).catch(() => null))?.items, a);
		if (!name) continue;
		await locked('my-anchorages.json', async () => writeJson('my-anchorages.json', (await readJson('my-anchorages.json', [])).map((x) => (x.id === a.id && AUTO_NAME.test(x.name) ? { ...x, name } : x))));
		console.log(`anchorlog: named ${a.id} "${name}"`);
	}
}
async function anchorLogTick(cur) {
	const full = (await getJson(`${NODERED}/state`)) ?? cur; // mit AIS-Zielen (Boote vor Anker, Freunde)
	const r = anchTick(alog, full, await readJson('my-anchorages.json', []), Date.now());
	if (r.newAnch) await locked('my-anchorages.json', async () => writeJson('my-anchorages.json', [...(await readJson('my-anchorages.json', [])), r.newAnch]));
	if (!naming) (naming = true), nameAuto().catch(() => {}).finally(() => (naming = false)); // läuft neben dem Takt (Overpass kann dauern)
	for (const f of r.friends) console.log(`anchorlog: friend ${f.nm || f.m} in AIS range`);
	for (const m of r.met) console.log(`anchorlog: met ${m.nm || m.m} again (${m.prev.length} earlier visit(s))`);
	await saveAlog();
}

// ── Küsten- und Tiefendaten (DATA/coastdata, nur per Knopf aktualisiert) ──
const COAST_DIR = path.join(DATA, 'coastdata');
await fs.mkdir(COAST_DIR, { recursive: true });
// ── Eigene Karten (MBTiles) in DATA/charts ──
const charts = chartStore(path.join(DATA, 'charts'), () => rescanCharts().catch(() => {}));
let userProv = [];
let cm93 = null; // { dir, store } des ersten CM93-Ordners
async function rescanCharts() {
	const tree = await charts.scan();
	const dir = charts.cm93Dirs()[0];
	if (dir !== cm93?.dir) cm93 = dir ? { dir, store: cm93Store(charts.abs(dir)) } : null;
	userProv = [
		...charts.providers(),
		...(cm93
			? [{ id: 'cm93', name: 'CM93 vector charts', kind: 'overlay', type: 'cm93', v: 5, mode: 'local', maxNativeZoom: 18, prefetch: false, resolution: 'Z…G 1:20M–1:7500', attribution: 'CM93 (C-MAP)', info: `Rendered on the Pi from charts/${dir}: depth areas, contours, soundings, coastline, buoys, lights and dangers. Scale follows the zoom like in OpenCPN. Old data (2015) – not for navigation.` }]
			: [])
	];
	return tree;
}
await charts.cleanup().catch(() => {});
rescanCharts().catch((e) => console.error('charts:', e.message)); // nicht abwarten: große Karten brauchen beim ersten Einlesen lange
const prov = (id) => byId(id) ?? userProv.find((p) => p.id === id);

function loadCoast() {
	depth?.close?.();
	try {
		coastSeg = coastCells(COAST_DIR);
	} catch (e) {
		coastSeg = null;
		console.error('coast data:', e.message);
	}
	try {
		depth = gebco(path.join(COAST_DIR, 'gebco.tif'));
	} catch (e) {
		depth = null;
		console.error('gebco:', e.message);
	}
	console.log(`coast data: ${coastSeg?.source ?? 'none'}, depth: ${depth ? 'gebco' : 'none'}`);
}
loadCoast();

// ── SUKI Sonar: eigene Lotungen (Position + Echolot) alle 5 s, Punkte ≥ 15 m auseinander; beim ersten Start die Tiefen aus dem Logbuch übernehmen ──
const sonar = sonarStore(path.join(DATA, 'sonar'));
// Echolot ohne Boden liefert im tiefen Wasser Scheinwerte (Logbuch: 2549 von 6308 Punkten) → verwerfen, wo GEBCO > 300 m sagt
const plausible = (p) => { const g = depth?.(p.lat, p.lon); return !(g != null && -g > 300 && p.depth < 150); };
await sonar.init();
if (!sonar.size)
	for (const f of (await fs.readdir(path.join(DATA, 'logbook')).catch(() => [])).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f)).sort())
		for (const l of (await fs.readFile(path.join(DATA, 'logbook', f), 'utf8')).split('\n')) {
			try {
				const e = JSON.parse(l);
				if (e.depth != null && e.lat != null && plausible(e)) await sonar.add({ t: e.t, lat: e.lat, lon: e.lon, depth: e.depth });
			} catch {
				/* leere Zeile */
			}
		}
const skFresh = (n, ms = 10e3) => n && Date.now() - Date.parse(n.timestamp ?? 0) < ms; // altes Echolot = kein Boden/aus
setInterval(async () => {
	const [pos, dep] = await Promise.all([getJson(`${SK_SELF}/navigation/position`), getJson(`${SK_SELF}/environment/depth`)]);
	const d = [dep?.belowTransducer, dep?.belowKeel, dep?.belowSurface].find((n) => skFresh(n) && Number.isFinite(n.value));
	if (!skFresh(pos) || !d) return;
	const p = { lat: pos.value?.latitude, lon: pos.value?.longitude, depth: d.value };
	if (plausible(p)) await sonar.add(p).catch((e) => console.error('sonar:', e.message));
}, 5e3);

let coastJob = null;
async function coastStatus() {
	const st = await fs.readFile(path.join(COAST_DIR, 'status.json'), 'utf8').then(JSON.parse, () => ({}));
	return { ...st, running: !!coastJob, coast: coastSeg?.source ?? null, depth: !!depth };
}
function coastUpdate() {
	if (coastJob) return false;
	coastJob = spawn(process.execPath, [new URL('./coast-update.mjs', import.meta.url).pathname, COAST_DIR], { stdio: 'ignore' });
	coastJob.on('exit', () => {
		coastJob = null;
		loadCoast();
	});
	return true;
}

// ── Starlink-Erinnerung: war SUKI > 12 sm vom Land (Ocean Mode wahrscheinlich an), bei Rückkehr < 6 sm erinnern ──
const slst = await readJson('starlink.json', {});
async function starlinkCheck() {
	if (!coastSeg || !lastFix || Date.now() - lastFix.t > 120e3) return;
	const c = cleanStarlink(slst.cfg);
	const ev = starlinkStep(slst, nearestCoast(coastSeg, lastFix), Date.now(), c);
	if (ev === 'offshore') await logEntry('e', `Starlink: more than ${c.offNm} nm from land – Ocean Mode may be needed`).catch(() => {});
	if (ev === 'back') await logEntry('e', `Starlink: back within ${c.backNm} nm of land – switch Ocean Mode off`).catch(() => {});
	await writeJson('starlink.json', slst).catch(() => {});
}
setInterval(starlinkCheck, 5 * 60e3);
setTimeout(starlinkCheck, 60e3); // erste Prüfung, sobald eine Position da ist
// ── Starlink-Datenzähler + Online-Status: jede Minute den 15-min-Verlauf der Antenne lesen (rein informativ) ──
const slUse = await readJson('starlinkusage.json', { last: null, days: {} });
let slLive = { t: 0, reachable: false, online: false };
let slSaved = 0;
async function starlinkUsage() {
	try {
		const h = await fetchHistory(boat.hosts.starlink || undefined);
		// shortcut: Tag nach Uhrzeit des Pi (Systemzeitzone), nicht nach Bordzeitzone
		const day = new Date().toLocaleDateString('sv');
		const d0 = { dl: 0, ul: 0, ...slUse.days[day] };
		accumulate(slUse, h, day);
		// Antennenverkehr zusätzlich nur zählen, solange suki-netacct misst → „andere Bordgeräte“ = dieser Wert − Pi
		const acctT = await fs.stat(path.join(DATA, 'netacct.json')).then((x) => x.mtimeMs, () => 0);
		if (Date.now() - acctT < 150e3) {
			const m = ((slUse.withAcct ??= {})[day] ??= { dl: 0, ul: 0 });
			m.dl += slUse.days[day].dl - d0.dl;
			m.ul += slUse.days[day].ul - d0.ul;
		}
		slLive = { t: Date.now(), reachable: true, ...liveStatus(h) };
	} catch {
		slLive = { t: Date.now(), reachable: false, online: false };
	}
	if (Date.now() - slSaved > 5 * 60e3) {
		const keys = Object.keys(slUse.days).sort();
		for (const k of keys.slice(0, Math.max(0, keys.length - 400))) delete slUse.days[k], delete slUse.withAcct?.[k];
		slSaved = Date.now();
		await writeJson('starlinkusage.json', slUse).catch(() => {});
	}
}
setInterval(starlinkUsage, 60e3);
starlinkUsage();

async function starlinkAckNow(by) {
	starlinkAck(slst);
	await writeJson('starlink.json', slst);
	await logEntry('e', `Starlink: Ocean Mode reminder acknowledged${by ? ` (${by})` : ''}`).catch(() => {});
}

// ── Küstenwache alle 10 s: Korridor voraus, Landfall, Legerwall, Ankerkreis, Drift, MOB-Drift ──
let coastCfg = coastCfgClean(await readJson('coastwatch.json', {}));
let coastSnooze = 0;
let cw = { t: 0 };
const sogHist = [];
const D2R = Math.PI / 180;
const STARLINK_TXT = 'Starlink Ocean Mode still on? Switch back in Starlink app';
let cwLevelPrev = 'ok';
async function coastTick() {
	const [sk, nr] = await Promise.all([getJson(SK_SELF), nrState()]);
	const sn = snapshot(sk, nr);
	const t = Date.now();
	if (sn.sog != null) sogHist.push(sn.sog);
	if (sogHist.length > 6) sogHist.shift(); // ~1 min glätten (GPS-Zittern im Hafen)
	const sog = sogHist.length ? sogHist.reduce((a, b) => a + b, 0) / sogHist.length : null;
	const an = nr?.anchor;
	const r = coastSeg
		? coastEval(
				{
					t,
					lat: sn.lat,
					lon: sn.lon,
					cog: sn.cog != null ? sn.cog * D2R : null,
					sog,
					twd: sn.twd != null ? sn.twd * D2R : null,
					tws: sn.tws,
					eng: !!nr?.engine?.on,
					anchor: { act: !!an?.act, alarm: an?.st === 'alarm', lat: an?.map?.lat, lon: an?.map?.lon, rad: an?.rad },
					mob: (nr?.mob ?? []).map((m) => ({ id: m.id, lat: m.lat, lon: m.lon, t: m.t ?? m.id })),
					snoozeUntil: coastSnooze
				},
				coastCfg,
				coastSeg,
				depth
			)
		: {};
	// kürzester Abstand Boot → Küstenlinie (m, bis 10 km), z. B. für die Anker-Karte
	const shoreM = coastSeg && sn.lat != null && sn.lon != null ? nearestCoast(coastSeg, sn, 10000) : Infinity;
	cw = { t, ...r, shore: Number.isFinite(shoreM) ? Math.round(shoreM) : null, sog, cfg: coastCfg, snoozeUntil: coastSnooze, data: { coast: coastSeg?.source ?? null, depth: !!depth }, starlink: { warn: slst.warn ?? 0, text: STARLINK_TXT }, waterFlow, aisFeed: await readJson('ais-feed.json', null), vitals: vitals.self?.v && t - vitals.self.t < 10 * 60e3 ? vitals.self.v : null };
	// Logbuch: Küstenalarm einmal je Annäherung
	const lv = cw.corridor?.level ?? 'ok';
	if (lv === 'alarm' && cwLevelPrev !== 'alarm') await logEntry('e', `Coast alarm: ${cw.corridor.kind === 'shallow' ? 'shallow water' : 'land'} ahead in ${Math.round(cw.corridor.min)} min`).catch(() => {});
	cwLevelPrev = lv;
	// Starlink-Erinnerung am Mini Dash quittiert → hier auch quittieren
	if (slst.warn && (nr?.wackd ?? []).includes(STARLINK_TXT)) await starlinkAckNow('Mini Dash');
}
setInterval(() => coastTick().catch((e) => console.error('coast watch:', e.message)), 10e3);

// Anomalie-Erkennung: jede Minute Messwerte lernen bzw. vergleichen, neue Meldungen ins Logbuch
const anom = await readJson('anomaly.json', {});
async function anomTick() {
	const [sk, nr] = await Promise.all([getJson(SK_SELF), nrState()]);
	if (!nr) return;
	const now = Date.now(), before = new Set(Object.keys(anom.al ?? {}));
	for (const a of anomStep(anom, anomSample(nr, sk, now), now)) if (!before.has(a.id)) await logEntry('e', `Anomaly: ${anomDescribe(a)}`).catch(() => {});
	waterFlow = anom.al.waterFlow ?? null;
	await writeJson('anomaly.json', anom);
}
setInterval(() => anomTick().catch((e) => console.error('anomaly:', e.message)), 60e3);

function onPosition(lat, lon) {
	const t = Date.now();
	lastFix = { t, lat, lon };
	const last = lastPt;
	if (last) {
		const dt = t - last[0];
		const dy = (lat - last[1]) * 111320;
		const dx = (lon - last[2]) * 111320 * Math.cos((lat * Math.PI) / 180);
		const d = Math.hypot(dx, dy);
		if (dt < 10000 || (d < 5 && dt < 60000)) return;
	}
	lastPt = [t, +lat.toFixed(6), +lon.toFixed(6)];
	trk.append(lastPt).catch(() => {});
}

function connectSignalK() {
	let ws;
	try {
		ws = new WebSocket(SIGNALK);
	} catch {
		setTimeout(connectSignalK, 10000);
		return;
	}
	ws.onopen = () => ws.send(JSON.stringify({ context: 'vessels.self', subscribe: [{ path: 'navigation.position', period: 2000 }] }));
	ws.onmessage = (e) => {
		try {
			const m = JSON.parse(e.data);
			for (const u of m.updates ?? [])
				for (const v of u.values ?? [])
					if (v.path === 'navigation.position' && v.value && Number.isFinite(v.value.latitude)) onPosition(v.value.latitude, v.value.longitude);
		} catch {
			/* ignore */
		}
	};
	// Node 22: fehlgeschlagener Aufbau meldet nur error (kein close); close() im error-Handler ruft error erneut auf → Stack-Überlauf.
	// Deshalb bei error oder close genau einmal neu verbinden, ohne close().
	let retry = false;
	ws.onclose = ws.onerror = () => {
		if (retry) return;
		retry = true;
		setTimeout(connectSignalK, 5000);
	};
}
connectSignalK();

// Route weiterschalten: hier statt in den Apps, damit es auch läuft, wenn kein Gerät offen ist, und sich Geräte nicht überschreiben
setInterval(() => {
	if (!lastFix || Date.now() - lastFix.t > 30e3) return; // keine frische Position
	locked('nav.json', async () => {
		const nav = await readJson('nav.json', { route: null, leg: 1, goto: null });
		if (!nav.route) return;
		const next = advanceNav(nav, await readJson('routes.json', []), lastFix);
		if (next) await writeJson('nav.json', next);
	}).catch(() => {});
}, 2000);

// ── HTTP ─────────────────────────────────────────────────────────────────────
const json = (res, code, obj) => {
	res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
	res.end(JSON.stringify(obj));
};

async function body(req, limit = 1e6) {
	const chunks = [];
	let n = 0;
	for await (const c of req) {
		n += c.length;
		if (n > limit) throw Object.assign(new Error('too large'), { code: 413 });
		chunks.push(c);
	}
	return Buffer.concat(chunks);
}

// ── Bild-Metadaten (Aufnahmedatum, Auflösung) ────────────────────────────────
const metaCache = new Map(); // key → { t, v }
async function cached(key, ttlMs, fn) {
	const c = metaCache.get(key);
	if (c && Date.now() - c.t < ttlMs) return c.v;
	const v = await fn();
	metaCache.set(key, { t: Date.now(), v });
	if (metaCache.size > 500) metaCache.delete(metaCache.keys().next().value);
	return v;
}

/** Esri: öffentliche Zitations-Ebene des World-Imagery-Dienstes → Datum, Auflösung, Lagegenauigkeit */
async function esriMeta(lat, lon, z) {
	const key = `esri:${lat.toFixed(3)},${lon.toFixed(3)},${z}`;
	return cached(key, 3600e3, async () => {
		const u = `https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/4/query?geometry=${lon},${lat}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=SRC_DATE,SRC_RES,SRC_ACC,NICE_NAME,NICE_DESC,MinMapLevel,MaxMapLevel&returnGeometry=false&f=json`;
		const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
		const j = await r.json();
		const f = (j.features ?? []).map((x) => x.attributes).filter((a) => z >= a.MinMapLevel && z <= a.MaxMapLevel);
		const a = f.sort((x, y) => (y.SRC_DATE ?? 0) - (x.SRC_DATE ?? 0))[0];
		if (!a) return null;
		const d = a.SRC_DATE ? String(a.SRC_DATE) : '';
		return {
			date: d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null,
			res: a.SRC_RES ?? null,
			acc: a.SRC_ACC ?? null,
			source: [a.NICE_NAME, a.NICE_DESC].filter(Boolean).join(' / ')
		};
	});
}

/** WFS-Typname der Copernicus-Instanz (z. B. S2.TILE) – aus der Dienstbeschreibung, einmal ermittelt */
let copTypeName = { key: '', name: '' };
async function copernicusType(key) {
	if (copTypeName.key === key && copTypeName.name) return copTypeName.name;
	const r = await fetch(`https://sh.dataspace.copernicus.eu/ogc/wfs/${encodeURIComponent(key)}?SERVICE=WFS&REQUEST=GetCapabilities&VERSION=2.0.0`, { signal: AbortSignal.timeout(15000) });
	const t = await r.text();
	const name = [...t.matchAll(/<(?:wfs:)?Name>([^<]+)</g)].map((m) => m[1]).find((n) => /S2/i.test(n)) ?? 'S2.TILE';
	copTypeName = { key, name };
	return name;
}

/** Copernicus: Datum des neuesten Sentinel-2-Bildes im Ausschnitt über WFS der Instanz */
async function copernicusMeta(lat, lon) {
	const p = byId('copernicus');
	const key = keys.copernicus;
	if (!key) return null;
	const o = opts(p);
	const to = new Date().toISOString().slice(0, 10);
	const from = new Date(Date.now() - Number(o.days) * 86400e3).toISOString().slice(0, 10);
	return cached(`cop:${lat.toFixed(2)},${lon.toFixed(2)},${from},${o.maxcc}`, 3600e3, async () => {
		const d = 0.02;
		const q = new URLSearchParams({
			SERVICE: 'WFS',
			VERSION: '2.0.0',
			REQUEST: 'GetFeature',
			TYPENAMES: await copernicusType(key),
			BBOX: `${lat - d},${lon - d},${lat + d},${lon + d}`,
			SRSNAME: 'EPSG:4326',
			TIME: `${from}/${to}`,
			MAXCC: String(o.maxcc),
			MAXFEATURES: '50',
			OUTPUTFORMAT: 'application/json'
		});
		const r = await fetch(`https://sh.dataspace.copernicus.eu/ogc/wfs/${encodeURIComponent(key)}?${q}`, { signal: AbortSignal.timeout(15000) });
		if (!r.ok) return { date: null, error: `WFS ${r.status}` };
		const j = await r.json();
		const fs_ = (j.features ?? []).map((f) => f.properties).filter((x) => x?.date);
		fs_.sort((a, b) => String(b.date).localeCompare(String(a.date)));
		const f = fs_[0];
		return f ? { date: String(f.date).slice(0, 10), time: f.time ? String(f.time).slice(0, 5) : null, cloud: f.cloudCoverPercentage ?? null } : { date: null };
	});
}

async function imageryMeta(id, lat, lon, z) {
	const p = byId(id);
	if (!p) return null;
	const base = { id, resolution: p.resolution ?? null, kind: p.dateKind ?? 'none' };
	try {
		if (p.dateKind === 'year') return { ...base, year: opts(p).year };
		if (p.dateKind === 'daily') return { ...base, date: new Date(Date.now() - 86400e3).toISOString().slice(0, 10) };
		if (p.dateKind === 'esri') return { ...base, ...(await esriMeta(lat, lon, z)) };
		if (p.dateKind === 'copernicus') return { ...base, ...(await copernicusMeta(lat, lon)) };
	} catch (e) {
		return { ...base, error: String(e.message ?? e).slice(0, 120) };
	}
	return base;
}

function publicProvider(p) {
	return {
		id: p.id,
		legacy: p.legacy,
		name: p.name,
		kind: p.kind,
		resolution: p.resolution ?? null,
		maxNativeZoom: p.maxNativeZoom,
		mode: p.mode,
		prefetch: p.prefetch,
		prefetchMax: p.prefetchMax ?? MAX_JOB_TILES,
		needsKey: !!p.needsKey,
		keySet: !!keyOf(p),
		keyFrom: p.keyFrom,
		keyLabel: p.keyLabel,
		keyUrl: p.keyUrl,
		attribution: p.attribution,
		info: p.info ?? '',
		sub: p.sub?.map((s) => s.b),
		options: p.options ?? {},
		values: opts(p),
		// direct-Anbieter: der Browser braucht URL + Key (Bedingungen erlauben keinen Proxy)
		directUrl: p.mode === 'direct' && (!p.needsKey || keyOf(p)) ? p.url.replace('{key}', encodeURIComponent(keyOf(p))) : undefined,
		status: status[p.id] ?? null,
		bounds: p.bounds ?? null,
		center: p.center ?? null,
		minNativeZoom: p.minNativeZoom ?? null,
		chart: !!p.chart,
		v: p.v // Render-Version → &v= in der Kachel-URL, sonst bleiben alte Kacheln im Browser-Cache
	};
}

const CORAL_NAME = /^[a-z0-9_-]{1,40}$/i;
const DEV_NAME = /^[\w .-]{1,40}$/;

const server = http.createServer(async (req, res) => {
	try {
		const u = new URL(req.url, 'http://x');
		const parts = u.pathname.replace(/^\/tiles\/?/, '').split('/').filter(Boolean);

		// Kachel: /tiles/t/{id}/{z}/{x}/{y}
		if (parts[0] === 't' && parts.length === 5) {
			let p = prov(parts[1]);
			const [z, x, y] = parts.slice(2).map((s) => parseInt(s, 10));
			if (!p || p.mode === 'direct' || ![z, x, y].every(Number.isInteger) || z < 0 || z > 22 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z)
				return json(res, 404, { error: 'unknown tile' });
			// Tiefen-Ebene offline aus GEBCO auf dem Pi (wird nicht zwischengespeichert, Rendern dauert nur ms)
			if (p.id === 'coast_offline') {
				if (!coastSeg) return json(res, 404, { error: 'no coastline data – Settings → Coast watch → update data' });
				res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' });
				return res.end(coastTile(coastSeg, z, x, y, 256, coastRgba(u.searchParams.get('c'))));
			}
			if (p.type === 'cm93') {
				if (!cm93) return json(res, 404, { error: 'no CM93 folder' });
				res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' });
				return res.end(await cm93.store.tile(z, x, y));
			}
			if (p.type === 'user') {
				const t = charts.tile(p.id, z, x, y);
				if (!t) return json(res, 404, { error: 'no tile' });
				res.writeHead(200, { 'Content-Type': t.ct, 'Cache-Control': 'max-age=86400' });
				return res.end(t.buf);
			}
			if (p.type === 'sonar') {
				res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=300' }); // wächst laufend
				return res.end(sonarTile(sonar, z, x, y));
			}
			if (p.type === 'local') {
				if (!depth) return json(res, 404, { error: 'no depth data – Settings → Coast watch → update data' });
				res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' });
				return res.end(depthTile(depth, z, x, y));
			}
			// Anbieter mit Teil-Ebenen (SHOM): ?l=Index wählt die Ebene, eigener Cache-Ordner je Ebene
			if (p.sub) {
				const l = Number(u.searchParams.get('l'));
				if (!Number.isInteger(l) || !p.sub[l]) return json(res, 404, { error: 'unknown sub-layer' });
				p = { ...p, id: `${p.id}_${l}`, layers: p.sub[l].n };
			}
			try {
				const t = await getTile(p, z, x, y);
				res.writeHead(200, {
					'Content-Type': t.ct,
					'Cache-Control': p.mode === 'cache' ? 'public, max-age=86400' : 'private, max-age=3600',
					'X-Tile-Source': t.src
				});
				return res.end(t.buf);
			} catch (e) {
				res.writeHead(e.code === 412 ? 412 : e.code === 404 ? 404 : 504, { 'Cache-Control': 'no-store' });
				return res.end();
			}
		}

		if (parts[0] !== 'api') return json(res, 404, { error: 'not found' });
		const [, what, a1, a2] = parts;

		// Legende eines WMS-Anbieters (GetLegendGraphic), einmal geholt und im Kachel-Cache abgelegt → auch offline
		if (what === 'legend' && a1 && req.method === 'GET') {
			const p = byId(a1);
			if (!p?.legend || p.type !== 'wms') return json(res, 404, { error: 'no legend' });
			const f = path.join(CACHE, 'legend', `${p.id}.png`);
			let buf = await fs.readFile(f).catch(() => null);
			if (!buf) {
				const q = new URLSearchParams({ SERVICE: 'WMS', VERSION: '1.1.1', REQUEST: 'GetLegendGraphic', FORMAT: 'image/png', LAYER: p.layers });
				const r = await fetch(`${p.url}?${q}`, { signal: AbortSignal.timeout(15000) }).catch(() => null);
				if (!r?.ok || !/^image\/png/.test(r.headers.get('content-type') ?? '')) return json(res, 502, { error: 'legend not available' });
				buf = Buffer.from(await r.arrayBuffer());
				await fs.mkdir(path.dirname(f), { recursive: true });
				await fs.writeFile(f, buf);
			}
			res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=604800' });
			return res.end(buf);
		}
		// SUKI Sonar: nächste eigene Lotung zum Cursor
		if (what === 'sonar' && a1 === 'near' && req.method === 'GET') {
			const lat = Number(u.searchParams.get('lat')), lon = Number(u.searchParams.get('lon'));
			if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return json(res, 400, { error: 'lat/lon' });
			return json(res, 200, { near: sonar.near(lat, lon, Math.max(10, Math.min(2000, Number(u.searchParams.get('m')) || 300))), count: sonar.size });
		}
		if (what === 'providers' && req.method === 'GET') return json(res, 200, [...PROVIDERS, ...userProv].map(publicProvider));

		if (what === 'keys' && req.method === 'PUT') {
			const { id, key } = JSON.parse((await body(req)).toString());
			if (!byId(id) && id !== 'openmeteo') return json(res, 404, { error: 'unknown provider' }); // openmeteo = kostenpflichtige Wetter-API (Fallback)
			if (key && String(key).length > 1024) return json(res, 400, { error: 'key too long' });
			if (key) keys[id] = String(key).trim();
			else delete keys[id];
			if (id === 'google') Object.assign(googleSession, { token: '', fail: '' });
			await writeJson('keys.json', keys, 0o600);
			return json(res, 200, byId(id) ? publicProvider(byId(id)) : { keySet: !!keys[id] });
		}

		if (what === 'config' && req.method === 'PUT') {
			const { id, values } = JSON.parse((await body(req)).toString());
			const p = byId(id);
			if (!p) return json(res, 404, { error: 'unknown provider' });
			const clean = {};
			for (const [k, d] of Object.entries(p.options ?? {})) {
				if (values?.[k] === undefined) continue;
				let v = values[k];
				if (d.type === 'number') v = Math.max(d.min ?? -Infinity, Math.min(d.max ?? Infinity, Number(v)));
				if (d.type === 'select' && !d.values.includes(String(v))) continue;
				clean[k] = d.type === 'number' ? v : String(v);
			}
			config[id] = { ...(config[id] ?? {}), ...clean };
			await writeJson('config.json', config);
			return json(res, 200, publicProvider(p));
		}

		if (what === 'test' && req.method === 'POST') {
			// Schlüssel/Erreichbarkeit prüfen: eine Kachel über Malta holen (ohne Cache)
			const p = byId(a1);
			if (!p) return json(res, 404, { error: 'unknown provider' });
			if (p.mode === 'direct') return json(res, 200, { ok: !!keyOf(p), note: 'direct' });
			if (p.id === 'coast_offline') return json(res, 200, coastSeg ? { ok: true, note: 'local' } : { ok: false, error: 'no coastline data on the Pi' });
			if (p.type === 'local') return json(res, 200, depth ? { ok: true, note: 'local' } : { ok: false, error: 'no depth data on the Pi' });
			try {
				const r = await fetchUpstream(p, 10, 551, 397);
				return json(res, 200, { ok: true, bytes: r.buf.length });
			} catch (e) {
				return json(res, 200, { ok: false, error: String(e.message ?? e) });
			}
		}

		if (what === 'cache') {
			if (req.method === 'GET') {
				if (!sizeMemo || Date.now() - sizeMemoAt > 60000) {
					const out = {};
					for (const p of PROVIDERS.filter((x) => x.mode === 'cache')) out[p.id] = await dirSize(path.join(CACHE, p.id));
					sizeMemo = out;
					sizeMemoAt = Date.now();
				}
				return json(res, 200, sizeMemo);
			}
			if (req.method === 'DELETE' && byId(a1)) {
				invalidateSizes();
				await fs.rm(path.join(CACHE, a1), { recursive: true, force: true });
				return json(res, 200, { ok: true });
			}
		}

		if (what === 'prefetch') {
			if (req.method === 'GET') return json(res, 200, [...jobs.values()].sort((a, b) => b.started - a.started).slice(0, 20));
			if (req.method === 'POST') {
				const { id, bbox, zmin, zmax, dryRun } = JSON.parse((await body(req)).toString());
				const p = byId(id);
				if (!p) return json(res, 404, { error: 'unknown provider' });
				if (!p.prefetch || p.mode !== 'cache') return json(res, 403, { error: 'Provider terms do not allow downloading areas' });
				if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) return json(res, 400, { error: 'bad bbox' });
				const z0 = Math.max(0, Math.min(p.maxNativeZoom, zmin | 0));
				const z1 = Math.max(z0, Math.min(p.maxNativeZoom, zmax | 0));
				const total = countTiles(bbox, z0, z1);
				const limit = p.prefetchMax ?? MAX_JOB_TILES;
				if (dryRun || total > limit) return json(res, dryRun ? 200 : 400, { total, zmin: z0, zmax: z1, limit, estMB: Math.round((total * (p.ext === 'png' ? 25 : 30)) / 1024) });
				if (p.needsKey && !keyOf(p)) return json(res, 412, { error: 'no key' });
				return json(res, 200, startPrefetch(p, bbox, z0, z1));
			}
			if (req.method === 'DELETE' && jobs.has(a1)) {
				jobs.get(a1).state = 'cancelled';
				return json(res, 200, { ok: true });
			}
		}

		// Stummschaltung + Wachalarm für alle Geräte/Browser gemeinsam (sonst nur im eigenen localStorage)
		if (what === 'shared') {
			if (req.method === 'PUT') {
				const { sound, untilIn, watchOn, watchMin, lastAgo } = JSON.parse(String(await body(req)));
				if (typeof sound !== 'boolean' || typeof watchOn !== 'boolean' || ![untilIn, lastAgo].every(Number.isFinite) || !(watchMin >= 1 && watchMin <= 60))
					return json(res, 400, { error: 'sound/watchOn bool, untilIn/lastAgo number, watchMin 1–60' });
				const now = Date.now();
				shared = { sound, untilAt: untilIn > 0 ? now + untilIn : 0, watchOn, watchMin: Math.round(watchMin), lastAt: now - Math.max(0, lastAgo) };
				await writeJson('alarmstate.json', shared);
			}
			if (req.method === 'GET' || req.method === 'PUT') return json(res, 200, sharedOut());
		}

		if (what === 'track' && a1 === 'info') {
			if (req.method === 'PUT') {
				const d = Math.round(Number(JSON.parse(String(await body(req))).days));
				if (!(d >= 1 && d <= 3650)) return json(res, 400, { error: 'days 1–3650' });
				trackCfg = { days: d };
				await writeJson('track-cfg.json', trackCfg);
				await pruneTrack();
			}
			if (req.method === 'GET' || req.method === 'PUT') return json(res, 200, { ...trackCfg, ...(await trk.info()) });
		}

		if (what === 'track' && a1 === 'dist' && req.method === 'GET') {
			// Etmal / Strecke seit Passagebeginn: ?since=<ms>
			const since = Number(u.searchParams.get('since'));
			if (!Number.isFinite(since)) return json(res, 400, { error: 'bad since' });
			// abgeschlossene Tage einmal berechnen und merken, Start- und heutiger Tag immer frisch
			// ?until=<ms>: beendeter Trip, Werte bleiben eingefroren
			const until = Number(u.searchParams.get('until')) || Infinity;
			const first = dayKey(Math.max(0, since)), last = until === Infinity ? null : dayKey(until), today = dayKey(Date.now()), parts = [];
			for (const k of await trk.list()) {
				if (k < first || (last && k > last)) continue;
				if (k > first && k < today && k !== last) {
					if (!dayStatCache.has(k)) dayStatCache.set(k, trackStats(await trk.readDay(k)));
					parts.push(dayStatCache.get(k));
				} else parts.push(trackStats((await trk.readDay(k)).filter((p) => p[0] > since && p[0] <= until)));
			}
			const st = mergeStats(parts);
			return json(res, 200, { ...st, dist: Math.round(st.dist), mdist: Math.round(st.mdist), max: +st.max.toFixed(2) });
		}

		if (what === 'track' && !a1) {
			if (req.method === 'GET') {
				// ?since=<ms>: nur neue Punkte (die App hängt an) – sonst ganze Spur der letzten ?hours
				const after = Number(u.searchParams.get('since') ?? 0);
				let pts = await trk.read(after || Date.now() - (Number(u.searchParams.get('hours')) || 6) * 3600e3);
				// lange Zeiträume ausdünnen, damit die Antwort klein bleibt (Overlay dünnt ohnehin weiter aus)
				if (pts.length > 20000) {
					const k = Math.ceil(pts.length / 20000);
					pts = pts.filter((_, i) => i % k === 0 || i === pts.length - 1);
				}
				if (lastFix && (!pts.length || lastFix.t - pts[pts.length - 1][0] > 2000)) pts.push([lastFix.t, +lastFix.lat.toFixed(6), +lastFix.lon.toFixed(6)]);
				return json(res, 200, pts);
			}
			if (req.method === 'DELETE') {
				await trk.clear();
				dayStatCache.clear();
				lastPt = null;
				return json(res, 200, { ok: true });
			}
		}

		if (what === 'coral') {
			const dir = path.join(DATA, 'coral');
			if (!a1 && req.method === 'GET') {
				const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.geojson'));
				const list = [];
				for (const f of files) list.push({ name: f.replace(/\.geojson$/, ''), bytes: (await fs.stat(path.join(dir, f))).size });
				return json(res, 200, list);
			}
			const name = (a1 ?? '').replace(/\.geojson$/, '');
			if (!CORAL_NAME.test(name)) return json(res, 400, { error: 'bad name' });
			const file = path.join(dir, name + '.geojson');
			if (req.method === 'GET') {
				try {
					await fs.access(file);
				} catch {
					return json(res, 404, { error: 'not found' });
				}
				res.writeHead(200, { 'Content-Type': 'application/geo+json', 'Cache-Control': 'no-cache' });
				return createReadStream(file).pipe(res);
			}
			if (req.method === 'PUT') {
				const buf = await body(req, 300e6);
				// JSON.parse einer 300-MB-Datei braucht > 1 GB RAM (Pi: 1,8 GB) → nur Kopf prüfen und Features zählen
				if (buf[0] !== 0x7b || !buf.subarray(0, 4096).toString().includes('"FeatureCollection"')) return json(res, 400, { error: 'not a GeoJSON FeatureCollection' });
				let features = 0;
				for (let i = buf.indexOf('"Feature"'); i >= 0; i = buf.indexOf('"Feature"', i + 9)) features++;
				await fs.writeFile(file + '.tmp', buf);
				await fs.rename(file + '.tmp', file);
				return json(res, 200, { name, features });
			}
			if (req.method === 'DELETE') {
				await fs.rm(file, { force: true });
				return json(res, 200, { ok: true });
			}
		}

		if (what === 'meta' && req.method === 'GET') {
			// /tiles/api/meta?ids=esri,eox&lat=..&lon=..&z=..
			const lat = Number(u.searchParams.get('lat'));
			const lon = Number(u.searchParams.get('lon'));
			const z = Math.round(Number(u.searchParams.get('z') ?? 14));
			if (!Number.isFinite(lat) || !Number.isFinite(lon)) return json(res, 400, { error: 'bad position' });
			const ids = (u.searchParams.get('ids') ?? '').split(',').filter((x) => byId(x)).slice(0, 12);
			const out = await Promise.all(ids.map((id) => imageryMeta(id, lat, lon, z)));
			return json(res, 200, out.filter(Boolean));
		}

		// Küstenlinie weltweit, grob (Natural Earth 10m, gemeinfrei; einmalig nach DATA kopiert)
		if (what === 'coast' && a1 === 'ne' && req.method === 'GET') {
			const buf = await fs.readFile(path.join(DATA, 'coast-ne10.json')).catch(() => null);
			if (!buf) return json(res, 404, { error: 'coast-ne10.json missing on the Pi' });
			res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=2592000' });
			return res.end(buf);
		}

		if ((what === 'anchorages' || what === 'coast') && req.method === 'GET') {
			// /tiles/api/anchorages|coast/<lat>/<lon> = 1°-Zelle (SW-Ecke, ganzzahlig)
			const la = Number(a1), lo = Number(a2);
			if (!Number.isInteger(la) || !Number.isInteger(lo) || la < -90 || la > 89 || lo < -180 || lo > 179) return json(res, 400, { error: 'bad cell' });
			try {
				// Overpass ist oft langsam: nach 20 s „pending“ antworten, der Pi lädt im Hintergrund weiter (nginx wartet nicht ewig)
				const job = (what === 'coast' ? coast : anch).get(la, lo);
				job.catch(() => {});
				const r = await Promise.race([job, new Promise((ok) => setTimeout(() => ok(null), 20e3))]);
				return json(res, 200, r ?? { pending: true });
			} catch (e) {
				return json(res, 502, { error: String(e.message ?? e) });
			}
		}

		// Wachplaner: nur die Radar-App ändert (PUT, ganzes Dokument mit rev); MFD/Node-RED lesen /watch/now
		if (what === 'watchplan') {
			if (req.method === 'GET') return json(res, 200, await readJson('watchplan.json', null));
			if (req.method === 'PUT') {
				const d = cleanWatch(JSON.parse((await body(req, 2e5)).toString() || '{}'));
				if (typeof d === 'string') return json(res, 400, { error: d });
				// rev-Vergleich und Schreiben ohne Lücke, sonst gewinnen zwei gleichzeitige Geräte beide
				return locked('watchplan.json', async () => {
					const cur = await readJson('watchplan.json', null);
					if (cur && d.rev !== cur.rev) return json(res, 409, { error: 'plan was changed on another device', plan: cur });
					d.rev = (cur?.rev ?? 0) + 1;
					await writeJson('watchplan.json', d);
					return json(res, 200, d);
				});
			}
		}
		if (what === 'watch' && a1 === 'now' && req.method === 'GET') {
			const cur = await readJson('watchplan.json', null);
			const t = Date.now(); // list: Kalender auf dem Mini Dash (gestern bis +3 Tage, Ortszeit rechnet Node-RED)
			return json(res, 200, cur ? { ...watchNow(cur, t), list: watchList(cur, t - 864e5, t + 3 * 864e5) } : { on: false });
		}

		if (what === 'pw') {
			// PredictWind: PUT /pw/upload/<datei> (roh, X-Sync-Host, X-Sync-Auto), POST /pw/report {host, error}, GET /pw/status
			try {
				if (a1 === 'upload' && req.method === 'PUT') {
					const name = decodeURIComponent(a2 ?? '');
					await pw.upload(name, await body(req, 60e6), req.headers['x-sync-host'], req.headers['x-sync-auto'] === '1');
					return json(res, 200, { ok: true });
				}
				if (a1 === 'report' && req.method === 'POST') {
					const r = JSON.parse((await body(req, 1e4)).toString() || '{}');
					await pw.report(r.host, r.error);
					return json(res, 200, { ok: true });
				}
				if (a1 === 'status' && req.method === 'GET') return json(res, 200, await pw.status());
				// Ordner neu einlesen (Taste „Aktualisieren“) und löschen: DELETE /pw/all bzw. /pw/model/<id>
				if (a1 === 'scan' && req.method === 'POST') {
					await pw.scan();
					return json(res, 200, await pw.status());
				}
				if (req.method === 'DELETE' && (a1 === 'all' || (a1 === 'model' && /^pw_[\w-]{1,80}$/.test(a2 ?? '')))) {
					return json(res, 200, { deleted: await pw.remove(a1 === 'all' ? 'all' : a2) });
				}
			} catch (e) {
				return json(res, e.code === 'name' ? 400 : 500, { error: String(e.message ?? e) });
			}
		}

		if (what === 'nav') {
			// aktive Navigation (Route + Ziel-Wegpunkt oder „Gehe zu“) – für alle Geräte gleich
			if (req.method === 'GET') return json(res, 200, await readJson('nav.json', { route: null, leg: 1, goto: null }));
			if (req.method === 'PUT') {
				const b = JSON.parse((await body(req, 1e4)).toString() || '{}');
				const g = b.goto;
				const okGoto = g == null || (Number.isFinite(g.lat) && Math.abs(g.lat) <= 90 && Number.isFinite(g.lon) && Math.abs(g.lon) <= 180);
				const okArrive = b.arrive == null || (Number.isFinite(b.arrive) && b.arrive >= 10 && b.arrive <= 10000);
				if (!(b.route == null || (typeof b.route === 'string' && b.route.length <= 40)) || !Number.isInteger(b.leg) || b.leg < 1 || b.leg > 9999 || !okGoto || !okArrive) return json(res, 400, { error: 'bad nav state' });
				// arrive = Ankunftskreis (m) des Geräts, das zuletzt gestartet/geändert hat; der Pi schaltet danach weiter
				const s = { route: b.route ?? null, leg: b.leg, goto: g ? { lat: g.lat, lon: g.lon, name: String(g.name ?? '').slice(0, 60) } : null, arrive: b.arrive ?? 185 };
				await locked('nav.json', () => writeJson('nav.json', s));
				return json(res, 200, s);
			}
		}
		if (what === 'presets') {
			// Layer-Presets der App (für alle Geräte gleich); die laufende Kartenauswahl bleibt pro Gerät
			if (req.method === 'GET') return json(res, 200, await readJson('presets.json', []));
			if (req.method === 'PUT') {
				const list = JSON.parse((await body(req, 1e6)).toString() || '[]');
				const ok = Array.isArray(list) && list.length <= 100 && list.every((p) => typeof p?.name === 'string' && p.name.length && p.name.length <= 60 && Array.isArray(p.cfg?.layers));
				if (!ok) return json(res, 400, { error: 'invalid presets' });
				await writeJson('presets.json', list);
				return json(res, 200, { ok: true });
			}
		}
		// Sicherung der Geräte-Einstellungen (Anzeige, Alarme, Kartenauswahl) unter einem Gerätenamen
		// Einstellungen je Gerät (Karten-Boxen): GET/PUT /devprefs/<geräte-id>
		if (what === 'devprefs') {
			if (!DEV_ID.test(a1 ?? '')) return json(res, 400, { error: 'invalid device id' });
			const all = await readJson('devprefs.json', {});
			if (req.method === 'GET') return json(res, 200, all[a1] ? cleanPrefs(all[a1]) : null);
			if (req.method === 'PUT') {
				if (!all[a1] && Object.keys(all).length >= MAX_DEVICES) return json(res, 400, { error: 'too many devices' });
				all[a1] = { ...cleanPrefs(JSON.parse(String(await body(req, 2e4)))), at: Date.now() };
				await writeJson('devprefs.json', all);
				return json(res, 200, { ok: true });
			}
		}
		if (what === 'devbackup') {
			const all = await readJson('devbackup.json', {});
			const dn = a1 == null ? null : decodeURIComponent(a1);
			if (req.method === 'GET' && dn == null) return json(res, 200, Object.entries(all).map(([name, b]) => ({ name, at: b.at })));
			if (!DEV_NAME.test(dn ?? '')) return json(res, 400, { error: 'invalid device name' });
			if (req.method === 'GET') return all[dn] ? json(res, 200, all[dn]) : json(res, 404, { error: 'no backup' });
			if (req.method === 'DELETE') {
				delete all[dn];
				await writeJson('devbackup.json', all);
				return json(res, 200, { ok: true });
			}
			if (req.method === 'PUT') {
				const b = JSON.parse(String(await body(req, 1e6)));
				const obj = (v) => typeof v === 'string' && v.length < 5e5 && JSON.parse(v) && typeof JSON.parse(v) === 'object';
				if (!obj(b?.settings) || (b.chart != null && !obj(b.chart))) return json(res, 400, { error: 'invalid backup' });
				if (!all[dn] && Object.keys(all).length >= 30) return json(res, 400, { error: 'too many devices' });
				all[dn] = { at: Date.now(), settings: b.settings, chart: b.chart ?? null };
				await writeJson('devbackup.json', all);
				return json(res, 200, { ok: true, at: all[dn].at });
			}
		}
		if (what === 'plotter') {
			// Plotter im Bordnetz (FTP auf die SD-Karte): GET/PUT Einstellung, GET /test = Ordner auflisten, POST /send {id} = Route als GPX
			const cfg = { ip: '', dir: '', ...(await readJson('plotter.json', {})) };
			if (req.method === 'GET' && !a1) return json(res, 200, cfg);
			if (req.method === 'PUT' && !a1) {
				const c = cleanPlotter(JSON.parse((await body(req, 1e4)).toString() || '{}'));
				if (!c) return json(res, 400, { error: 'invalid IP (only addresses on the boat network) or folder name' });
				await writeJson('plotter.json', c);
				return json(res, 200, c);
			}
			try {
				if (req.method === 'GET' && a1 === 'test') {
					if (!cfg.ip) return json(res, 400, { error: 'no plotter IP set' });
					return json(res, 200, { dirs: await listDirs(cfg.ip) });
				}
				if (req.method === 'POST' && a1 === 'send') {
					const { id } = JSON.parse((await body(req, 1e4)).toString() || '{}');
					const r = (await readJson('routes.json', [])).find((x) => x.id === id);
					if (!r) return json(res, 404, { error: 'unknown route' });
					return json(res, 200, { path: await sendGpx(cfg, gpxName(r.name), toGpx([r])) });
				}
			} catch (e) {
				return json(res, 502, { error: String(e.message ?? e) });
			}
		}

		if (what === 'routes') {
			// Routen für alle Geräte: GET Liste, PUT = eine anlegen/ändern, DELETE /<id>
			if (req.method === 'POST' && a1 === 'plan') {
				// „Route hierhin“: kürzester Weg mit Mindesttiefe und Abstand (CM93, sonst GEBCO; OSM-Küste als Land)
				const q = JSON.parse((await body(req, 1e4)).toString() || '{}');
				const ll = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 85 && Math.abs(p.lon) <= 180;
				if (!ll(q.from) || !ll(q.to)) return json(res, 400, { error: 'from/to missing' });
				const r = await planRoute(q.from, q.to, {
					minDepth: Math.max(0.5, Math.min(50, Number(q.minDepth) || 3)),
					clearM: Math.max(0, Math.min(2000, Number(q.clearM) || 0)),
					airDraft: Math.max(0, Math.min(80, Number(q.airDraft) || 0)),
					cm93: cm93?.store,
					depth,
					coast: coastSeg
				});
				return json(res, r.error ? 422 : 200, r);
			}
			if (req.method === 'GET' && a1 === 'check' && a2) {
				// Sicherheitscheck einer Route: Land, Flachwasser (GEBCO) und fehlende eigene Detailkarten (≥ z14)
				const r = (await readJson('routes.json', [])).find((x) => x.id === a2);
				if (!r) return json(res, 404, { error: 'route not found' });
				const minDepth = Math.max(0, Math.min(50, Number(u.searchParams.get('min') ?? 3) || 0));
				const det = [...charts.providers()].filter((p) => p.maxNativeZoom >= 14).map((p) => ({ id: p.id, b: charts.get(p.id)?.bounds }));
				const hasDetail = (lat, lon) => det.some((c) => (!c.b || (lon >= c.b[0] && lat >= c.b[1] && lon <= c.b[2] && lat <= c.b[3])) && charts.hasTiles(c.id, [lon - 5e-4, lat - 5e-4, lon + 5e-4, lat + 5e-4], 14));
				return json(res, 200, { legs: checkRoute(r.pts, { cells: coastSeg, depth, minDepth, hasDetail }), data: { coast: !!coastSeg, depth: !!depth, charts: det.length }, minDepth });
			}
			if (req.method === 'GET') return json(res, 200, await readJson('routes.json', []));
			if (req.method === 'PUT') {
				const r = cleanRoute(JSON.parse((await body(req, 5e5)).toString() || '{}'));
				if (!r) return json(res, 400, { error: 'bad route' });
				return locked('routes.json', async () => {
					const rest = (await readJson('routes.json', [])).filter((x) => x.id !== r.id);
					if (rest.length >= MAX_ROUTES) return json(res, 400, { error: 'too many routes' });
					await writeJson('routes.json', [...rest, r]);
					return json(res, 200, r);
				});
			}
			if (req.method === 'DELETE' && a1) {
				await locked('routes.json', async () => writeJson('routes.json', (await readJson('routes.json', [])).filter((x) => x.id !== a1)));
				return json(res, 200, { ok: true });
			}
		}

		if (what === 'inventory') {
			// Lagerhaltung: GET ganzes Dokument, PUT /<kind> = einen Eintrag anlegen/ändern, DELETE /<kind>/<id> (nicht, solange benutzt)
			const F = 'inventory.json';
			if (req.method === 'GET') return json(res, 200, loadInv(await readJson(F, null)));
			if (!INV_KINDS.includes(a1)) return json(res, 404, { error: 'unknown kind' });
			const e = req.method === 'PUT' ? JSON.parse((await body(req, 1e5)).toString() || '{}') : null;
			if (req.method === 'PUT' && a2 === 'order') {
				return locked(F, async () => {
					const doc = loadInv(await readJson(F, null));
					const err = invReorder(doc, a1, e);
					if (err) return json(res, 400, { error: err });
					await writeJson(F, doc);
					return json(res, 200, { ok: true });
				});
			}
			if (req.method === 'PUT' || (req.method === 'DELETE' && a2)) {
				return locked(F, async () => {
					const doc = loadInv(await readJson(F, null));
					const c = e ? invClean(a1, e, doc) : null;
					if (typeof c === 'string') return json(res, 400, { error: c });
					const err = c ? invUpsert(doc, a1, c) : invRemove(doc, a1, a2);
					if (err) return json(res, 400, { error: err });
					await writeJson(F, doc);
					return json(res, 200, c ?? { ok: true });
				});
			}
		}

		if (what === 'myanchorages') {
			// eigene Ankerplätze: GET Liste, PUT = einen anlegen/ändern, DELETE /<id>
			const F = 'my-anchorages.json';
			if (req.method === 'GET') return json(res, 200, await readJson(F, []));
			if (req.method === 'PUT') {
				const a = cleanOwn(JSON.parse((await body(req, 1e5)).toString() || '{}'));
				if (!a) return json(res, 400, { error: 'bad anchorage' });
				await locked(F, async () => writeJson(F, [...(await readJson(F, [])).filter((x) => x.id !== a.id), a]));
				return json(res, 200, a);
			}
			if (req.method === 'DELETE' && a1) {
				await locked(F, async () => writeJson(F, (await readJson(F, [])).filter((x) => x.id !== a1)));
				// Besuche des gelöschten Platzes mit löschen (der laufende bleibt, sonst würde er sofort neu angelegt)
				alog.visits = alog.visits.filter((v) => v.anch !== a1 || v.to == null);
				await saveAlog(true);
				return json(res, 200, { ok: true });
			}
		}

		if (what === 'anchorlog') {
			// Ankerplatz-Logbuch: GET alle Besuche, PUT /<visit> = Notiz (Besuch oder Boot), DELETE /<visit>
			if (req.method === 'GET') return json(res, 200, { visits: alog.visits, profiles: alog.profiles ?? {}, notices: alog.notices ?? [] });
			if (req.method === 'PUT' && a1 === 'boat' && a2) {
				const p = editProfile(alog, a2, JSON.parse((await body(req, 1e5)).toString() || '{}'));
				if (!p) return json(res, 400, { error: 'bad mmsi or link' });
				await saveAlog(true);
				return json(res, 200, p);
			}
			if (req.method === 'PUT' && a1 === 'notice' && a2) {
				if (!ackNotice(alog, a2)) return json(res, 404, { error: 'unknown notice' });
				await saveAlog(true);
				return json(res, 200, { ok: true });
			}
			if (req.method === 'PUT' && a1) {
				const v = editVisit(alog, a1, JSON.parse((await body(req, 1e5)).toString() || '{}'));
				if (!v) return json(res, 404, { error: 'unknown visit' });
				await saveAlog(true);
				return json(res, 200, v);
			}
			if (req.method === 'DELETE' && a1) {
				alog.visits = alog.visits.filter((v) => v.id !== a1 || v.to == null);
				await saveAlog(true);
				return json(res, 200, { ok: true });
			}
		}

		if (what === 'wx' && req.method === 'GET') {
			if (a1 === 'models') return json(res, 200, [...(await pw.models().catch(() => [])), ...WX_MODELS]);
			if (a1 === 'usage') return json(res, 200, wx.usage());
			// /tiles/api/wx?model=ecmwf_ifs&lat=..&lon=..&r=100 (Halbseite in sm)
			const m = wxModel(u.searchParams.get('model'));
			const lat = Number(u.searchParams.get('lat'));
			const lon = Number(u.searchParams.get('lon'));
			const r = Number(u.searchParams.get('r') ?? 100);
			const pid = u.searchParams.get('model') ?? '';
			if (pid.startsWith('pw_')) {
				if (!(Math.abs(lat) <= 85) || !(Math.abs(lon) <= 180) || !(r >= 10 && r <= 1600)) return json(res, 400, { error: 'bad request' });
				try {
					return json(res, 200, await pw.get(pid, lat, lon, r));
				} catch (e) {
					return json(res, e.code === 'outside' ? 404 : 502, { error: String(e.message ?? e), code: e.code ?? 'api' });
				}
			}
			if (!m || !(Math.abs(lat) <= 85) || !(Math.abs(lon) <= 180) || !(r >= 10 && r <= 1600)) return json(res, 400, { error: 'bad request' });
			try {
				// Warteschlange (Minutenlimit) kann länger dauern als nginx wartet: nach 20 s „pending“, der Pi lädt weiter
				const job = wx.get(m, lat, lon, r);
				job.catch(() => {});
				const f = await Promise.race([job, new Promise((ok) => setTimeout(() => ok(null), 20e3))]);
				return json(res, 200, f ?? { pending: true, code: 'queued' });
			} catch (e) {
				return json(res, e.code === 'quota' ? 429 : e.code === 'outside' ? 404 : 502, { error: String(e.message ?? e), code: e.code ?? 'api', resetAt: e.resetAt ?? null });
			}
		}

		if (what === 'status' && req.method === 'GET') return json(res, 200, { status, lastPt, lastFix });
		// Bootsprofil + Polare
		if (what === 'boat') {
			if (!a1 && req.method === 'GET') return json(res, 200, boat);
			if (!a1 && req.method === 'PUT') {
				boat = cleanBoat(JSON.parse(String(await body(req, 4e3))), boat);
				await writeJson('boat.json', boat);
				return json(res, 200, boat);
			}
			if (a1 === 'polar' && req.method === 'GET') {
				const txt = await fs.readFile(path.join(DATA, 'polar.txt'), 'utf8').catch(() => null);
				if (txt == null) return json(res, 404, { error: 'no polar' });
				res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
				return res.end(txt);
			}
			if (a1 === 'polar' && req.method === 'PUT') {
				const txt = String(await body(req, 200e3));
				if (!validPolar(txt)) return json(res, 400, { error: 'not a polar table' });
				const tmp = path.join(DATA, `polar.txt.${crypto.randomUUID().slice(0, 8)}.tmp`);
				await fs.writeFile(tmp, txt);
				await fs.rename(tmp, path.join(DATA, 'polar.txt'));
				return json(res, 200, { ok: true });
			}
			if (a1 === 'polar' && req.method === 'DELETE') {
				await fs.rm(path.join(DATA, 'polar.txt'), { force: true });
				return json(res, 200, { ok: true });
			}
		}
		if (what === 'anomaly' && req.method === 'GET') return json(res, 200, { alerts: anomList(anom), learn: anomLearning(anom, Date.now()), flow: cleanFlow(anom.flow) });
		if (what === 'anomaly' && a1 === 'flow' && req.method === 'PUT') {
			anom.flow = cleanFlow(JSON.parse(String(await body(req, 1e3))));
			await writeJson('anomaly.json', anom);
			return json(res, 200, anom.flow);
		}

		// Gezeiten am Schiffsort (oder ?lat&lon): Open-Meteo-Meerespegel, je 0,1°-Zelle 6 h zwischengespeichert
		if (what === 'tide' && req.method === 'GET') {
			const lat = Number(u.searchParams.get('lat') ?? lastFix?.lat), lon = Number(u.searchParams.get('lon') ?? lastFix?.lon);
			if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return json(res, 400, { error: 'no position' });
			const key = `${lat.toFixed(1)},${lon.toFixed(1)}`;
			const c = tideCache.get(key);
			if (c && Date.now() - c.at < 6 * 3600e3) return json(res, 200, c.v);
			// shortcut: zählt nicht zum Open-Meteo-Zähler der Wettermodelle (1 Abruf je Zelle und 6 h), bei Bedarf über wxStore führen
			const j = await getJson(tideUrl(lat, lon));
			const v = j && tideConvert(j);
			if (!v) return json(res, 502, { error: j?.reason ?? 'no tide data' });
			tideCache.set(key, { at: Date.now(), v });
			return json(res, 200, v);
		}

		// Übersichtskarte eines Seegebiets: /tiles/api/seawarn/map?area=BOOT (SVG, Küste offline, Boot aus lastFix)
		if (what === 'seawarn' && a1 === 'map' && req.method === 'GET') {
			const name = u.searchParams.get('area') ?? '', box = AREAS[name];
			if (!box) return json(res, 404, { error: 'unknown sea area' });
			res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=300' });
			return res.end(seaMapSvg(coastSeg, box, lastFix, name));
		}

		// Offizielle Seewetter-Warnungen (WMO/GMDSS) für die METAREA am Schiffsort (oder ?lat&lon), je METAREA 30 min zwischengespeichert
		if (what === 'seawarn' && req.method === 'GET') {
			const lat = Number(u.searchParams.get('lat') ?? lastFix?.lat), lon = Number(u.searchParams.get('lon') ?? lastFix?.lon);
			if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return json(res, 400, { error: 'no position' });
			const area = metareaFor(lat, lon);
			if (!area) return json(res, 200, { metarea: null, parts: [] });
			let c = seaCache.get(area);
			if (!c || Date.now() - c.at > 30 * 60e3) {
				const j = await getJson(wwmiwsUrl(area));
				if (j?.bulletin) seaCache.set(area, (c = { at: Date.now(), date: j.date ?? null, parts: parseBulletins(j) }));
				else if (!c) return json(res, 502, { error: 'WMO warning service not reachable' });
			}
			return json(res, 200, { metarea: area, at: c.at, date: c.date, parts: forPosition(c.parts, lat, lon) });
		}

		// Logbuch: GET ?from&to (ms), POST {txt, by} = Notiz (mit aktuellen Messwerten), DELETE /log/<t> = Notiz löschen
		// Logbuch (gleicher Datenfeed wie die Pro-App, Zeilen im Format von log_entries / log_trips):
		// GET ?from&to[&all=1] Einträge ohne Trackpunkte (all: mit), GET search?q, POST {txt, by} Notiz,
		// PATCH entry/<id> / DELETE entry/<id>, GET trips, GET trip/<id>, PATCH trips/<id>, DELETE trips/<id>
		if (what === 'log') {
			const allTrips = async () => [...(vst.trip ? [tripOut(vst.trip, true)] : []), ...(await readJson('trips.json', []))];
			const saveVst = () => writeJson('logvoyage.json', vst);
			if (req.method === 'GET' && !a1) {
				const to = Number(u.searchParams.get('to')) || Date.now() + 60e3;
				const from = Number(u.searchParams.get('from')) || to - 86400e3;
				if (to - from > 400 * 86400e3) return json(res, 400, { error: 'range max 400 days' });
				const all = u.searchParams.get('all') === '1';
				return json(res, 200, (await book.read(from, to)).filter((e) => all || e.k !== 'p').map(toRow));
			}
			if (req.method === 'GET' && a1 === 'search') {
				const q = String(u.searchParams.get('q') ?? '').trim().toLowerCase();
				if (q.length < 2) return json(res, 200, []);
				const hit = (e) => [e.txt, e.sails, e.by].some((v) => v && String(v).toLowerCase().includes(q));
				return json(res, 200, (await book.read(-Infinity, Infinity)).filter(hit).slice(-500).map(toRow));
			}
			if (req.method === 'GET' && a1 === 'trips') return json(res, 200, await allTrips());
			if (req.method === 'GET' && a1 === 'trip' && a2) {
				const tr = (await allTrips()).find((x) => x.id === a2);
				return tr ? json(res, 200, (await tripEntries(book, tr)).map(toRow)) : json(res, 404, { error: 'unknown trip' });
			}
			if (req.method === 'POST' && !a1) {
				const { txt, by } = JSON.parse(String(await body(req, 4e3)));
				const t = String(txt ?? '').trim().slice(0, 500);
				if (!t) return json(res, 400, { error: 'txt required' });
				return json(res, 200, toRow(await logEntry('n', t, String(by ?? '').trim().slice(0, 40))));
			}
			if (a1 === 'entry' && a2 && (req.method === 'PATCH' || req.method === 'DELETE')) {
				if (req.method === 'DELETE') {
					const gone = await book.remove([a2]);
					if (!gone.length) return json(res, 404, {});
					markDeleted(vst, 'e', a2);
					await saveVst();
					return json(res, 200, {});
				}
				const patch = cleanEdit(JSON.parse(String(await body(req, 8e3))), ENTRY_EDIT);
				if (!patch) return json(res, 400, { error: 'invalid fields' });
				const cur = (await book.read(-Infinity, Infinity)).find((e) => e.id === a2);
				if (!cur) return json(res, 404, {});
				const e = patchEntry(cur, patch, Date.now());
				await book.upsert([e]);
				markDirty(vst, 'e', a2, e.u);
				await saveVst();
				return json(res, 200, toRow(e));
			}
			if (a1 === 'trips' && a2 && (req.method === 'PATCH' || req.method === 'DELETE')) {
				if (req.method === 'DELETE') {
					await locked('trips.json', async () => writeJson('trips.json', mergeTrips(await readJson('trips.json', []), [], [a2])));
					await book.removeTrip(a2);
					if (vst.trip?.id === a2) Object.assign(vst, { moving: false, trip: null, pend: [], slow: null, lastPt: null });
					vst.done = (vst.done ?? []).filter((t) => t.id !== a2);
					markDeleted(vst, 't', a2);
					await saveVst();
					return json(res, 200, {});
				}
				const patch = cleanEdit(JSON.parse(String(await body(req, 8e3))), TRIP_EDIT);
				if (!patch) return json(res, 400, { error: 'invalid fields' });
				let found = false;
				if (vst.trip?.id === a2) (Object.assign(vst.trip, patch), (found = true));
				await locked('trips.json', async () => {
					const list = await readJson('trips.json', []), tr = list.find((t) => t.id === a2);
					if (tr) (Object.assign(tr, patch), (found = true), await writeJson('trips.json', list));
				});
				if (!found) return json(res, 404, {});
				markDirty(vst, 't', a2);
				await saveVst();
				return json(res, 200, (await allTrips()).find((t) => t.id === a2));
			}
		}

		// Starlink-Erinnerung: Zustand lesen, quittieren; dist?lat&lon nur zum Prüfen des Küstenabstands
		if (what === 'starlink') {
			if (req.method === 'GET' && a1 === 'usage') {
				// netacct.json schreibt suki-netacct (root): Internet-Verkehr des Pi je Dienst und Tailscale-Gerät
				const acct = await readJson('netacct.json', { days: {} });
				return json(res, 200, { ...slLive, days: slUse.days, acct: acct.days, dishAcct: slUse.withAcct ?? {}, dns: await readJson('dnsstats.json', null) });
			}
			if (req.method === 'GET' && a1 === 'dist') {
				const lat = Number(u.searchParams.get('lat')), lon = Number(u.searchParams.get('lon'));
				if (!coastSeg || !Number.isFinite(lat) || !Number.isFinite(lon)) return json(res, 400, { error: 'lat, lon and coast data required' });
				const d = nearestCoast(coastSeg, { lat, lon });
				return json(res, 200, { nm: Number.isFinite(d) ? Math.round((d / 1852) * 100) / 100 : null, source: coastSeg.source });
			}
			if (req.method === 'GET') return json(res, 200, { ...slst, landData: !!coastSeg, ...cleanStarlink(slst.cfg) });
			if (req.method === 'PUT' && a1 === 'cfg') {
				slst.cfg = cleanStarlink(JSON.parse(String(await body(req, 1e3))));
				await writeJson('starlink.json', slst);
				return json(res, 200, slst.cfg);
			}
			if (req.method === 'POST' && a1 === 'ack') {
				await starlinkAckNow();
				return json(res, 200, slst);
			}
		}

		// Küstenwache: Ergebnis lesen, Einstellungen, „Ansteuerung“ (Korridor stumm), Datenstand + Aktualisieren
		// Eigene Karten: Ordnerbaum, Upload (Datei roh im Body), Ordner anlegen, umbenennen/verschieben, löschen
		if (what === 'charts') {
			const q = (k) => safeRel(u.searchParams.get(k));
			// Offline-Karten mit Daten im Ausschnitt (für die Kartenleiste unten auf der Karte)
			if (req.method === 'GET' && a1 === 'inview') {
				const bb = (u.searchParams.get('bbox') ?? '').split(',').map(Number);
				const z = Math.max(0, Math.min(22, parseInt(u.searchParams.get('z'), 10) || 10));
				if (bb.length !== 4 || !bb.every(Number.isFinite)) return json(res, 400, { error: 'bbox=w,s,e,n' });
				const ids = userProv.filter((p) => p.type === 'user' && charts.hasTiles(p.id, bb, z)).map((p) => p.id);
				if (cm93 && (await cm93.store.hasData(bb, z))) ids.push('cm93');
				for (const p of PROVIDERS) if (p.chart && keyOf(p) && overlapsBounds(p.bounds, bb)) ids.push(p.id); // Online-Seekarten (LINZ) mit Schlüssel
				return json(res, 200, { ids });
			}
			if (req.method === 'GET') {
				const sf = await fs.statfs(charts.root);
				return json(res, 200, { tree: await rescanCharts(), free: sf.bavail * sf.bsize, total: sf.blocks * sf.bsize, jobs: charts.jobList() });
			}
			if (req.method === 'PUT' && a1 === 'file') {
				const rel = q('path');
				const conv = !!rel && CONVERT_EXT.test(rel);
				if (!rel || !(conv || CHART_EXT.test(rel))) return json(res, 400, { error: 'only .mbtiles, .kap, .tif/.tiff or .zip files' });
				const len = Number(req.headers['content-length']) || 0;
				const sf = await fs.statfs(charts.root);
				if (len > sf.bavail * sf.bsize - 2e9) return json(res, 507, { error: 'not enough free space on the Pi' });
				if (conv) {
					// roh in den Arbeitsordner, dann im Hintergrund per GDAL umwandeln
					const dir = await charts.inbox();
					const src = path.join(dir, path.basename(rel));
					try {
						await pipeline(req, createWriteStream(src));
					} catch (e) {
						await fs.rm(dir, { recursive: true, force: true });
						return json(res, 500, { error: String(e.message ?? e).slice(0, 200) });
					}
					charts.enqueue(dir, src, path.dirname(rel) === '.' ? '' : path.dirname(rel));
					return json(res, 202, { ok: true, converting: true, jobs: charts.jobList() });
				}
				const dst = charts.abs(rel);
				await fs.mkdir(path.dirname(dst), { recursive: true });
				const tmp = path.join(path.dirname(dst), `.upload-${crypto.randomUUID()}`);
				try {
					await pipeline(req, createWriteStream(tmp));
					const fh = await fs.open(tmp);
					const head = Buffer.alloc(16);
					await fh.read(head, 0, 16, 0);
					await fh.close();
					if (head.toString('latin1') !== 'SQLite format 3\0') throw Object.assign(new Error('not an MBTiles (SQLite) file'), { code: 400 });
					charts.close(rel);
					await fs.rename(tmp, dst);
				} catch (e) {
					await fs.rm(tmp, { force: true });
					return json(res, e.code === 400 ? 400 : 500, { error: String(e.message ?? e).slice(0, 200) });
				}
				const tree = await rescanCharts();
				return json(res, 200, { ok: true, chart: tree.find((x) => x.path === rel)?.chart ?? null });
			}
			if (req.method === 'POST' && (a1 === 'mkdir' || a1 === 'rename')) {
				const b = JSON.parse((await body(req, 1e4)).toString() || '{}');
				if (a1 === 'mkdir') {
					const rel = safeRel(b.path);
					if (!rel) return json(res, 400, { error: 'invalid folder name' });
					await fs.mkdir(charts.abs(rel), { recursive: true });
				} else {
					const from = safeRel(b.from), to = safeRel(b.to);
					if (!from || !to || to === from || to.startsWith(from + '/')) return json(res, 400, { error: 'invalid name' });
					// Karte aus gleichnamigem Ordner eine Ebene hoch (X.mbtiles/X.mbtiles → X.mbtiles): Ordner muss danach leer sein und verschwindet
					if (!(await fs.stat(charts.abs(from)).catch(() => null))) return json(res, 404, { error: `“${from}” no longer exists – the list was out of date` });
					const up = path.dirname(from) === to;
					if (!up && (await fs.stat(charts.abs(to)).catch(() => null))) return json(res, 409, { error: 'name already exists' });
					charts.close(from);
					if (up) {
						const tmp = path.join(path.dirname(charts.abs(to)), `.mv-${process.pid}-${Date.now()}`);
						await fs.rename(charts.abs(from), tmp);
						try {
							await fs.rmdir(charts.abs(to));
						} catch {
							await fs.rename(tmp, charts.abs(from));
							return json(res, 409, { error: `folder “${to}” is not empty – move the other files first` });
						}
						await fs.rename(tmp, charts.abs(to));
					} else {
						await fs.mkdir(path.dirname(charts.abs(to)), { recursive: true });
						await fs.rename(charts.abs(from), charts.abs(to));
					}
				}
				return json(res, 200, { tree: await rescanCharts() });
			}
			if (req.method === 'DELETE') {
				const rel = q('path');
				if (!rel) return json(res, 400, { error: 'invalid path' });
				charts.close(rel);
				await fs.rm(charts.abs(rel), { recursive: true });
				return json(res, 200, { tree: await rescanCharts() });
			}
		}

		if (what === 'coastwatch') {
			if (req.method === 'GET' && !a1) return json(res, 200, cw);
			if (req.method === 'PUT' && a1 === 'cfg') {
				coastCfg = coastCfgClean(JSON.parse(String(await body(req, 4e3))));
				await writeJson('coastwatch.json', coastCfg);
				coastTick().catch(() => {});
				return json(res, 200, coastCfg);
			}
			if (req.method === 'POST' && a1 === 'snooze') {
				const { min } = JSON.parse(String(await body(req, 1e3)));
				coastSnooze = Number(min) > 0 ? Date.now() + Math.min(120, Number(min)) * 60e3 : 0;
				coastTick().catch(() => {});
				return json(res, 200, { snoozeUntil: coastSnooze });
			}
		}
		if (what === 'coastdata') {
			if (req.method === 'GET') return json(res, 200, await coastStatus());
			if (req.method === 'POST' && a1 === 'update') return json(res, coastUpdate() ? 200 : 409, await coastStatus());
		}

		// AIS-Weiterleitung an MarineTraffic & Co.: off | own | all – das SignalK-Plugin suki-ais-own liest aisfwd.json alle 30 s
		if (what === 'usage') {
			if (!a1 && req.method === 'GET') return json(res, 200, usageView(usage, usageTz));
			if (a1 === 'reset' && req.method === 'POST') {
				const { key } = JSON.parse(String(await body(req, 1e3)) || '{}');
				if (!usageReset(usage, key)) return json(res, 400, { error: 'unknown key' });
				await writeJson('usage.json', usage);
				return json(res, 200, usageView(usage, usageTz));
			}
			if (a1 === 'year' && req.method === 'DELETE') {
				const { year, key } = JSON.parse(String(await body(req, 1e3)) || '{}');
				if (!usageDeleteYear(usage, String(year), key)) return json(res, 404, { error: 'no such yearly value' });
				await writeJson('usage.json', usage);
				return json(res, 200, usageView(usage, usageTz));
			}
		}

		// Komplett-Sicherung als Download / Wiederherstellung aus einer solchen Datei (danach Neustart, siehe oben)
		if (what === 'backup' && req.method === 'POST') {
			if (!a1) {
				const { client } = JSON.parse(String(await body(req, 5e6)) || '{}');
				const { gz, count, skipped } = await createBackup(BACKUP_ROOTS, client && typeof client === 'object' ? client : {});
				const day = new Date().toISOString().slice(0, 10);
				res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="suki-backup-${day}.json.gz"`, 'X-Backup-Files': String(count), 'X-Backup-Skipped': skipped.join(',').slice(0, 2000), 'Cache-Control': 'no-store' });
				return res.end(gz);
			}
			if (a1 === 'restore') {
				const b = await readBackup(await body(req, 300e6), BACKUP_ROOTS).catch(() => null);
				if (!b?.files.length) return json(res, 400, { error: 'not a backup file' });
				// Sicherheitskopie des jetzigen Stands auf dem Pi (die letzten 3 bleiben)
				const dir = path.join(DATA, 'backups');
				await fs.mkdir(dir, { recursive: true });
				await fs.writeFile(path.join(dir, `pre-restore-${Date.now()}.json.gz`), (await createBackup(BACKUP_ROOTS)).gz);
				for (const f of (await fs.readdir(dir)).filter((n) => n.startsWith('pre-restore-')).sort().slice(0, -3)) await fs.rm(path.join(dir, f), { force: true });
				await stageRestore(b.files, RESTORE_DIR);
				json(res, 200, { ok: true, files: b.files.length, created: b.created, client: b.client });
				setTimeout(() => process.exit(0), 1000); // systemd startet neu → applyStaged
				return;
			}
		}

		// Shelly im Bord-LAN: Liste mit Schaltzustand, schalten, neu suchen
		if (what === 'shelly') {
			res.setHeader('Access-Control-Allow-Origin', '*'); // Pro-App (andere Origin, per Tailscale-HTTPS)
			if (!shelly) return json(res, 503, { error: 'no LAN address' });
			if (!a1 && req.method === 'GET') return json(res, 200, await shelly.list());
			if (a1 === 'scan' && req.method === 'POST') return json(res, 200, await shelly.scan());
			if (!a1 && req.method === 'POST') {
				const { id, on } = JSON.parse(String(await body(req, 1e3)) || '{}');
				const ok = await shelly.set(id, on);
				return json(res, ok === null ? 400 : ok ? 200 : 502, { ok: !!ok });
			}
		}

		if (what === 'aisfwd') {
			if (req.method === 'GET') return json(res, 200, { mode: 'all', ...(await readJson('aisfwd.json', {})) });
			if (req.method === 'PUT') {
				const { mode } = JSON.parse(String(await body(req, 1e3)));
				if (!['off', 'own', 'all'].includes(mode)) return json(res, 400, { error: 'mode must be off, own or all' });
				await writeJson('aisfwd.json', { mode, at: Date.now() });
				return json(res, 200, { mode });
			}
		}

		// Steuerstand-Taster (Dienst suki-button, gleicher Benutzer): Status lesen, Anlernen auslösen, Taster entfernen
		if (what === 'button') {
			const dir = path.join(process.env.HOME ?? '/home/admin', 'suki-button');
			const rd = (f, d) => fs.readFile(path.join(dir, f), 'utf8').then(JSON.parse, () => d);
			if (req.method === 'GET') {
				const st = await rd('status.json', null);
				return json(res, 200, { ...(st ?? {}), alive: !!st && Date.now() - st.at < 90e3, macs: (await rd('config.json', {})).macs ?? [] });
			}
			if (req.method === 'POST' && a1 === 'learn') {
				await fs.mkdir(dir, { recursive: true });
				const until = Date.now() + 60e3;
				await fs.writeFile(path.join(dir, 'learn'), String(until));
				return json(res, 200, { ok: true, until });
			}
			if (req.method === 'POST' && a1 === 'forget') {
				const { mac } = JSON.parse(String(await body(req, 1e3)));
				const cfg = await rd('config.json', {});
				cfg.macs = mac === 'all' ? [] : (cfg.macs ?? []).filter((m) => m !== mac);
				const p = path.join(dir, 'config.json');
				await fs.writeFile(`${p}.tmp`, JSON.stringify(cfg, null, 2));
				await fs.rename(`${p}.tmp`, p);
				return json(res, 200, { ok: true, macs: cfg.macs });
			}
		}

		// Herunterfahren (Einstellungen → System): OpenCPN-Pi per SSH-Schlüssel, der dort nur „poweroff“ darf; dieser Pi per sudo
		// Herunterfahren: dieser Pi (signalk), weitere Rechner aus dem Bootsprofil (pi/<i>), alle (all)
		if (what === 'vitals' && req.method === 'GET') return json(res, 200, { self: vitals.self });
		if (what === 'power') {
			if (req.method === 'GET') {
				const pis = await Promise.all(boat.pis.map(async (p, i) => ({ i, name: p.name, host: p.host, up: await reachable(p.host, 22), vitals: vitals.pis[p.host] ?? null })));
				const has = (k) => fs.access(k).then(() => true, () => false);
				return json(res, 200, { pis, self: vitals.self, keyReady: await has(OPENCPN_KEY), rebootReady: await has(REBOOT_KEY) });
			}
			if (req.method === 'POST') {
				const reboot = u.searchParams.get('reboot') === '1'; // ?reboot=1 → neu starten statt ausschalten
				const idx = a1 === 'pi' ? Number(a2) : null;
				const targets = a1 === 'all' ? boat.pis : idx != null && boat.pis[idx] ? [boat.pis[idx]] : a1 === 'signalk' ? [] : null;
				if (!targets) return json(res, 404, { error: 'unknown target' });
				const errs = [];
				for (const p of targets) {
					const r = await powerOffPi(p, reboot ? REBOOT_KEY : OPENCPN_KEY);
					if (!r.ok) errs.push(`${p.name}: ${r.err}`);
				}
				if (a1 !== 'pi' && (a1 === 'signalk' || !errs.length)) setTimeout(() => execFile('sudo', ['-n', '/usr/bin/systemctl', reboot ? 'reboot' : 'poweroff'], () => {}), 1500); // erst antworten
				return errs.length ? json(res, 502, { error: errs.join(' · ') }) : json(res, 200, { ok: true });
			}
		}

		return json(res, 404, { error: 'not found' });
	} catch (e) {
		// kaputtes JSON / falsch kodierter Dateiname vom Client = 400, nicht Serverfehler
		json(res, e.code === 413 ? 413 : e instanceof SyntaxError || e instanceof URIError ? 400 : 500, { error: String(e.message ?? e) });
	}
});

server.requestTimeout = 0; // große Karten-Uploads dauern länger als die 5-min-Vorgabe
server.listen(PORT, '127.0.0.1', () => console.log(`chart-proxy on 127.0.0.1:${PORT}, cache ${CACHE}`));
