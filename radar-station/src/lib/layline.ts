// Wende-/Halsenhilfe: liegt das Ziel in Luv (Kreuz) oder Lee (Vorwind-Kreuz), wie weit ist es auf dem
// aktuellen Bug bis zur Layline des anderen Bugs? Ebene Näherung (toLocal), für Ziele bis einige 10 sm genau genug.
import { normPi, toLocal, type LatLon } from './geo';

export interface Layline {
	mode: 'direct' | 'beat' | 'run';
	/** aktueller Bug: Wind von Steuerbord (stbd) oder Backbord (port) */
	tack: 'stbd' | 'port';
	/** Kurs (rad) auf dem aktuellen Bug (Soll nach Winkel, nicht COG) */
	hdg: number;
	/** Kurs (rad) auf dem anderen Bug, nach der Wende/Halse */
	otherHdg: number;
	/** Strecke (m) auf dem aktuellen Bug bis zur Layline des anderen Bugs (Ziel liegt im Kreuzsektor → immer voraus) */
	toLayline: number;
	/** Strecke (m) danach auf dem anderen Bug bis zum Ziel */
	after: number;
}

/**
 * @param twd wahre Windrichtung (rad, woher)  @param cog aktueller Kurs (rad)
 * @param upTwa Am-Wind-Winkel (rad)  @param downTwa Vorwind-Winkel (rad, z. B. 150°)
 */
export function layline(pos: LatLon, dest: LatLon, twd: number, cog: number, upTwa: number, downTwa: number): Layline | null {
	const [dx, dy] = toLocal(pos, dest);
	if (Math.hypot(dx, dy) < 1) return null;
	const brg = Math.atan2(dx, dy);
	const rel = Math.abs(normPi(brg - twd)); // 0 = Ziel genau in Luv
	const tack = normPi(twd - cog) >= 0 ? 'stbd' : 'port';
	const mode = rel < upTwa ? 'beat' : rel > downTwa ? 'run' : 'direct';
	const A = mode === 'run' ? downTwa : upTwa;
	// Wind von Steuerbord → Kurs = TWD − Winkel; anderer Bug = TWD + Winkel
	const hc = tack === 'stbd' ? twd - A : twd + A;
	const ho = tack === 'stbd' ? twd + A : twd - A;
	if (mode === 'direct') return { mode, tack, hdg: hc, otherHdg: ho, toLayline: 0, after: 0 };
	// Boot + s·u(hc) = Ziel − r·u(ho), r ≥ 0: Schnittpunkt aktueller Bug × Layline des anderen Bugs durchs Ziel
	const [ux, uy] = [Math.sin(hc), Math.cos(hc)], [vx, vy] = [Math.sin(ho), Math.cos(ho)];
	const det = ux * vy - uy * vx;
	if (Math.abs(det) < 1e-6) return null;
	const s = (dx * vy - dy * vx) / det;
	const r = (ux * dy - uy * dx) / det;
	return { mode, tack, hdg: hc, otherHdg: ((ho % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), toLayline: s, after: Math.abs(r) };
}
