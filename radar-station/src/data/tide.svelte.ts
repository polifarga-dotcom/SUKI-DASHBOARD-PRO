// Gezeiten am Schiffsort vom Pi (/tiles/api/tide, Open-Meteo-Meerespegel, dort 6 h zwischengespeichert)
export interface TidePt { t: number; h: number }
export interface TideExt extends TidePt { hi: boolean }
export const tide = $state({ d: null as null | { pts: TidePt[]; ext: TideExt[]; range: number }, err: '', t: 0 });

let started = false;
async function load() {
	try {
		const r = await fetch('/tiles/api/tide', { cache: 'no-store' });
		const j = await r.json();
		if (!r.ok) throw new Error(j?.error ?? String(r.status));
		tide.d = j;
		tide.err = '';
		tide.t = Date.now();
	} catch (e) {
		tide.err = String((e as Error).message ?? e);
	}
}
/** einmal starten (Instrumente-Tab), danach alle 30 min */
export function startTide() {
	if (started) return;
	started = true;
	load();
	setInterval(load, 30 * 60e3);
}

/** Pegel zur Zeit t (linear zwischen den Stundenwerten) */
export function tideAt(pts: TidePt[], t: number): number | null {
	const i = pts.findIndex((p) => p.t > t);
	if (i <= 0) return null;
	const a = pts[i - 1], b = pts[i];
	return a.h + ((b.h - a.h) * (t - a.t)) / (b.t - a.t);
}
