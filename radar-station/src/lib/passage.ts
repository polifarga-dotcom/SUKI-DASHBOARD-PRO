// Passage-Rechnung ohne PredictWind: Route in Zeitschritten abfahren, Fahrt aus Polare + vorhergesagtem Wind.
// Am Wind/vor dem Wind wird mit der besten VMG gerechnet (Kreuzen/Halsen), sonst Polarfahrt auf Kurs.
// Unter motorKn (Flaute, kein Wind, keine Polare) wird mit Motorfahrt gerechnet.
import { gcDist, gcBearing, type LatLon } from './geo';
import { polarSpeed, bestAngles, type Polar } from './polar';

export interface WindAt {
	tws: number; // kn
	twd: number; // Grad, woher
}
export interface PassageWp {
	eta: number; // ms
	tws: number | null;
	twa: number | null; // Grad 0–180 auf der Strecke dorthin (letzter Schritt)
}
export interface Passage {
	wps: PassageWp[]; // je Routenpunkt (Punkt 0 = Abfahrt)
	arr: number;
	maxTws: number | null;
	motorFrac: number; // Zeitanteil unter Motor
	upFrac: number; // Zeitanteil kreuzend (am Wind)
	noWindFrac: number; // Zeitanteil ohne Vorhersage
}

const STEP = 15 * 60e3; // Zeitschritt

/** Fahrt über Grund entlang der Strecke (kn) bei Kurs brg (Grad) */
export function legSpeed(polar: Polar | null, w: WindAt | null, brg: number, motorKn: number) {
	if (!polar || !w) return { kn: motorKn, motor: true, up: false, twa: null as number | null };
	const twa = Math.abs(((((w.twd - brg) % 360) + 540) % 360) - 180);
	const b = bestAngles(polar, w.tws);
	let kn: number, up = false;
	if (twa < b.up.twa) (kn = b.up.vmg), (up = true);
	else if (twa > b.down.twa) kn = b.down.vmg;
	else kn = polarSpeed(polar, twa, w.tws);
	kn *= Math.min(1, w.tws / polar.rows[0].tws); // unter der kleinsten Polar-Windstärke: Polare begrenzt sonst auf deren Fahrt
	return kn < motorKn ? { kn: motorKn, motor: true, up: false, twa } : { kn, motor: false, up, twa };
}

export function simulate(pts: LatLon[], depart: number, polar: Polar | null, windAt: (p: LatLon, t: number) => WindAt | null, motorKn = 5): Passage {
	let t = depart, motor = 0, up = 0, nowind = 0, maxTws: number | null = null;
	const wps: PassageWp[] = [{ eta: t, tws: windAt(pts[0], t)?.tws ?? null, twa: null }];
	for (let i = 1; i < pts.length; i++) {
		let p = pts[i - 1], last: { tws: number | null; twa: number | null } = { tws: null, twa: null };
		for (let guard = 0; guard < 5000; guard++) {
			const left = gcDist(p, pts[i]);
			if (left < 1) break;
			const brg = gcBearing(p, pts[i]) * (180 / Math.PI);
			const w = windAt(p, t);
			if (w) maxTws = Math.max(maxTws ?? 0, w.tws);
			const s = legSpeed(polar, w, brg, motorKn);
			const ms = (s.kn * 1852) / 3600;
			const dt = Math.min(STEP, (left / ms) * 1000);
			if (s.motor) motor += dt;
			if (s.up) up += dt;
			if (!w) nowind += dt;
			last = { tws: w?.tws ?? null, twa: s.twa };
			const f = Math.min(1, (ms * dt) / 1000 / left);
			p = { lat: p.lat + (pts[i].lat - p.lat) * f, lon: p.lon + (pts[i].lon - p.lon) * f };
			t += dt;
		}
		wps.push({ eta: t, ...last });
	}
	const tot = Math.max(1, t - depart);
	return { wps, arr: t, maxTws, motorFrac: motor / tot, upFrac: up / tot, noWindFrac: nowind / tot };
}
