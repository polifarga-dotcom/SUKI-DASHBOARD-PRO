// Fusion-Radio über den chart-proxy (/tiles/api/fusion): Zustand lesen, Befehle schicken, SignalK-Freigabe anstoßen.
export interface Radio {
	on: boolean;
	t: number | null;
	source: number | null;
	sources: { id: number; name: string }[];
	playing: string | null;
	track: { name: string | null; artist: string | null; album: string | null; elapsed: number | null; length: number | null } | null;
	station: string | null;
	freq: number | null;
	zones: { id: string; name: string | null; vol: number | null; muted: boolean | null }[];
}
export type Auth = 'none' | 'pending' | 'ok' | 'denied';

export const fusion = $state({ radio: null as Radio | null, auth: 'none' as Auth, loaded: false, err: '' });

const API = '/tiles/api/fusion';

export async function loadFusion() {
	const j = await fetch(API, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	if (j) Object.assign(fusion, { radio: j.radio, auth: j.auth });
	fusion.loaded = true;
}

export async function fusionCmd(cmd: string, value?: unknown, zone?: string) {
	fusion.err = '';
	const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cmd, value, zone }) }).catch(() => null);
	if (!r?.ok) fusion.err = r?.status === 403 ? 'Not authorized in SignalK' : 'Command failed'; // Anzeigetext (übersetzt im Tab)
	setTimeout(loadFusion, 600); // Radio meldet den neuen Zustand kurz danach
}

export async function requestFusionAuth() {
	const j = await fetch(`${API}/auth`, { method: 'POST' }).then((r) => r.json()).catch(() => null);
	if (j?.auth) fusion.auth = j.auth;
}
