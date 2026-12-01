// Sonne und Mond am Schiffsort (Formeln nach suncalc / Meeus, Genauigkeit wenige Minuten):
// Höhe, Auf-/Untergang, Mondphase, Solunar-Zeiten und Mondlicht in der kommenden Nacht.
const rad = Math.PI / 180;
const E = rad * 23.4397;
const days = (ms: number) => ms / 864e5 - 0.5 + 2440588 - 2451545;
const ra = (l: number, b: number) => Math.atan2(Math.sin(l) * Math.cos(E) - Math.tan(b) * Math.sin(E), Math.cos(l));
const decl = (l: number, b: number) => Math.asin(Math.sin(b) * Math.cos(E) + Math.cos(b) * Math.sin(E) * Math.sin(l));

function sunCoords(d: number) {
	const M = rad * (357.5291 + 0.98560028 * d);
	const L = M + rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + rad * 102.9372 + Math.PI;
	return { ra: ra(L, 0), dec: decl(L, 0), dist: 149598000 };
}
function moonCoords(d: number) {
	const L = rad * (218.316 + 13.176396 * d), M = rad * (134.963 + 13.064993 * d), F = rad * (93.272 + 13.22935 * d);
	const l = L + rad * 6.289 * Math.sin(M), b = rad * 5.128 * Math.sin(F);
	return { ra: ra(l, b), dec: decl(l, b), dist: 385001 - 20905 * Math.cos(M) };
}
/** Höhe über dem Horizont in Grad (geozentrisch, ohne Refraktion) */
function alt(c: { ra: number; dec: number }, d: number, lat: number, lon: number) {
	const H = rad * (280.16 + 360.9856235 * d) + rad * lon - c.ra, p = rad * lat;
	return Math.asin(Math.sin(p) * Math.sin(c.dec) + Math.cos(p) * Math.cos(c.dec) * Math.cos(H)) / rad;
}
export const sunAlt = (t: number, lat: number, lon: number) => alt(sunCoords(days(t)), days(t), lat, lon);
export const moonAlt = (t: number, lat: number, lon: number) => alt(moonCoords(days(t)), days(t), lat, lon);

/** beleuchteter Anteil 0–1 und Phase 0 = Neumond, 0.25 erstes Viertel, 0.5 Vollmond, 0.75 letztes Viertel */
export function moonPhase(t: number) {
	const d = days(t), s = sunCoords(d), m = moonCoords(d);
	const phi = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra));
	const inc = Math.atan2(s.dist * Math.sin(phi), m.dist - s.dist * Math.cos(phi));
	const ang = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - m.ra), Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra));
	return { frac: (1 + Math.cos(inc)) / 2, phase: 0.5 + (0.5 * inc * (ang < 0 ? -1 : 1)) / Math.PI };
}
export const PHASE_NAMES = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
export const phaseName = (p: number) => PHASE_NAMES[Math.round(p * 8) % 8];

/** nächster Zeitpunkt (ab t), an dem die Phase `target` erreicht (0 = Neumond, 0.5 = Vollmond); stündlich gesucht, dann halbiert */
export function nextPhase(t: number, target: number) {
	const off = (x: number) => (((moonPhase(x).phase - target) % 1) + 1.5) % 1 - 0.5; // −0.5…0.5, steigt durch 0
	let a = t;
	for (let i = 0; i < 31 * 24; i++, a += 3600e3) {
		const b = a + 3600e3;
		if (off(a) < 0 && off(b) >= 0) {
			let lo = a, hi = b;
			for (let k = 0; k < 12; k++) { const m = (lo + hi) / 2; if (off(m) < 0) lo = m; else hi = m; }
			return hi;
		}
	}
	return null;
}

export interface SkyEvent { t: number; kind: 'sunrise' | 'sunset' | 'moonrise' | 'moonset' | 'transit' | 'underfoot' }
const STEP = 10 * 60e3;
/** Ereignisse zwischen from und to: Auf-/Untergänge (Horizont −0.833° Sonne, +0.125° Mond) und Mond-Kulmination oben/unten */
export function skyEvents(from: number, to: number, lat: number, lon: number): SkyEvent[] {
	const ev: SkyEvent[] = [];
	const cross = (f: (t: number) => number, h0: number, up: SkyEvent['kind'], down: SkyEvent['kind']) => {
		let ta = from, a = f(ta) - h0;
		for (let tb = from + STEP; tb <= to; tb += STEP) {
			const b = f(tb) - h0;
			if ((a < 0) !== (b < 0)) ev.push({ t: ta + (STEP * a) / (a - b), kind: b > 0 ? up : down });
			ta = tb; a = b;
		}
	};
	const s = (t: number) => sunAlt(t, lat, lon), m = (t: number) => moonAlt(t, lat, lon);
	cross(s, -0.833, 'sunrise', 'sunset');
	cross(m, 0.125, 'moonrise', 'moonset');
	// Kulmination: Vorzeichenwechsel der Steigung, Parabel durch drei Punkte für den Scheitel
	for (let t = from + STEP; t + STEP <= to; t += STEP) {
		const a = m(t - STEP), b = m(t), c = m(t + STEP);
		if ((b > a && b >= c) || (b < a && b <= c)) {
			const den = a - 2 * b + c;
			ev.push({ t: t + (den ? (STEP * (a - c)) / (2 * den) : 0), kind: b > a ? 'transit' : 'underfoot' });
		}
	}
	return ev.sort((x, y) => x.t - y.t);
}

/** Solunar: Hauptzeiten ±1 h um Kulmination oben/unten, Nebenzeiten ±30 min um Mondauf-/-untergang */
export const solunar = (ev: SkyEvent[]) =>
	ev
		.filter((e) => e.kind === 'transit' || e.kind === 'underfoot' || e.kind === 'moonrise' || e.kind === 'moonset')
		.map((e) => {
			const major = e.kind === 'transit' || e.kind === 'underfoot', h = (major ? 60 : 30) * 60e3;
			return { major, from: e.t - h, to: e.t + h, at: e.t };
		});

/**
 * Mondlicht in der nächsten Dunkelheit (Sonne unter −6°, ab jetzt oder ab dem nächsten Abend):
 * Zeitraum, Stunden mit Mond über dem Horizont, Licht 0–1 (beleuchteter Anteil × Höhe, ab 30° voll).
 */
export function nightLight(now: number, lat: number, lon: number) {
	let t = now;
	const dark = (x: number) => sunAlt(x, lat, lon) < -6;
	for (let i = 0; i < 144 && !dark(t); i++) t += STEP;
	if (!dark(t)) return null; // keine Nacht (Mitternachtssonne)
	const from = t;
	let sum = 0, n = 0, up = 0, upFrom = 0, upTo = 0;
	for (; dark(t) && n < 144; t += STEP, n++) {
		const h = moonAlt(t, lat, lon);
		if (h > 0.125) {
			if (!up++) upFrom = t;
			upTo = t + STEP;
			sum += moonPhase(t).frac * Math.min(1, Math.max(0.2, h / 30));
		}
	}
	const light = sum / n;
	const level = light >= 0.45 ? 'bright' : light >= 0.2 ? 'moderate' : light >= 0.05 ? 'dim' : 'dark';
	return { from, to: t, light, level, moonFrom: up ? upFrom : null, moonTo: up ? upTo : null, moonHours: (up * STEP) / 3600e3 } as const;
}
