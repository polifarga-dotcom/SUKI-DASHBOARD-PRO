// Vitalwerte des SignalK-Pi (dieser Server) für die Systemwarnung; der Pi misst jede Minute
import type { VitalsRes } from '../lib/vitals';
export const piVitals = $state({ self: null as VitalsRes });

async function load() {
	const j = await fetch('/tiles/api/vitals', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	piVitals.self = j?.self ?? null;
}
export function startVitals() {
	load();
	const iv = setInterval(load, 60e3);
	return () => clearInterval(iv);
}
