// Einstellungen je Gerät auf dem Pi (devprefs.json): Instrumenten-Boxen auf der Karte und ihre Lage.
// Schlüssel = zufällige Geräte-ID aus dem Browser (localStorage), nicht der Gerätename der Sicherung.
export const DEV_ID = /^[\w-]{4,40}$/;
export const MAX_DEVICES = 50;

/** Eingabe prüfen: mapBoxes = Box-IDs, pos = Box-ID → [x, y] als Anteil der Kartenfläche (0…1) */
export function cleanPrefs(p) {
	const id = (x) => typeof x === 'string' && /^[a-z0-9]{1,12}$/.test(x);
	const mapBoxes = Array.isArray(p?.mapBoxes) ? [...new Set(p.mapBoxes.filter(id))].slice(0, 40) : [];
	const pos = {};
	for (const [k, v] of Object.entries(p?.pos ?? {})) {
		if (!id(k) || !Array.isArray(v) || v.length !== 2) continue;
		const [x, y] = v.map(Number);
		if (Number.isFinite(x) && Number.isFinite(y)) pos[k] = [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
	}
	return { mapBoxes, pos };
}
