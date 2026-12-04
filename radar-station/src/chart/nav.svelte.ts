// Aktive Navigation („Route fahren“ / „Gehe zu“). Der Zustand liegt auf dem Pi, damit alle Geräte dasselbe Ziel zeigen.
// Nur Anzeige und Alarme – an den Autopiloten wird nichts gesendet (kein Schreiben in SignalK).
import { own } from '../data/signalk.svelte';
import { settings } from '../lib/settings.svelte';
import { navCalc, startLeg } from '../lib/nav';
import type { LatLon } from '../lib/geo';
import { rt } from './routes.svelte';

export interface NavState {
	route: string | null; // Routen-ID
	leg: number; // Index des Ziel-Wegpunkts in der Route
	goto: (LatLon & { name?: string }) | null; // einzelner Wegpunkt
}
export const nav: NavState = $state({ route: null, leg: 1, goto: null });
const URL_ = '/tiles/api/nav';

async function push() {
	await fetch(URL_, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify($state.snapshot(nav)) }).catch(() => null);
}
async function load() {
	const r = await fetch(URL_, { cache: 'no-store' }).catch(() => null);
	if (r?.ok) Object.assign(nav, await r.json());
}
export function startNav() {
	load();
	const t = setInterval(load, 15e3);
	return () => clearInterval(t);
}

export function navRoute(id: string, leg?: number) {
	const r = rt.list.find((x) => x.id === id);
	if (!r) return;
	Object.assign(nav, { route: id, goto: null, leg: leg ?? startLeg(r.pts, own.pos) });
	push();
}
export function navGoto(p: LatLon, name?: string) {
	Object.assign(nav, { route: null, leg: 1, goto: { lat: p.lat, lon: p.lon, name: name ?? '' } });
	push();
}
export function navStop() {
	Object.assign(nav, { route: null, leg: 1, goto: null });
	push();
}
export function navSkip(dir: 1 | -1) {
	const r = rt.list.find((x) => x.id === nav.route);
	if (!r) return;
	const leg = Math.max(1, Math.min(r.pts.length - 1, nav.leg + dir));
	if (leg !== nav.leg) (nav.leg = leg), push();
}

/** aktuelles Ziel mit Rechenwerten, null wenn keine Navigation läuft oder keine Position da ist */
export function navNow() {
	let from: LatLon | null = null, to: LatLon & { name?: string }, name: string, rest: LatLon[] = [], last = true, idx = 0, total = 1;
	let route: { id: string; name: string; color: string } | null = null;
	if (nav.goto) {
		to = nav.goto;
		name = nav.goto.name || 'WP';
	} else {
		const r = rt.list.find((x) => x.id === nav.route);
		if (!r || r.pts.length < 2) return null;
		idx = Math.max(1, Math.min(r.pts.length - 1, nav.leg));
		from = r.pts[idx - 1];
		to = r.pts[idx];
		rest = r.pts.slice(idx + 1);
		name = to.name && to.name.length <= 24 ? to.name : `WP${String(idx + 1).padStart(2, '0')}`;
		last = idx === r.pts.length - 1;
		total = r.pts.length;
		route = r;
	}
	if (!own.pos) return null;
	const c = navCalc(own.pos, own.cog, own.sog, from, to, rest);
	const next = rest[0] ?? null;
	return { from, to, name, last, idx, total, route, next, c };
}

/** jede Sekunde: Wegpunkt erreicht (Lot überquert oder sehr nah) → nächste Strecke */
export function navTick() {
	if (!nav.route) return;
	if (rt.list.length && !rt.list.some((x) => x.id === nav.route)) return navStop(); // Route gelöscht
	const n = navNow();
	if (n && !n.last && (n.c.passed || n.c.dtw < settings.navArrive / 3)) {
		nav.leg = n.idx + 1;
		push();
	}
}
