// Steuer-Fadenkreuz: Zielkurs (roter Punkt) und Fahrtverhältnis (Linie bis zum Horizont).
// Am Wind/vor dem Wind: bester TWA aus der Polare auf dem aktuellen Bug; mit aktivem Wegpunkt dessen Peilung.
import { bestAngles, polarSpeed, type Polar } from './polar';
import { D2R, KN, normPi } from './geo';

export interface SteerIn {
	hdg: number; // rad, rechtweisend
	twa: number | null; // rad, + = Wind von Steuerbord
	tws: number | null; // m/s
	speed: number | null; // m/s (STW, sonst SOG)
	polar: Polar | null;
	brg: number | null; // rad, Peilung zum aktiven Wegpunkt
	fallback: { up: number; down: number }; // Grad, ohne Polare
}
export interface SteerOut {
	mode: 'up' | 'down' | 'reach' | 'wpt';
	/** Abweichung Ziel − Bug (rad): + = Punkt rechts, nach Steuerbord drehen */
	off: number | null;
	targetTwa: number | null; // Grad
	targetBsp: number | null; // kn
	/** Fahrt / Sollfahrt, 0–1 (1 = Horizont) */
	ratio: number | null;
}

export function steerTarget(s: SteerIn): SteerOut {
	const tws = s.tws == null ? null : s.tws / KN;
	const best = s.polar && tws != null ? bestAngles(s.polar, tws) : null;
	const up = best?.up.twa ?? s.fallback.up, down = best?.down.twa ?? s.fallback.down;
	let mode: SteerOut['mode'], off: number | null = null, targetTwa: number | null = null, targetBsp: number | null = null;
	if (s.brg != null) {
		mode = 'wpt';
		off = normPi(s.brg - s.hdg);
		// Sollfahrt auf dem Kurs zum Wegpunkt (TWA dort)
		if (s.polar && tws != null && s.twa != null) targetBsp = polarSpeed(s.polar, Math.abs(normPi(s.twa + s.hdg - s.brg)) / D2R, tws);
	} else if (s.twa == null) {
		mode = 'reach';
	} else {
		const a = Math.abs(s.twa) / D2R, side = Math.sign(s.twa) || 1;
		// shortcut: zwischen den besten Winkeln (Raumschots) kein Zielwinkel, nur Sollfahrt am aktuellen TWA
		mode = a < (up + down) / 2 - 30 ? 'up' : a > (up + down) / 2 + 30 ? 'down' : 'reach';
		if (mode === 'reach') {
			off = 0;
			if (s.polar && tws != null) targetBsp = polarSpeed(s.polar, a, tws);
		} else {
			targetTwa = mode === 'up' ? up : down;
			// Ziel-Bug = TWD − TWA_soll auf dem gleichen Bug; TWD = Bug + TWA
			off = normPi(s.twa - side * targetTwa * D2R);
			targetBsp = best ? (mode === 'up' ? best.up.bsp : best.down.bsp) : null;
		}
	}
	const ratio = targetBsp && s.speed != null ? Math.max(0, Math.min(1, s.speed / KN / targetBsp)) : null;
	return { mode, off, targetTwa, targetBsp, ratio };
}
