// Logbuch: eine JSONL-Datei je UTC-Monat (YYYY-MM.jsonl). Einträge:
//   k 'h' = stündlicher Eintrag, 'e' = Ereignis (Alarm, Anker, Motor, Wache, MOB), 'n' = Notiz der Crew
// Messwerte kommen aus SignalK (REST-Baum) und dem Node-RED-State; fehlende Werte bleiben null.
import { promises as fs } from 'node:fs';
import path from 'node:path';

const monthKey = (t) => new Date(t).toISOString().slice(0, 7);
const isMonthFile = (f) => /^\d{4}-\d{2}\.jsonl$/.test(f);
const R2D = 180 / Math.PI;
const MS2KN = 1.943844;
const num = (v, f = 1, d = 1) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * f * 10 ** d) / 10 ** d : null);
const deg = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round((((v * R2D) % 360) + 360) % 360) : null);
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
		eng: num(nr?.engine?.hrs)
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

// ── Fahrt-Erkennung: Ablegen/Ankommen als Ereignis, Stundeneintrag nur auf See (sonst alle 6 h) ──
const DEP_KN = 1.5, DEP_MS = 5 * 60e3, ARR_KN = 0.5, ARR_MS = 20 * 60e3, HOUR_M = 926; // 926 m = 0,5 sm
const distM = (a, b) => Math.hypot((b.lat - a.lat) * 111320, (b.lon - a.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180));
const fixOf = (s) => (s.lat != null && s.lon != null ? { lat: s.lat, lon: s.lon } : null);

/** alle 30 s: s = {t, lat, lon, sog (kn), eng (Motor an), off (> 12 sm vom Land)}; ändert st, liefert Ereignistexte */
export function voyage(st, s) {
	const out = [], fix = fixOf(s);
	if (s.eng) st.hourEng = true;
	if (st.moving && fix) {
		if (st.last) st.legM += distM(st.last, fix);
		st.last = fix;
	}
	if (st.moving && s.off && st.lastT && s.t - st.lastT < 120e3) st.offMs = (st.offMs ?? 0) + (s.t - st.lastT);
	st.lastT = s.t;
	if (s.sog != null) {
		st.fast = s.sog > DEP_KN ? (st.fast ?? s.t) : null;
		st.slow = s.sog < ARR_KN ? (st.slow ?? s.t) : null;
		if (!st.moving && st.fast != null && s.t - st.fast >= DEP_MS) {
			Object.assign(st, { moving: true, legT: st.fast, legM: 0, last: fix, offMs: 0 });
			out.push('Departed');
		} else if (st.moving && st.slow != null && s.t - st.slow >= ARR_MS) {
			const h = (st.slow - st.legT) / 3600e3, off = (st.offMs ?? 0) / 3600e3;
			out.push(`Arrived (${(st.legM / 1852).toFixed(1)} nm in ${h.toFixed(1)} h${off >= 0.1 ? `, ${off.toFixed(1)} h offshore > 12 nm` : ''})`);
			Object.assign(st, { moving: false, legT: null, legM: 0, last: null, offMs: 0 });
		}
	}
	return out;
}

/** zur vollen Stunde: Eintrag fällig? (Fahrt, Motor lief oder > 0,5 sm versetzt; sonst nur alle 6 h UTC) */
export function hourDue(st, s) {
	const fix = fixOf(s);
	const moved = st.hourPos && fix ? distM(st.hourPos, fix) > HOUR_M : false;
	const due = !!(st.moving || st.hourEng || s.eng || moved) || new Date(s.t).getUTCHours() % 6 === 0;
	st.hourPos = fix ?? st.hourPos;
	st.hourEng = false;
	return due;
}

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
		/** nur Notizen dürfen gelöscht werden (Tippfehler); automatische Einträge bleiben */
		async removeNote(t) {
			const f = path.join(dir, `${monthKey(t)}.jsonl`);
			const all = parse(await fs.readFile(f, 'utf8').catch(() => ''));
			const keep = all.filter((e) => !(e.t === t && e.k === 'n'));
			if (keep.length === all.length) return false;
			await fs.writeFile(`${f}.tmp`, keep.map((e) => JSON.stringify(e) + '\n').join(''));
			await fs.rename(`${f}.tmp`, f);
			return true;
		}
	};
}
