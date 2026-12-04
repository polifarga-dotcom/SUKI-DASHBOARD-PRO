// Aktive Navigation: Werte zum nächsten Wegpunkt (Großkreis für Distanz/Peilung, lokale Ebene für den Kursversatz).
import { gcDist, gcBearing, toLocal, type LatLon } from './geo';

export interface NavCalc {
	dtw: number; // m zum Wegpunkt
	btw: number; // rad, Peilung zum Wegpunkt
	xte: number | null; // m, + = Boot rechts (Steuerbord) der Kurslinie → nach Backbord steuern; null ohne Startpunkt
	vmg: number | null; // m/s Richtung Wegpunkt
	passed: boolean; // Lot auf den Wegpunkt überquert
	remain: number; // m bis zum Ende (Wegpunkt + restliche Strecken)
}

/** from = vorheriger Wegpunkt (null bei „Gehe zu“), to = Ziel, rest = Wegpunkte danach */
export function navCalc(pos: LatLon, cog: number | null, sog: number | null, from: LatLon | null, to: LatLon, rest: LatLon[] = []): NavCalc {
	const dtw = gcDist(pos, to), btw = gcBearing(pos, to);
	let xte: number | null = null, passed = false;
	if (from) {
		const [tx, ty] = toLocal(from, to), [px, py] = toLocal(from, pos);
		const len = Math.hypot(tx, ty);
		if (len > 1) {
			xte = (px * ty - py * tx) / len; // Kreuzprodukt: + = rechts der Linie
			passed = (px * tx + py * ty) / len > len;
		}
	}
	let remain = dtw;
	for (let i = 0, a = to; i < rest.length; a = rest[i++]) remain += gcDist(a, rest[i]);
	const vmg = sog != null && cog != null ? sog * Math.cos(cog - btw) : null;
	return { dtw, btw, xte, vmg, passed, remain };
}

/** Einstieg in eine Route: Ziel = Endpunkt der Strecke, der das Boot am nächsten ist (am Start: Punkt 1) */
export function startLeg(pts: LatLon[], pos: LatLon | null): number {
	if (!pos || pts.length < 2) return 1;
	let best = 1, bestD = Infinity;
	for (let i = 1; i < pts.length; i++) {
		const [tx, ty] = toLocal(pts[i - 1], pts[i]), [px, py] = toLocal(pts[i - 1], pos);
		const l2 = tx * tx + ty * ty || 1;
		const k = Math.max(0, Math.min(1, (px * tx + py * ty) / l2));
		const d = Math.hypot(px - k * tx, py - k * ty);
		if (d < bestD - 1) (bestD = d), (best = k >= 0.999 && i < pts.length - 1 ? i + 1 : i);
	}
	return best;
}
