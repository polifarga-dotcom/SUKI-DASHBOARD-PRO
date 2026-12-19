// Bootsprofil vom Pi (/tiles/api/boat): Name, MMSI, Rufzeichen, Maße, Rumpfform, Geräte-Adressen + Polare.
// Gesetzte Werte haben Vorrang vor SignalK; leere fallen auf SignalK zurück.
import { own, ownLock } from './signalk.svelte';
import { parsePolar, type Polar } from '../lib/polar';

export interface BoatProfile {
	name: string;
	mmsi: string;
	callsign: string;
	loa: number;
	beam: number;
	/** Durchfahrtshöhe (Mastspitze über Wasser) in m, 0 = nicht angegeben */
	airDraft: number;
	hull: 'mono' | 'cat' | 'tri';
	hosts: { starlink: string; cortex: string };
	/** weitere Rechner, die Setup → System herunterfahren kann */
	pis: { name: string; host: string; user: string }[];
}
export const boat = $state({ p: null as BoatProfile | null, polar: null as Polar | null, polarTxt: '' });

function apply(p: BoatProfile) {
	boat.p = p;
	ownLock.name = !!p.name;
	ownLock.mmsi = !!p.mmsi;
	ownLock.dims = true;
	if (p.name) own.name = p.name;
	if (p.mmsi) own.mmsi = p.mmsi;
	own.length = p.loa;
	own.beam = p.beam;
	own.hull = p.hull;
}

export async function loadBoat() {
	const r = await fetch('/tiles/api/boat', { cache: 'no-store' }).catch(() => null);
	if (r?.ok) apply(await r.json());
	await loadPolar();
}
export async function loadPolar() {
	const r = await fetch('/tiles/api/boat/polar', { cache: 'no-store' }).catch(() => null);
	boat.polarTxt = r?.ok ? await r.text() : '';
	boat.polar = boat.polarTxt ? parsePolar(boat.polarTxt) : null;
}
/** speichert geänderte Felder; der Pi prüft und gibt das gültige Profil zurück */
export async function saveBoat(patch: Partial<BoatProfile>) {
	if (!boat.p) return false;
	const r = await fetch('/tiles/api/boat', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...$state.snapshot(boat.p), ...patch }) }).catch(() => null);
	if (r?.ok) apply(await r.json());
	return !!r?.ok;
}
export async function savePolar(txt: string | null) {
	const r = await fetch('/tiles/api/boat/polar', txt == null ? { method: 'DELETE' } : { method: 'PUT', body: txt }).catch(() => null);
	await loadPolar();
	return !!r?.ok;
}

/** Anzeigename: Profil → SignalK → neutral */
export const boatName = () => boat.p?.name || own.name || 'Boat';
