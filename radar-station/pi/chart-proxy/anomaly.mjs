// Anomalie-Erkennung: lernt, was an Bord normal ist, und meldet Abweichungen, für die es keinen festen Grenzwert gibt.
// Reine Statistik, läuft offline auf dem Pi (1 Messung je Minute). Nur Hinweise – feste Grenzen bleiben bei Node-RED/App.
const KN = 1852 / 3600;
const N_PER_T = 9806.65;
export const MIN_DAYS = 7; // Stromverbrauch: so viele Tage je Stunde, bevor verglichen wird
const ENG_MIN = 60; // Motor: so viele Minuten je Drehzahlband
const RIG_DAYS = 5;
const MIN = 60e3;
/** Einstellungen (in der App unter Alarme): Pumpen-/Hahn-Durchfluss (l/min) und Meldeschwellen */
export const FLOW_DEF = { pumpLpm: 12, tapLpm: 6, waterFastL: 100, waterNightL: 15, fuelL: 8, rigPct: 15, engHotC: 5, engColdC: 8, dcPct: 40 };
const FLOW_RANGE = { pumpLpm: [1, 60], tapLpm: [1, 60], waterFastL: [20, 500], waterNightL: [5, 200], fuelL: [2, 100], rigPct: [5, 50], engHotC: [2, 30], engColdC: [2, 30], dcPct: [10, 90] };
export const FLOW_WIN = 10; // min
export function cleanFlow(c) {
	const out = {};
	for (const [k, [lo, hi]] of Object.entries(FLOW_RANGE)) {
		const x = Number(c?.[k]);
		out[k] = c?.[k] != null && Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x * 10) / 10 : FLOW_DEF[k];
	}
	return out;
}
/** Steigung (Einheit je ms) der Ausgleichsgeraden durch [t, v] */
function slope(pts) {
	const n = pts.length, mt = pts.reduce((a, [t]) => a + t, 0) / n, mv = pts.reduce((a, [, v]) => a + v, 0) / n;
	let num_ = 0, den = 0;
	for (const [t, v] of pts) (num_ += (t - mt) * (v - mv)), (den += (t - mt) ** 2);
	return den ? num_ / den : 0;
} // Frischwasser: so viel in 60 min → Meldung (Leck, offener Hahn, Schlauch)

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const median = (a) => {
	const s = [...a].sort((x, y) => x - y), i = s.length >> 1;
	return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2;
};
/** gleitender Mittelwert + Varianz: anfangs exakt, ab `cap` Werten exponentiell (passt sich langsam an Änderungen an) */
export function ew(b, x, cap) {
	const n = Math.min((b.n ?? 0) + 1, cap), m0 = b.m ?? x, d = x - m0;
	b.m = m0 + d / n;
	b.v = (b.v ?? 0) + (d * (x - b.m) - (b.v ?? 0)) / n;
	b.n = (b.n ?? 0) + 1;
	return b;
}

function localParts(now, tz) {
	let f;
	try {
		f = new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
	} catch {
		f = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
	}
	const p = f.formatToParts(new Date(now)), g = (k) => p.find((x) => x.type === k)?.value;
	return { day: `${g('year')}-${g('month')}-${g('day')}`, h: Number(g('hour')) % 24 };
}

/** Messwerte aus Node-RED-Zustand (/esp-dash/api/state) und SignalK (vessels/self) */
export function sample(nr, sk, now) {
	const tank = (k) => (Array.isArray(nr?.tanks) ? nr.tanks.find((x) => x.kind === k) : null);
	const rp = num(sk?.rigging?.port?.tension?.value), rs = num(sk?.rigging?.starboard?.tension?.value);
	return {
		...localParts(now, nr?.tz),
		dcW: nr?.energy?.ok ? num(nr.energy.dc?.w) : null,
		sog: num(sk?.navigation?.speedOverGround?.value), // m/s
		aws: num(sk?.environment?.wind?.speedApparent?.value), // m/s
		eng: !!nr?.engine?.on,
		rpm: num(nr?.engine?.rpm),
		temp: nr?.engine?.tempLive ? num(nr.engine.temp) : null,
		water: num(tank('water')?.l),
		waterCap: num(tank('water')?.cap),
		fuel: num(tank('fuel')?.l),
		fuelCap: num(tank('fuel')?.cap),
		rig: rp != null && rs != null ? (rp + rs) / 2 : null // N je Want
	};
}

/** eine Minute weiterrechnen; ändert st (wird als anomaly.json gespeichert) */
export function step(st, s, now) {
	st.start ??= now;
	st.dc ??= { rest: [], way: [] };
	st.eng ??= {};
	st.rig ??= { days: [] };
	st.al ??= {};
	const al = st.al;
	const set = (id, v) => (al[id] = { ...v, since: al[id]?.since ?? now });
	const clr = (id) => delete al[id];
	const rest = s.sog != null && s.sog < 0.5 * KN;
	const lim = cleanFlow(st.flow);

	// 1) Stromverbrauch (DC-Last) je Uhrzeit-Stunde, getrennt nach „liegt“ und „unterwegs“
	const c = (st.cur ??= {});
	if (c.h != null && (c.h !== s.h || c.day !== s.day)) {
		if (c.n >= 30) {
			const avg = c.sum / c.n, b = (st.dc[c.way > c.n / 2 ? 'way' : 'rest'][c.h] ??= {});
			if (b.n >= MIN_DAYS) {
				const sd = Math.sqrt(b.v), d = avg - b.m;
				const hi = d > 40 && avg > b.m * (1 + lim.dcPct / 100) && d > 3 * sd; // 40 W: Rauschgrenze der Messung
				const lo = -d > 40 && avg < b.m * (1 - lim.dcPct / 100) && -d > 3 * sd;
				if (hi || lo) set('dc', { kind: 'dc', dir: hi ? 'hi' : 'lo', w: Math.round(avg), base: Math.round(b.m), h: c.h });
				else clr('dc');
			}
			ew(b, avg, 30);
		}
		st.cur = {};
	}
	const cu = st.cur;
	cu.h = s.h;
	cu.day = s.day;
	if (s.dcW != null) {
		cu.sum = (cu.sum ?? 0) + s.dcW;
		cu.n = (cu.n ?? 0) + 1;
		cu.way = (cu.way ?? 0) + (s.sog != null && s.sog > 2 * KN ? 1 : 0);
	}

	// 2) Motortemperatur je Drehzahlband (250 U/min), erst warm (15 min) und bei stabiler Drehzahl (3 min)
	if (s.eng && s.rpm > 300 && s.temp != null) {
		const e = (st.engRun ??= {});
		const band = Math.round(s.rpm / 250) * 250;
		e.since ??= now;
		if (e.band !== band) (e.band = band), (e.bandSince = now), (e.bad = 0);
		if (now - e.since >= 15 * 60e3 && now - e.bandSince >= 3 * 60e3) {
			const b = (st.eng[band] ??= {}), sd = Math.sqrt(b.v ?? 0);
			const hot = b.n >= ENG_MIN && s.temp > b.m + Math.max(lim.engHotC, 3 * sd);
			const cold = b.n >= ENG_MIN && s.temp < b.m - Math.max(lim.engColdC, 3 * sd);
			e.bad = hot || cold ? (e.bad ?? 0) + 1 : 0;
			if (e.bad >= 3) set('eng', { kind: 'eng', dir: hot ? 'hi' : 'lo', temp: Math.round(s.temp), base: Math.round(b.m), rpm: band });
			if (!hot && !cold) clr('eng'), ew(b, s.temp, 300); // Ausreißer nicht mitlernen
		}
	} else {
		st.engRun = {};
		clr('eng');
	}

	// 3) Riggspannung bei Ruhe (liegt, < 10 kn Wind): Tagesmittel gegen Median der letzten 14 Tage
	const r = st.rig;
	if (s.rig != null && rest && s.aws != null && s.aws < 10 * KN) {
		if (r.day !== s.day) {
			if (r.n >= 60) r.days = [...r.days, r.sum / r.n].slice(-30);
			Object.assign(r, { day: s.day, sum: 0, n: 0 });
		}
		r.sum += s.rig;
		r.n++;
		if (r.n >= 60 && r.days.length >= RIG_DAYS) {
			const base = median(r.days.slice(-14)), cur = r.sum / r.n, q = cur / base;
			if (Math.abs(q - 1) > lim.rigPct / 100) set('rig', { kind: 'rig', dir: q < 1 ? 'lo' : 'hi', t: +(cur / N_PER_T).toFixed(2), base: +(base / N_PER_T).toFixed(2) });
			else clr('rig');
		}
	}

	// 4) Frischwasser: nachts (01–05 Uhr, liegend) sinkt der Tank → Leck oder Pumpe läuft
	const w = (st.wn ??= {});
	if (s.h >= 1 && s.h < 5 && rest && s.water != null) {
		if (w.day !== s.day) Object.assign(w, { day: s.day, buf: [], max: null });
		w.buf = [...w.buf, s.water].slice(-5);
		const v = median(w.buf);
		if (w.buf.length >= 5) w.max = Math.max(w.max ?? v, v);
		if (w.max != null && w.max - v >= lim.waterNightL) set('water', { kind: 'water', l: Math.round(w.max - v) });
	} else if (s.h >= 12) clr('water');

	// 4b) Frischwasser jederzeit: mehr als waterFastL innerhalb einer Stunde (geglättet über 5 min gegen Schwappen)
	if (s.water != null) {
		const q = (st.wq ??= { buf: [], hist: [] });
		q.buf = [...q.buf, s.water].slice(-5);
		q.hist = [...q.hist.filter(([t]) => now - t <= 60 * MIN), [now, median(q.buf)]];
		const drop = Math.max(...q.hist.map(([, v]) => v)) - q.hist.at(-1)[1];
		if (drop >= lim.waterFastL) set('waterFast', { kind: 'waterFast', l: Math.round(drop) });
		else if (drop < lim.waterFastL / 2) clr('waterFast');
	}

	// 4c) Hahn offen / Schlauch geplatzt: Tank sinkt 10 min lang mit mindestens halbem Hahn-Durchfluss.
	// Ausgleichsgerade statt Differenz: robust gegen Schwappen im Seegang. Alarm (bordweit über Node-RED).
	if (s.water != null) {
		const flow = Math.min(lim.tapLpm, lim.pumpLpm);
		const f = (st.wf ??= { pts: [] });
		f.pts = [...f.pts.filter(([t]) => now - t < FLOW_WIN * MIN), [now, s.water]];
		const full = f.pts.length >= FLOW_WIN - 2 && now - f.pts[0][0] >= (FLOW_WIN - 2) * MIN;
		const lpm = full ? -slope(f.pts) * MIN : 0;
		if (full && lpm >= flow / 2) set('waterFlow', { kind: 'waterFlow', lpm: +lpm.toFixed(1), l: Math.round(s.water), min: Math.round(s.water / lpm), flow });
		else if (!full || lpm < flow / 4) clr('waterFlow');
	}

	// 5) Diesel sinkt bei stehendem Motor (liegend) → Leck, Sensor oder Heizung/Generator
	if (s.eng) (st.fu = {}), clr('fuel');
	else if (s.fuel != null && rest) {
		const f = (st.fu ??= {});
		f.buf = [...(f.buf ?? []), s.fuel].slice(-15);
		if (f.buf.length >= 15) {
			const v = median(f.buf);
			f.ref = Math.max(f.ref ?? v, v); // Tanken hebt die Referenz
			if (f.ref - v >= lim.fuelL) set('fuel', { kind: 'fuel', l: Math.round(f.ref - v) });
			else if (f.ref - v < lim.fuelL / 2) clr('fuel');
		}
	}
	return list(st);
}

export const list = (st) => Object.entries(st.al ?? {}).map(([id, v]) => ({ id, ...v }));

/** Lernstand für die Anzeige */
export function learning(st, now) {
	const dcRest = (st.dc?.rest ?? []).filter((b) => b?.n >= MIN_DAYS).length;
	return {
		days: st.start ? Math.floor((now - st.start) / 86400e3) : 0,
		dcHours: dcRest, // von 24
		engBands: Object.entries(st.eng ?? {}).filter(([, b]) => b.n >= ENG_MIN).map(([k]) => Number(k)).sort((a, b) => a - b),
		rigDays: st.rig?.days?.length ?? 0,
		rigNeed: RIG_DAYS
	};
}

/** kurzer englischer Text fürs Logbuch */
export function describe(a) {
	if (a.kind === 'dc') return `DC load ${a.w} W at ${a.h}:00, usually ${a.base} W`;
	if (a.kind === 'eng') return `engine ${a.temp} °C at ${a.rpm} rpm, usually ${a.base} °C`;
	if (a.kind === 'rig') return `rig tension ${a.t} t at rest, usually ${a.base} t`;
	if (a.kind === 'waterFlow') return `fresh water running out ${a.lpm} l/min, tank empty in ${a.min} min`;
	if (a.kind === 'waterFast') return `fresh water dropped ${a.l} l within an hour`;
	if (a.kind === 'water') return `fresh water dropped ${a.l} l during the night`;
	if (a.kind === 'fuel') return `diesel dropped ${a.l} l with the engine off`;
	return a.kind;
}
