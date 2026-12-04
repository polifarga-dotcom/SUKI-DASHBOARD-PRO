// Plotter im Bordnetz: Einstellung (IP, Zielordner) liegt auf dem Pi und gilt für alle Geräte; der Pi lädt die Route per FTP hoch.
const API = '/tiles/api/plotter';
export const plotter = $state({ ip: '', dir: '', loaded: false });

async function call(url: string, init?: RequestInit): Promise<{ ok: boolean; j: Record<string, unknown> }> {
	const r = await fetch(url, init).catch(() => null);
	const j = (await r?.json().catch(() => null)) ?? { error: 'Chart server not reachable' };
	return { ok: !!r?.ok, j };
}

export async function loadPlotter() {
	const { ok, j } = await call(API, { cache: 'no-store' });
	if (ok) Object.assign(plotter, { ip: j.ip ?? '', dir: j.dir ?? '', loaded: true });
}
/** liefert Fehlertext oder '' */
export async function savePlotter(ip: string, dir: string) {
	const { ok, j } = await call(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ip, dir }) });
	if (ok) Object.assign(plotter, { ip: j.ip, dir: j.dir });
	return ok ? '' : String(j.error);
}
export async function testPlotter(): Promise<{ dirs: string[]; error?: undefined } | { error: string; dirs?: undefined }> {
	const { ok, j } = await call(`${API}/test`, { cache: 'no-store' });
	return ok ? { dirs: j.dirs as string[] } : { error: String(j.error) };
}
export async function sendToPlotter(id: string): Promise<{ path: string; error?: undefined } | { error: string; path?: undefined }> {
	const { ok, j } = await call(`${API}/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
	return ok ? { path: String(j.path) } : { error: String(j.error) };
}
