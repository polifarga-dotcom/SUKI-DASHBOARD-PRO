// Einstellungen je Gerät auf dem Pi (/tiles/api/devprefs/<id>): Instrumenten-Boxen frei auf der Karte.
// Die Geräte-ID ist zufällig und bleibt im Browser (localStorage); ohne sie startet das Gerät leer.
const KEY = 'suki.devId';
function devId() {
	try {
		let id = localStorage.getItem(KEY);
		if (!id) localStorage.setItem(KEY, (id = 'dev-' + Math.random().toString(36).slice(2, 12)));
		return id;
	} catch {
		return null; // privater Modus: nichts speichern
	}
}
const ID = devId();

/** pos: Box-ID → [x, y] linke obere Ecke als Anteil der Kartenfläche */
export const mapBoxes = $state({ ids: [] as string[], pos: {} as Record<string, [number, number]>, loaded: false });

export async function loadMapBoxes() {
	if (!ID) return;
	const j = await fetch(`/tiles/api/devprefs/${ID}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	if (j) Object.assign(mapBoxes, { ids: j.mapBoxes ?? [], pos: j.pos ?? {} });
	mapBoxes.loaded = true;
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** nach Änderungen speichern (entprellt, Ziehen erzeugt viele Änderungen) */
export function saveMapBoxes() {
	if (!ID || !mapBoxes.loaded) return; // nie ungeladene (leere) Werte über die gespeicherten schreiben
	clearTimeout(timer);
	const body = JSON.stringify({ mapBoxes: mapBoxes.ids, pos: mapBoxes.pos });
	timer = setTimeout(() => fetch(`/tiles/api/devprefs/${ID}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }).catch(() => {}), 500);
}

export function toggleMapBox(id: string) {
	const on = mapBoxes.ids.includes(id);
	mapBoxes.ids = on ? mapBoxes.ids.filter((x) => x !== id) : [...mapBoxes.ids, id];
	// neue Box links oben unter die vorhandenen stapeln
	if (!on && !mapBoxes.pos[id]) mapBoxes.pos[id] = [0.01, Math.min(0.85, 0.08 + (mapBoxes.ids.length - 1) * 0.11)];
	saveMapBoxes();
}
