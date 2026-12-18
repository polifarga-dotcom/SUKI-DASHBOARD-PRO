// Wegpunkt-Kennung, gleich in Routenliste, Routenprüfung und Karte: kurzer eigener Name, sonst WP01, WP02 …
export function wpName(pts: { name?: string }[], i: number): string {
	const n = pts[i]?.name;
	return n && n.length <= 24 ? n : `WP${String(i + 1).padStart(2, '0')}`;
}
