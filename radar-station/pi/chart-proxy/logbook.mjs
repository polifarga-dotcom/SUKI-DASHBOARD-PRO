// Logbuch: eine JSONL-Datei je UTC-Monat (YYYY-MM.jsonl). Einträge:
//   k 'h' = stündlicher Eintrag, 'e' = Ereignis (Alarm, Anker, Motor, Wache, MOB), 'n' = Notiz der Crew (src 'pro' = aus der Pro-App),
//   'p' = Trackpunkt einer Fahrt (alle 2 min, mit trip-ID und Strecke dist in sm)
// Messwerte kommen aus SignalK (REST-Baum) und dem Node-RED-State; fehlende Werte bleiben null.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const monthKey = (t) => new Date(t).toISOString().slice(0, 7);
const isMonthFile = (f) => /^\d{4}-\d{2}\.jsonl$/.test(f);
const R2D = 180 / Math.PI;
const MS2KN = 1.943844;
const num = (v, f = 1, d = 1) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * f * 10 ** d) / 10 ** d : null);
const deg = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round((((v * R2D) % 360) + 360) % 360) : null);
/** Bogenmaß → Grad −180…+180 (Windwinkel: negativ = Backbord) */
const sdeg = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(((((v * R2D) % 360) + 540) % 360) - 180) : null);
const kelvin = (v) => (typeof v === 'number' ? v - 273.15 : undefined);
/** Wert eines SignalK-Knotens (direkt oder erste Quelle unter values) */
const val = (n) => (n && typeof n === 'object' ? ('value' in n ? n.value : n.values ? Object.values(n.values)[0]?.value : undefined) : undefined);

/** Messwerte für einen Eintrag aus SignalK-Baum (vessels/self) und Node-RED-State */
export function snapshot(sk, nr) {
	const nav = sk?.navigation ?? {}, env = sk?.environment ?? {};
	const pos = val(nav.position);
	const tws = val(env.wind?.speedTrue) ?? val(env.wind?.speedOverGround);
	return {
		lat: num(pos?.latitude, 1, 5),
		lon: num(pos?.longitude, 1, 5),
		cog: deg(val(nav.courseOverGroundTrue)),
		sog: num(val(nav.speedOverGround), MS2KN),
		hdg: deg(val(nav.headingTrue) ?? (val(nav.headingMagnetic) != null ? val(nav.headingMagnetic) + (val(nav.magneticVariation) ?? 0) : null)),
		tws: num(tws, MS2KN),
		twd: deg(val(env.wind?.directionTrue)),
		aws: num(val(env.wind?.speedApparent), MS2KN) ?? num(nr?.wind?.kn),
		baro: num(val(env.outside?.pressure), 0.01) ?? num(nr?.baro?.hpa),
		depth: num(val(env.depth?.belowTransducer) ?? val(env.depth?.belowKeel) ?? val(env.depth?.belowSurface)),
		eng: num(nr?.engine?.hrs),
		on: typeof nr?.engine?.on === 'boolean' ? nr.engine.on : null,
		awa: sdeg(val(env.wind?.angleApparent)) ?? num(nr?.engine?.awa, 1, 0),
		soc: num(nr?.batt?.soc, 1, 0),
		rpm: num(nr?.engine?.rpm, 1, 0),
		etemp: nr?.engine?.tempLive ? num(nr.engine.temp, 1, 0) : null,
		air: num(kelvin(val(env.outside?.temperature))),
		water: num(kelvin(val(env.water?.temperature)))
	};
}

/** Ereignisse aus zwei aufeinanderfolgenden Node-RED-States (+ Wachwechsel-Text) */
export function events(prev, cur, watchPrev, watchCur) {
	const out = [];
	if (prev && cur) {
		const was = new Set(prev.alarmKeys ?? []);
		for (const k of cur.alarmKeys ?? []) if (!was.has(k) && !k.startsWith('mob_')) out.push(`Alarm: ${k.replace(/_/g, ' ')}`);
		const a0 = prev.anchor?.act, a1 = cur.anchor?.act;
		if (a0 === false && a1 === true) out.push(`Anchor set${cur.anchor?.rad ? ` (radius ${cur.anchor.rad} m)` : ''}`);
		if (a0 === true && a1 === false) out.push('Anchor up');
		const e0 = prev.engine?.on, e1 = cur.engine?.on;
		if (e0 === false && e1 === true) out.push(`Engine on${cur.engine?.hrs != null ? ` (${cur.engine.hrs} h)` : ''}`);
		if (e0 === true && e1 === false) out.push(`Engine off${cur.engine?.hrs != null ? ` (${cur.engine.hrs} h)` : ''}`);
		const m0 = new Set((prev.mob ?? []).map((m) => m.id));
		for (const m of cur.mob ?? []) if (!m0.has(m.id)) out.push(`MAN OVERBOARD ${m.lat?.toFixed?.(5)} ${m.lon?.toFixed?.(5)}${m.by ? ` (${m.by})` : ''}`);
	}
	if (watchCur && watchPrev !== undefined && watchCur !== watchPrev) out.push(`Watch: ${watchCur}`);
	return out;
}

// ── Fahrt-Erkennung (portiert aus Supabase log-position): Start nach 2 min ≥ 1,5 kn (rückdatiert auf den ersten schnellen Moment),
// Ende nach 15 min < 1,5 kn; Fahrtende = letzter Moment ≥ 0,5 kn, der ruhige Schwanz fällt weg. Trackpunkt alle 2 min.
const START_KN = 1.5, CONFIRM_MS = 120e3, STOP_MS = 15 * 60e3, MOVE_KN = 0.5, PT_MS = 120e3;
const distM = (a, b) => Math.hypot((b.lat - a.lat) * 111320, (b.lon - a.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180));
const fixOf = (s) => (s.lat != null && s.lon != null ? { lat: s.lat, lon: s.lon } : null);
const r3 = (v) => Math.round(v * 1000) / 1000;
const newTrip = (id, t0, from, engStart) => ({ id, started_at: t0, from, to: null, ended_at: null, engine_hours_start: engStart ?? null, engine_hours: null, total_nm: 0, sail_nm: 0, motor_nm: 0, sail_time_s: 0, motor_time_s: 0, max_sog_kn: 0, avg_sog_kn: null, sogSum: 0, n: 0 });

/** Trackpunkt zählt zur Fahrt (Strecke, Segel/Motor, Zeiten) */
function keepPt(st, out, p) {
	const tr = st.trip;
	tr.total_nm = r3(tr.total_nm + p.dist);
	tr[p.on ? 'motor_nm' : 'sail_nm'] = r3(tr[p.on ? 'motor_nm' : 'sail_nm'] + p.dist);
	if (st.keptT != null) tr[p.on ? 'motor_time_s' : 'sail_time_s'] += Math.min(Math.round((p.t - st.keptT) / 1000), 7200);
	st.keptT = p.t;
	if (p.sog != null) (tr.sogSum += p.sog), tr.n++;
	tr.avg_sog_kn = tr.n ? Math.round((tr.sogSum / tr.n) * 100) / 100 : null;
	out.pts.push(p);
}
function makePt(st, s, t, fix) {
	const { off, anchor, ...snap } = s; // eslint-disable-line no-unused-vars
	const p = { ...snap, ...fix, t, k: 'p', trip: st.trip.id, dist: st.lastPt ? r3(distM(st.lastPt, fix) / 1852) : 0 };
	st.lastPt = { t, ...fix };
	return p;
}

/**
 * alle 30 s: s = Snapshot + {t, on (Motor an), eng (Motorstunden), off (> 12 sm vom Land), anchor (Ankerwache aktiv)}.
 * Ändert st; liefert { ev: Ereignistexte, pts: Trackpunkte, ended: beendete Fahrt | null }.
 */
export function voyage(st, s, uuid = randomUUID) {
	const out = { ev: [], pts: [], ended: null }, fix = fixOf(s);
	if (st.moving && !st.trip) st.moving = false; // Zustand aus der alten Version (ohne Fahrt-Objekt)
	if (st.moving && s.off && st.lastT && s.t - st.lastT < 120e3) st.offMs = (st.offMs ?? 0) + (s.t - st.lastT);
	st.lastT = s.t;
	if (s.sog == null) return out; // Datenlücke: Zähler bleiben stehen (kein falsches Ende nach Ausfall)
	if (!st.moving) {
		if (s.sog < START_KN || s.anchor || st.auto === false || !fix) return (st.fast = null), out;
		if (st.fast == null || !st.fastFix) Object.assign(st, { fast: s.t, fastFix: fix, fastEng: s.eng ?? null });
		if (s.t - st.fast < CONFIRM_MS) return out;
		Object.assign(st, { moving: true, trip: newTrip(uuid(), st.fast, st.fastFix, st.fastEng ?? s.eng), slow: null, lastMove: s.t, lastMoveFix: fix, offMs: 0, pend: [], lastPt: null, keptT: null });
		keepPt(st, out, makePt(st, s, st.fast, st.fastFix));
		keepPt(st, out, makePt(st, s, s.t, fix));
		st.fast = null;
		out.ev.push('Departed');
		return out;
	}
	const tr = st.trip;
	if (s.sog > tr.max_sog_kn) tr.max_sog_kn = s.sog;
	if (s.sog >= MOVE_KN && fix) {
		Object.assign(st, { lastMove: s.t, lastMoveFix: fix });
		for (const p of st.pend.splice(0)) keepPt(st, out, p);
	}
	if (fix && s.t - (st.lastPt?.t ?? 0) >= PT_MS) {
		const p = makePt(st, s, s.t, fix);
		if (s.sog >= MOVE_KN) keepPt(st, out, p);
		else st.pend.push(p); // erst behalten, wenn danach wieder Fahrt kommt
	}
	st.slow = s.sog < START_KN ? (st.slow ?? s.t) : null;
	if (st.slow == null || s.t - st.slow < STOP_MS) return out;
	Object.assign(tr, { ended_at: st.lastMove, to: st.lastMoveFix, engine_hours: tr.engine_hours_start != null && s.eng != null ? Math.round(Math.max(0, s.eng - tr.engine_hours_start) * 100) / 100 : null });
	const h = (tr.ended_at - tr.started_at) / 3600e3, off = (st.offMs ?? 0) / 3600e3;
	out.ev.push(`Arrived (${tr.total_nm.toFixed(1)} nm in ${h.toFixed(1)} h${off >= 0.1 ? `, ${off.toFixed(1)} h offshore > 12 nm` : ''})`);
	out.ended = tr;
	st.done = [...(st.done ?? []), tr];
	Object.assign(st, { moving: false, trip: null, pend: [], slow: null, lastPt: null, offMs: 0 });
	return out;
}

// ── Abgleich mit Supabase (Edge Function logbook-sync): Pi ist der Recorder, Supabase die gemeinsame Ablage der Pro-App ──
/** feste UUID je Eintrag (aus Zeit, Art, Text): Wiederholen eines Uploads erzeugt keine Dubletten */
export function entryId(e) {
	if (e.id) return e.id;
	const h = createHash('sha1').update(`suki-log:${e.t}:${e.k}:${e.txt ?? ''}`).digest('hex');
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const nul = (v) => (v === undefined ? null : v);
const iso = (t) => (t == null ? null : new Date(t).toISOString());
// Pi-Feld ↔ Spalte in log_entries: ein Datenfeed für Pro- und Radar-App (hdg gibt es nur auf dem Pi)
const COLS = [
	['lat', 'lat'], ['lon', 'lon'], ['cog', 'cog_deg'], ['sog', 'sog_kn'], ['dist', 'distance_nm'], ['tws', 'wind_speed_kn'], ['twd', 'wind_dir_deg'],
	['aws', 'apparent_wind_speed_kn'], ['awa', 'apparent_wind_angle_deg'], ['baro', 'baro_hpa'], ['depth', 'depth_m'], ['air', 'air_temp_c'],
	['water', 'water_temp_c'], ['soc', 'batt_soc'], ['rpm', 'engine_rpm'], ['etemp', 'engine_temp_c'], ['eng', 'engine_hours'], ['wave', 'wave_height_m'],
	['wper', 'wave_period_s'], ['sea', 'sea_state'], ['sails', 'sails'], ['txt', 'notes'], ['by', 'author']
];
export const KINDS = ['p', 'h', 'e', 'n'];
/** Art eines Supabase-Eintrags; alte Zeilen ohne kind: von Hand = Notiz, mit Text = Ereignis, sonst Trackpunkt */
export const kindOf = (r) => (KINDS.includes(r.kind) ? r.kind : r.source === 'manual' ? 'n' : r.notes ? 'e' : 'p');
/** Pi-Eintrag → Zeile in log_entries (auch die Form, die die Logbuch-Ansicht beider Apps bekommt) */
export function toRow(e) {
	const r = { id: entryId(e), trip_id: nul(e.trip), logged_at: iso(e.t), kind: e.k, source: e.k === 'n' ? 'manual' : 'auto', engine_on: !!e.on };
	for (const [p, c] of COLS) r[c] = nul(e[p]);
	if (!r.distance_nm) r.distance_nm = null;
	if (e.u) r.updated_at = iso(e.u);
	return r;
}
/** Zeile aus Supabase → Pi-Eintrag (alle Felder, auch leere: eine in der Pro-App gelöschte Notiz verschwindet auch hier) */
export function fromRow(r) {
	const e = { t: Date.parse(r.logged_at), k: kindOf(r), id: r.id, src: 'pro', trip: r.trip_id ?? null, on: !!r.engine_on };
	for (const [p, c] of COLS) e[p] = r[c] ?? null;
	if (r.updated_at) e.u = Date.parse(r.updated_at);
	return e;
}
// in beiden Apps änderbar (wie in Logbuch-Apps üblich: Text, Segel, Seegang, Wetter von Hand nachtragen/korrigieren)
export const ENTRY_EDIT = { notes: 'text', sails: 'text', author: 'text', sea_state: [0, 9], wind_speed_kn: [0, 150], wind_dir_deg: [0, 360], baro_hpa: [850, 1100], wave_height_m: [0, 30] };
export const TRIP_EDIT = ['name', 'from_port', 'to_port', 'skipper', 'crew', 'notes'];
/** Änderung prüfen (Vertrauensgrenze: kommt aus dem Browser); null = ungültig */
export function cleanEdit(patch, allowed) {
	const out = {};
	for (const [k, v] of Object.entries(patch ?? {})) {
		const rule = Array.isArray(allowed) ? (allowed.includes(k) ? 'text' : undefined) : allowed[k];
		if (!rule) return null;
		if (v === null || v === '') out[k] = null;
		else if (rule === 'text') out[k] = String(v).trim().slice(0, 2000) || null;
		else {
			const n = Number(v);
			if (!Number.isFinite(n) || n < rule[0] || n > rule[1]) return null;
			out[k] = k === 'sea_state' ? Math.round(n) : n;
		}
	}
	return out;
}
/** Spalten-Änderung auf einen Pi-Eintrag anwenden */
export function patchEntry(e, patch, u) {
	const byCol = Object.fromEntries(COLS.map(([p, c]) => [c, p]));
	const out = { ...e, id: entryId(e), u };
	for (const [c, v] of Object.entries(patch)) out[byCol[c]] = v;
	return out;
}

// ── Fahrten (trips.json, Zeilen wie log_trips): beendete + aus Supabase; die offene liefert der Recorder ──
/** Recorder-Fahrt (ms, Interna) → Zeile */
export const tripOut = (tr, open = false) => ({
	id: tr.id, name: tr.name ?? null, from_port: tr.from_port ?? null, to_port: tr.to_port ?? null, skipper: tr.skipper ?? null, crew: tr.crew ?? null, notes: tr.notes ?? null,
	started_at: iso(tr.started_at), ended_at: open ? null : iso(tr.ended_at),
	total_nm: tr.total_nm ?? 0, sail_nm: tr.sail_nm ?? 0, motor_nm: tr.motor_nm ?? 0, sail_time_s: tr.sail_time_s ?? 0, motor_time_s: tr.motor_time_s ?? 0,
	avg_sog_kn: tr.avg_sog_kn ?? null, max_sog_kn: tr.max_sog_kn || null, engine_hours: tr.engine_hours ?? null
});
const TRIP_KEYS = Object.keys(tripOut({}));
/** Fahrten-Zeilen übernehmen (Supabase-Stand oder eigene beendete Fahrt), gelöschte raus; neueste zuerst */
export function mergeTrips(list, rows = [], gone = []) {
	const by = new Map(list.map((t) => [t.id, t]));
	for (const r of rows) by.set(r.id, { ...by.get(r.id), ...Object.fromEntries(TRIP_KEYS.filter((k) => k in r).map((k) => [k, r[k]])) });
	for (const id of gone) by.delete(id);
	for (const t of by.values()) for (const k of ['started_at', 'ended_at']) if (typeof t[k] === 'number') t[k] = iso(t[k]); // trips.json vor 2026-12-10: ms
	return [...by.values()].sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));
}
/** Einträge einer Fahrt (alle Arten), zeitlich sortiert */
export async function tripEntries(book, tr) {
	const ms = (v) => (typeof v === 'number' ? v : Date.parse(v)), t0 = ms(tr.started_at), t1 = tr.ended_at ? ms(tr.ended_at) : Date.now();
	return (await book.read(t0 - 3 * 3600e3, t1 + 3600e3)).filter((e) => e.trip === tr.id);
}
/** Fahrt → Upload-Zeile des Recorders (from/to als Position, die Edge Function sucht den Ortsnamen) */
export const tripRow = (tr) => ({
	id: tr.id, started_at: iso(tr.started_at), ended_at: iso(tr.ended_at), from: tr.from, to: tr.to,
	total_nm: tr.total_nm, sail_nm: tr.sail_nm, motor_nm: tr.motor_nm, sail_time_s: tr.sail_time_s, motor_time_s: tr.motor_time_s,
	avg_sog_kn: tr.avg_sog_kn, max_sog_kn: tr.max_sog_kn || null, engine_hours: tr.engine_hours, engine_hours_start: tr.engine_hours_start
});
export const SYNC_BATCH = 500;
// 10 min Überlappung: der rückdatierte Startpunkt einer Fahrt kann älter als der Cursor sein; doppelt senden ist harmlos
// (neue Einträge legt der Server nur an, wenn es sie noch nicht gibt – eine Änderung in der Pro-App wird so nie überschrieben)
export const SYNC_OVERLAP = 600e3;
export const SYNC_TRIPS = 5; // Fahrten je Aufruf (die Edge Function sucht für jede den Ortsnamen)
/** lokale Änderungen/Löschungen merken (werden beim nächsten Abgleich mitgeschickt) */
export function markDirty(st, kind, id, u = Date.now()) {
	st.dirty ??= { e: {}, t: {} };
	st.dirty[kind][id] = u;
}
export function markDeleted(st, kind, id) {
	st.gone ??= { e: [], t: [] };
	if (!st.gone[kind].includes(id)) st.gone[kind].push(id);
	if (st.dirty?.[kind]) delete st.dirty[kind][id];
}
/**
 * nächstes Upload-Paket: neue eigene Einträge nach dem Cursor (älteste zuerst), geänderte Einträge/Fahrten, Löschungen,
 * die ältesten beendeten Fahrten + die offene. Nach langer Offline-Zeit mit vielen Fahrten endet das Paket vor dem ersten
 * Eintrag einer noch nicht gesendeten Fahrt, damit kein Eintrag ohne seine Fahrt in Supabase landet.
 * list = Einträge ab Cursor, all = alle Einträge (nur nötig, wenn es Änderungen gibt), trips = trips.json
 */
export function syncBatch(st, list, all = [], trips = []) {
	const done = st.done ?? [], sentDone = done.slice(0, SYNC_TRIPS), later = new Set(done.slice(SYNC_TRIPS).map((t) => t.id));
	let entries = list.filter((e) => e.src !== 'pro' && e.t > (st.syncT ?? -Infinity) - SYNC_OVERLAP);
	const cut = entries.findIndex((e) => later.has(e.trip));
	if (cut >= 0) entries = entries.slice(0, cut);
	const more = entries.length > SYNC_BATCH || cut >= 0;
	entries = entries.slice(0, SYNC_BATCH);
	const de = st.dirty?.e ?? {}, dt = st.dirty?.t ?? {};
	const changed = all.filter((e) => de[entryId(e)] != null).map((e) => ({ ...toRow(e), u: de[entryId(e)] }));
	const tripsById = new Map([...trips.map((t) => [t.id, t]), ...(st.trip ? [[st.trip.id, tripOut(st.trip, true)]] : [])]);
	const edits = Object.entries(dt).filter(([id]) => tripsById.has(id)).map(([id, u]) => ({ id, u, ...Object.fromEntries(TRIP_EDIT.map((k) => [k, tripsById.get(id)[k] ?? null])) }));
	return {
		trips: [...sentDone, ...(st.trip ? [st.trip] : [])].map(tripRow), edits, entries, changed,
		del: { entries: [...(st.gone?.e ?? [])], trips: [...(st.gone?.t ?? [])] }, more, dirtyU: { e: { ...de }, t: { ...dt } }
	};
}
/** Antwort übernehmen: Cursor, gesendete Änderungen/Löschungen erledigt, Pro-App-Zustand (Auto-Fahrt, Fahrt in Pro beendet/gestartet) */
export function applySync(st, batch, r) {
	const sent = new Set(batch.trips.map((t) => t.id));
	if (batch.entries.length) st.syncT = batch.entries.at(-1).t;
	st.done = (st.done ?? []).filter((t) => !sent.has(t.id));
	for (const k of ['e', 't']) {
		for (const [id, u] of Object.entries(batch.dirtyU[k])) if (st.dirty?.[k]?.[id] === u) delete st.dirty[k][id]; // erneut geändert: bleibt offen
		if (st.gone) st.gone[k] = st.gone[k].filter((id) => !batch.del[k === 'e' ? 'entries' : 'trips'].includes(id));
	}
	st.auto = r.auto !== false;
	if (r.now) st.pullT = r.now;
	const gone = new Set(r.deleted?.trips ?? []);
	if (st.trip && (r.closed?.includes(st.trip.id) || gone.has(st.trip.id))) Object.assign(st, { moving: false, trip: null, pend: [], slow: null, lastPt: null });
	else if (!st.trip && r.open) {
		const o = r.open, tr = newTrip(o.id, Date.parse(o.started_at), null, o.engine_hours_start);
		for (const k of ['total_nm', 'sail_nm', 'motor_nm', 'sail_time_s', 'motor_time_s', 'max_sog_kn']) tr[k] = Number(o[k]) || 0;
		Object.assign(st, { moving: true, trip: tr, pend: [], slow: null, lastPt: null, keptT: null, lastMove: Date.now(), offMs: 0 });
	}
	// Namen/Crew/Notizen der offenen Fahrt aus der Pro-App übernehmen (Statistik bleibt beim Recorder)
	const o = st.trip && (r.trips ?? []).find((t) => t.id === st.trip.id);
	if (o && st.dirty?.t?.[o.id] == null) for (const k of TRIP_EDIT) st.trip[k] = o[k] ?? null;
}

/**
 * Abgleich in beide Richtungen, Paket für Paket bis nichts mehr offen ist. Hoch: neue Einträge, Änderungen, Löschungen,
 * Fahrten. Runter: alles, was sich in Supabase seit dem letzten Abgleich geändert hat (auch aus der Pro-App) und Löschungen.
 * Scheitert ein Aufruf (offline, Serverfehler), bleibt alles offen und wird beim nächsten Versuch erneut geschickt.
 * post(body) → Antwort-JSON oder Fehler; save(antwort) sichert Zustand + Fahrtenliste. Liefert die Zahl der Aufrufe.
 */
export async function syncAll(st, book, post, save, loadTrips = async () => []) {
	let calls = 0;
	for (; calls < 50; ) {
		const dirty = Object.keys(st.dirty?.e ?? {}).length > 0;
		const b = syncBatch(st, await book.read((st.syncT ?? 0) - SYNC_OVERLAP, Infinity), dirty ? await book.read(-Infinity, Infinity) : [], await loadTrips());
		const r = await post({ trips: b.trips, edits: b.edits, entries: b.entries.map(toRow), changed: b.changed, delete: b.del, since: st.pullT ?? null });
		calls++;
		applySync(st, b, r);
		const keep = st.dirty?.e ?? {};
		const rows = (r.entries ?? []).filter((x) => keep[x.id] == null); // während des Abgleichs erneut geändert: lokale Fassung gewinnt
		if (rows.length) await book.upsert(rows.map(fromRow));
		if (r.deleted?.entries?.length) await book.remove(r.deleted.entries);
		for (const id of r.deleted?.trips ?? []) await book.removeTrip(id);
		await save(r);
		if (!b.more && !r.more) break;
	}
	return calls;
}
/** nächster Versuch: nach Erfolg 30 min, nach Fehler 2 → 4 → … → 30 min (offshore ohne Netz kostet das nichts, Netz zurück = bald hochgeladen) */
export const syncDelay = (fails) => (fails ? Math.min(2 * 60e3 * 2 ** (fails - 1), 30 * 60e3) : 30 * 60e3);

/** zur vollen Stunde: Eintrag nur während einer Fahrt (am Anker reichen die Ereignisse) */
export const hourDue = (st) => !!st.moving;

export function logStore(dir) {
	const months = async () => (await fs.readdir(dir).catch(() => [])).filter(isMonthFile).sort();
	const parse = (txt) =>
		txt.split('\n').flatMap((l) => {
			try {
				if (!l) return [];
				const e = JSON.parse(l);
				e.id ??= entryId(e); // ältere Zeilen ohne gespeicherte id
				return [e];
			} catch {
				return []; // abgeschnittene Zeile nach Stromausfall
			}
		});
	const file = (m) => path.join(dir, `${m}.jsonl`);
	const readMonth = async (m) => parse(await fs.readFile(file(m), 'utf8').catch(() => ''));
	const writeMonth = async (m, list) => {
		await fs.writeFile(`${file(m)}.tmp`, list.sort((a, b) => a.t - b.t).map((e) => JSON.stringify(e) + '\n').join(''));
		await fs.rename(`${file(m)}.tmp`, file(m));
	};
	// Schreiben nacheinander: Anhängen und Umschreiben einer Monatsdatei dürfen sich nie überholen
	let q = Promise.resolve();
	const serial = (fn) => {
		const run = q.then(fn);
		q = run.catch(() => {});
		return run;
	};
	/** fn(Einträge) je Monat; schreibt nur Monate, die sich geändert haben */
	const rewrite = (fn) =>
		serial(async () => {
			for (const f of await months()) {
				const m = f.slice(0, 7), list = await readMonth(m), out = fn(list, m);
				if (out) await writeMonth(m, out);
			}
		});
	return {
		init: () => fs.mkdir(dir, { recursive: true }),
		append: (e) => serial(() => fs.appendFile(file(monthKey(e.t)), JSON.stringify({ ...e, id: e.id ?? entryId(e) }) + '\n')),
		/** Einträge mit from <= t < to, zeitlich sortiert */
		async read(from, to) {
			const out = [];
			const m0 = from > 0 ? monthKey(from) : '0000', m1 = Number.isFinite(to) ? monthKey(to - 1) : '9999';
			for (const f of await months()) {
				const m = f.slice(0, 7);
				if (m < m0 || m > m1) continue;
				for (const e of await readMonth(m)) if (e.t >= from && e.t < to) out.push(e);
			}
			return out.sort((a, b) => a.t - b.t);
		},
		/** Einträge per id ersetzen bzw. anlegen (Felder nur auf dem Pi, z. B. hdg, bleiben) */
		upsert: (list) =>
			serial(async () => {
				const byMonth = new Map();
				for (const e of list) byMonth.set(monthKey(e.t), [...(byMonth.get(monthKey(e.t)) ?? []), e]);
				const all = new Set(list.map((e) => e.id));
				for (const f of await months()) {
					// gleiche id in einem anderen Monat (Zeit geändert) entfernen
					const m = f.slice(0, 7), cur = await readMonth(m);
					if (!byMonth.has(m) && cur.some((e) => all.has(e.id))) await writeMonth(m, cur.filter((e) => !all.has(e.id)));
				}
				for (const [m, add] of byMonth) {
					const cur = new Map((await readMonth(m)).map((e) => [e.id, e]));
					for (const e of add) cur.set(e.id, cur.has(e.id) ? { ...cur.get(e.id), ...e, src: cur.get(e.id).src } : e); // Herkunft bleibt
					await writeMonth(m, [...cur.values()]);
				}
			}),
		/** Einträge per id löschen; liefert die gelöschten */
		async remove(ids) {
			const set = new Set(ids), gone = [];
			await rewrite((list) => {
				const keep = list.filter((e) => !set.has(e.id) || (gone.push(e), false));
				return keep.length === list.length ? null : keep;
			});
			return gone;
		},
		/** alle Einträge einer Fahrt löschen */
		removeTrip: (id) => rewrite((list) => (list.some((e) => e.trip === id) ? list.filter((e) => e.trip !== id) : null))
	};
}
