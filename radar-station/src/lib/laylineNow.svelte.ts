// Ziel, Wende-/Halsenwinkel und Layline aus dem aktuellen Zustand – gemeinsam für Instrumente und Karte
import { navNow } from '../chart/nav.svelte';
import { tools } from '../radar/tools.svelte';
import { settings } from './settings.svelte';
import { own } from '../data/signalk.svelte';
import { boat } from '../data/boat.svelte';
import { bestAngles } from './polar';
import { layline } from './layline';
import { D2R, KN } from './geo';
import type { Wind } from './instruments';

export function laylineNow(w: Wind) {
	// Ziel: aktive Navigation (Wegpunkt der Route / Gehe zu) vor dem gewählten Zielmarker
	const n = navNow();
	const dest = n ? { pos: n.to, label: n.name } : (tools.markers.find((m) => m.id === settings.destId) ?? null);
	// Winkel aus der Polare für die aktuelle TWS, sonst die eingestellten
	const polar = boat.polar;
	const b = polar && w.tws != null ? bestAngles(polar, w.tws / KN) : null;
	const ang = b ? { up: b.up.twa, down: b.down.twa, polar: true } : { up: settings.tackTwa, down: settings.gybeTwa, polar: false };
	const lay = dest && own.pos && w.twd != null && own.cog != null ? layline(own.pos, dest.pos, w.twd, own.cog, ang.up * D2R, ang.down * D2R) : null;
	return { dest, fromNav: !!n, ang, lay };
}
