// Logbuch: eine JSONL-Datei je UTC-Monat (YYYY-MM.jsonl). Einträge:
//   k 'h' = stündlicher Eintrag, 'e' = Ereignis (Alarm, Anker, Motor, Wache, MOB), 'n' = Notiz der Crew (src 'pro' = aus der Pro-App),
//   'p' = Trackpunkt einer Fahrt (alle 5 min, mit trip-ID und Strecke dist in sm)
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
		hdg: deg(val(nav.headingTrue) ?? val(nav.headingMagnetic)),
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
// Ende nach 15 min < 1,5 kn; Fahrtende = letzter Moment ≥ 0,5 kn, der ruhige Schwanz fällt weg. Trackpunkt alle 5 min.
const START_KN = 1.5, CONFIRM_MS = 120e3, STOP_MS = 15 * 60e3, MOVE_KN = 0.5, PT_MS = 300e3;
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
const nul = (v) => v ?? null;
/** Pi-Eintrag → Zeile in log_entries */
export const toRow = (e) => ({
	id: entryId(e), trip_id: nul(e.trip), logged_at: new Date(e.t).toISOString(),
	lat: nul(e.lat), lon: nul(e.lon), cog_deg: nul(e.cog), sog_kn: nul(e.sog),
	wind_speed_kn: nul(e.tws), wind_dir_deg: nul(e.twd), apparent_wind_speed_kn: nul(e.aws), baro_hpa: nul(e.baro), depth_m: nul(e.depth),
	engine_hours: nul(e.eng), engine_on: !!e.on, distance_nm: e.dist ? e.dist : null,
	apparent_wind_angle_deg: nul(e.awa), batt_soc: nul(e.soc), engine_rpm: nul(e.rpm), engine_temp_c: nul(e.etemp), air_temp_c: nul(e.air), water_temp_c: nul(e.water),
	source: e.k === 'n' ? 'manual' : 'auto',
	notes: e.k === 'n' ? (e.by ? `${e.txt} (${e.by})` : nul(e.txt)) : e.k === 'e' ? e.txt : null
});
/** Notiz aus der Pro-App → Pi-Eintrag */
export const fromRow = (r) => ({
	t: Date.parse(r.logged_at), k: 'n', id: r.id, src: 'pro', txt: r.notes ?? r.sails ?? '',
	lat: nul(r.lat), lon: nul(r.lon), cog: nul(r.cog_deg), sog: nul(r.sog_kn), hdg: null, tws: nul(r.wind_speed_kn), twd: nul(r.wind_dir_deg),
	aws: nul(r.apparent_wind_speed_kn), baro: nul(r.baro_hpa), depth: nul(r.depth_m), eng: nul(r.engine_hours)
});

// ── Fahrtenliste für die Radar-App (trips.json): beendete Fahrten mit Ortsnamen aus Supabase, offene aus dem Recorder ──
/** Fahrt für die Anzeige (Zeiten in ms) */
export const tripView = (tr, open = false) => ({
	id: tr.id, name: tr.name ?? null, from_port: tr.from_port ?? null, to_port: tr.to_port ?? null, notes: tr.notes ?? null,
	started_at: tr.started_at, ended_at: open ? null : tr.ended_at,
	total_nm: tr.total_nm ?? 0, sail_nm: tr.sail_nm ?? 0, motor_nm: tr.motor_nm ?? 0, sail_time_s: tr.sail_time_s ?? 0, motor_time_s: tr.motor_time_s ?? 0,
	avg_sog_kn: tr.avg_sog_kn ?? null, max_sog_kn: tr.max_sog_kn || null, engine_hours: tr.engine_hours ?? null
});
/** beendete Fahrt aufnehmen bzw. Namen aus der Sync-Antwort übernehmen; neueste zuerst */
export function mergeTrips(list, add = [], ports = []) {
	const by = new Map(list.map((t) => [t.id, t]));
	for (const t of add) by.set(t.id, { ...by.get(t.id), ...tripView(t) });
	for (const p of ports) if (by.has(p.id)) by.set(p.id, { ...by.get(p.id), name: p.name, from_port: p.from_port, to_port: p.to_port, notes: p.notes ?? null });
	return [...by.values()].sort((a, b) => b.started_at - a.started_at);
}
/** Einträge einer Fahrt (alle Arten), zeitlich sortiert */
export async function tripEntries(book, tr) {
	const to = tr.ended_at ?? Date.now();
	return (await book.read(tr.started_at - 3600e3, to + 3600e3)).filter((e) => e.trip === tr.id);
}
const iso = (t) => (t == null ? null : new Date(t).toISOString());
/** Fahrt → Upload-Zeile (from/to als Position, die Edge Function sucht den Ortsnamen) */
export const tripRow = (tr) => ({
	id: tr.id, started_at: iso(tr.started_at), ended_at: iso(tr.ended_at), from: tr.from, to: tr.to,
	total_nm: tr.total_nm, sail_nm: tr.sail_nm, motor_nm: tr.motor_nm, sail_time_s: tr.sail_time_s, motor_time_s: tr.motor_time_s,
	avg_sog_kn: tr.avg_sog_kn, max_sog_kn: tr.max_sog_kn || null, engine_hours: tr.engine_hours, engine_hours_start: tr.engine_hours_start
});
export const SYNC_BATCH = 500;
// 10 min Überlappung: der rückdatierte Startpunkt einer Fahrt kann älter als der Cursor sein; doppelt senden ist harmlos (Upsert per id)
export const SYNC_OVERLAP = 600e3;
export const SYNC_TRIPS = 5; // Fahrten je Aufruf (die Edge Function sucht für jede den Ortsnamen)
/**
 * nächstes Upload-Paket: eigene Einträge nach dem Cursor (älteste zuerst), die ältesten beendeten Fahrten + die offene, gelöschte Notizen.
 * Nach langer Offline-Zeit mit vielen Fahrten endet das Paket vor dem ersten Eintrag einer noch nicht gesendeten Fahrt,
 * damit kein Eintrag ohne seine Fahrt in Supabase landet.
 */
export function syncBatch(st, list) {
	const done = st.done ?? [], sentDone = done.slice(0, SYNC_TRIPS), later = new Set(done.slice(SYNC_TRIPS).map((t) => t.id));
	let entries = list.filter((e) => e.src !== 'pro' && e.t > (st.syncT ?? -Infinity) - SYNC_OVERLAP);
	const cut = entries.findIndex((e) => later.has(e.trip));
	if (cut >= 0) entries = entries.slice(0, cut);
	const more = entries.length > SYNC_BATCH || cut >= 0;
	entries = entries.slice(0, SYNC_BATCH);
	const trips = [...sentDone, ...(st.trip ? [st.trip] : [])].map(tripRow);
	return { trips, entries, del: [...(st.del ?? [])], more };
}
/** Antwort übernehmen: Cursor, beendete Fahrten raus, Pro-App-Zustand (Auto-Fahrt aus, Fahrt in Pro beendet/gestartet) */
export function applySync(st, batch, r) {
	const sent = new Set(batch.trips.map((t) => t.id));
	if (batch.entries.length) st.syncT = batch.entries.at(-1).t;
	st.done = (st.done ?? []).filter((t) => !sent.has(t.id));
	st.del = (st.del ?? []).filter((id) => !batch.del.includes(id));
	st.auto = r.auto !== false;
	st.pullT = r.now ?? st.pullT;
	if (st.trip && r.closed?.includes(st.trip.id)) Object.assign(st, { moving: false, trip: null, pend: [], slow: null, lastPt: null });
	else if (!st.trip && r.open) {
		const o = r.open, tr = newTrip(o.id, Date.parse(o.started_at), null, o.engine_hours_start);
		for (const k of ['total_nm', 'sail_nm', 'motor_nm', 'sail_time_s', 'motor_time_s', 'max_sog_kn']) tr[k] = Number(o[k]) || 0;
		Object.assign(st, { moving: true, trip: tr, pend: [], slow: null, lastPt: null, keptT: null, lastMove: Date.now(), offMs: 0 });
	}
}

/**
 * Puffer komplett hochladen: Paket für Paket, bis nichts mehr offen ist. Scheitert ein Aufruf (offline, Serverfehler),
 * bleibt der Cursor stehen und alles wird beim nächsten Versuch erneut geschickt (Upsert per id, keine Dubletten).
 * post(body) → Antwort-JSON oder Fehler; save(antwort) sichert den Zustand nach jedem Paket. Liefert die Zahl der Aufrufe.
 */
export async function syncAll(st, book, post, save) {
	let calls = 0;
	for (; calls < 50; ) {
		const b = syncBatch(st, await book.read((st.syncT ?? 0) - SYNC_OVERLAP, Infinity));
		const r = await post({ trips: b.trips, entries: b.entries.map(toRow), delete: b.del, since: st.pullT ?? null });
		calls++;
		applySync(st, b, r);
		for (const n of r.notes ?? []) {
			const t = Date.parse(n.logged_at);
			const have = new Set((await book.read(t - 864e5, t + 864e5)).map(entryId));
			if (!have.has(n.id)) await book.append(fromRow(n));
		}
		await save(r);
		if (!b.more && !r.moreNotes) break;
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
				return l ? [JSON.parse(l)] : [];
			} catch {
				return []; // abgeschnittene Zeile nach Stromausfall
			}
		});
	return {
		init: () => fs.mkdir(dir, { recursive: true }),
		append: (e) => fs.appendFile(path.join(dir, `${monthKey(e.t)}.jsonl`), JSON.stringify(e) + '\n'),
		/** Einträge mit from <= t < to, zeitlich sortiert */
		async read(from, to) {
			const out = [];
			const m0 = from > 0 ? monthKey(from) : '0000', m1 = Number.isFinite(to) ? monthKey(to - 1) : '9999';
			for (const f of await months()) {
				const m = f.slice(0, 7);
				if (m < m0 || m > m1) continue;
				for (const e of parse(await fs.readFile(path.join(dir, f), 'utf8').catch(() => ''))) if (e.t >= from && e.t < to) out.push(e);
			}
			return out.sort((a, b) => a.t - b.t);
		},
		/** nur Notizen dürfen gelöscht werden (Tippfehler); automatische Einträge bleiben. Liefert die gelöschten Einträge */
		async removeNote(t) {
			const f = path.join(dir, `${monthKey(t)}.jsonl`);
			const all = parse(await fs.readFile(f, 'utf8').catch(() => ''));
			const keep = all.filter((e) => !(e.t === t && e.k === 'n'));
			const gone = all.filter((e) => e.t === t && e.k === 'n');
			if (!gone.length) return gone;
			await fs.writeFile(`${f}.tmp`, keep.map((e) => JSON.stringify(e) + '\n').join(''));
			await fs.rename(`${f}.tmp`, f);
			return gone;
		}
	};
}
