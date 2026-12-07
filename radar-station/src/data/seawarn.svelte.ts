import { settings } from '../lib/settings.svelte';
// Offizielle Seewetter-Warnungen (WMO/GMDSS) vom Pi (/tiles/api/seawarn), alle 30 min für die METAREA am Schiffsort
export interface SeaArea { area: string; text: string; bft: number; nm: number | null; near: boolean }
export interface SeaPart { src: string; head: string; text: string; areas: SeaArea[] }
export const seawarn = $state({ d: null as null | { metarea: number | null; at?: number; date?: string | null; parts: SeaPart[] }, err: '' });

async function load() {
	try {
		const r = await fetch('/tiles/api/seawarn', { cache: 'no-store' });
		const j = await r.json();
		if (!r.ok) throw new Error(j?.error ?? String(r.status));
		seawarn.d = j;
		seawarn.err = '';
	} catch (e) {
		seawarn.err = String((e as Error).message ?? e);
	}
}
export function startSeaWarn() {
	load();
	const iv = setInterval(load, 30 * 60e3);
	return () => clearInterval(iv);
}
/** Gebietswarnungen in Bootsnähe (ab der eingestellten Bft), je Gebiet die stärkste */
export function nearWarnings() {
	const m = new Map<string, SeaArea>();
	for (const p of seawarn.d?.parts ?? []) for (const a of p.areas) if (a.near && a.bft >= settings.seaWarnBft && (m.get(a.area)?.bft ?? 0) < a.bft) m.set(a.area, a);
	return [...m.values()];
}
