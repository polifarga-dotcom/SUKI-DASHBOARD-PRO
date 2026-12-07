// Anomalie-Erkennung vom Pi (/tiles/api/anomaly): gelernte Normalwerte, Abweichungen als Hinweis
export type Anomaly =
	| { id: string; kind: 'dc'; dir: 'hi' | 'lo'; w: number; base: number; h: number; since: number }
	| { id: string; kind: 'eng'; dir: 'hi' | 'lo'; temp: number; base: number; rpm: number; since: number }
	| { id: string; kind: 'rig'; dir: 'hi' | 'lo'; t: number; base: number; since: number }
	| { id: string; kind: 'water' | 'waterFast' | 'fuel'; l: number; since: number }
	| { id: string; kind: 'waterFlow'; lpm: number; l: number; min: number; flow: number; since: number };
export interface Learn { days: number; dcHours: number; engBands: number[]; rigDays: number; rigNeed: number }
/** Durchfluss (l/min) und Meldeschwellen der Anomalie-Erkennung, auf dem Pi gespeichert */
export interface Flow { pumpLpm: number; tapLpm: number; waterFastL: number; waterNightL: number; fuelL: number; rigPct: number; engHotC: number; engColdC: number; dcPct: number }
export const anomaly = $state({ alerts: [] as Anomaly[], learn: null as Learn | null, flow: null as Flow | null });
/** Pumpen-Fördermenge / Hahn-Durchfluss auf dem Pi speichern */
export async function setFlow(f: Flow) {
	const r = await fetch('/tiles/api/anomaly/flow', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) }).catch(() => null);
	if (r?.ok) anomaly.flow = await r.json();
}

async function load() {
	const r = await fetch('/tiles/api/anomaly', { cache: 'no-store' }).catch(() => null);
	if (!r?.ok) return;
	const j = await r.json();
	anomaly.alerts = j.alerts ?? [];
	anomaly.learn = j.learn ?? null;
	anomaly.flow = j.flow ?? null;
}
export function startAnomaly() {
	load();
	const iv = setInterval(load, 60e3);
	return () => clearInterval(iv);
}
