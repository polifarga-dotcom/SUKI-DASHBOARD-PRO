// Shelly-Schalter im Bord-LAN über den chart-proxy (/tiles/api/shelly)
export interface Shelly {
	id: string;
	name: string;
	model: string;
	on: boolean | null;
	w: number | null;
	ok: boolean;
}
export const shelly = $state({ devices: [] as Shelly[], loaded: false, busy: '' as string, err: '', scanning: false });

const API = '/tiles/api/shelly';

export async function loadShelly() {
	const j = await fetch(API, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	if (j && !shelly.busy) shelly.devices = j.devices;
	shelly.loaded = true;
}

export async function switchShelly(id: string, on: boolean) {
	shelly.busy = id;
	shelly.err = '';
	const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, on }) }).catch(() => null);
	if (r?.ok) shelly.devices = shelly.devices.map((d) => (d.id === id ? { ...d, on } : d));
	else shelly.err = 'Switching failed';
	shelly.busy = '';
}

export async function scanShelly() {
	shelly.scanning = true;
	const j = await fetch(`${API}/scan`, { method: 'POST' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	if (j) shelly.devices = j.devices;
	shelly.scanning = false;
}
