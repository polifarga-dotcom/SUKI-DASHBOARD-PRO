// Strömung (Set = wohin, Drift = Stärke): von SignalK, wenn ein Gerät sie liefert, sonst aus
// Fahrt über Grund (SOG/COG) minus Fahrt durchs Wasser (STW/Steuerkurs), über etwa eine Minute geglättet.
// Ohne frische Logge (STW) gibt es keinen Strom – ehrlich „nichts“ statt SOG/COG.
import { own, inst } from '../data/signalk.svelte';

const FRESH = 10000;
const TAU = 60000; // ms Glättung
const fresh = (p: string) => {
	const x = inst[p];
	return x && Date.now() - x.t < FRESH ? x.v : null;
};

/** Strom als Vektor-Differenz über Grund − durchs Wasser; Winkel rad, Fahrten m/s */
export function calcCurrent(sog: number, cog: number, stw: number, hdg: number) {
	const x = sog * Math.sin(cog) - stw * Math.sin(hdg);
	const y = sog * Math.cos(cog) - stw * Math.cos(hdg);
	return { set: (Math.atan2(x, y) + 2 * Math.PI) % (2 * Math.PI), drift: Math.hypot(x, y) };
}

let sm: { x: number; y: number; t: number } | null = null;

/** aktueller Strom oder null; src: 'sk' = von SignalK, 'calc' = berechnet */
export function currentNow(): { set: number; drift: number; src: 'sk' | 'calc' } | null {
	const d = fresh('environment.current.drift'), s = fresh('environment.current.setTrue');
	if (d != null && s != null) return { set: s, drift: d, src: 'sk' };
	const stw = fresh('navigation.speedThroughWater');
	if (stw == null || own.sog == null || own.cog == null || own.hdg == null || Date.now() - own.hdgT > FRESH) {
		sm = null;
		return null;
	}
	const c = calcCurrent(own.sog, own.cog, stw, own.hdg);
	const x = c.drift * Math.sin(c.set), y = c.drift * Math.cos(c.set), now = Date.now();
	if (!sm || now - sm.t > 10 * TAU) sm = { x, y, t: now };
	else {
		const k = 1 - Math.exp(-(now - sm.t) / TAU);
		sm = { x: sm.x + (x - sm.x) * k, y: sm.y + (y - sm.y) * k, t: now };
	}
	return { set: (Math.atan2(sm.x, sm.y) + 2 * Math.PI) % (2 * Math.PI), drift: Math.hypot(sm.x, sm.y), src: 'calc' };
}
