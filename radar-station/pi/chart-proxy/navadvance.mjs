// Route automatisch weiterschalten (läuft auf dem Pi, eine Stelle für alle Geräte).
// Regeln wie bisher in der App: Lot durch den Ziel-Wegpunkt überquert oder näher als ⅓ Ankunftskreis → nächster Wegpunkt.
const R = 6371000, D = Math.PI / 180;
/** ebene Näherung in Metern (x Ost, y Nord) von a nach b */
const loc = (a, b) => [(b.lon - a.lon) * D * R * Math.cos(a.lat * D), (b.lat - a.lat) * D * R];

/**
 * @param nav {route, leg, goto, arrive?}  @param routes [{id, pts:[{lat,lon}]}]  @param pos {lat, lon} | null
 * @returns neuer Navigationsstand oder null (nichts zu ändern)
 */
export function advanceNav(nav, routes, pos) {
	if (!nav?.route) return null;
	const r = routes.find((x) => x.id === nav.route);
	if (!r) return routes.length ? { ...nav, route: null, leg: 1 } : null; // Route gelöscht → Navigation aus
	if (!pos || r.pts.length < 2) return null;
	const idx = Math.max(1, Math.min(r.pts.length - 1, nav.leg));
	if (idx === r.pts.length - 1) return null; // letzter Wegpunkt: bleibt stehen
	const from = r.pts[idx - 1], to = r.pts[idx];
	const [tx, ty] = loc(from, to), [px, py] = loc(from, pos);
	const len = Math.hypot(tx, ty);
	const passed = len > 1 && (px * tx + py * ty) / len > len;
	const dtw = Math.hypot(...loc(pos, to));
	return passed || dtw < (nav.arrive ?? 185) / 3 ? { ...nav, leg: idx + 1 } : null;
}
