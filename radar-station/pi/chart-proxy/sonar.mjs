// SUKI Sonar: eigene Echolot-Lotungen als Datenbank (eine JSONL-Datei je UTC-Monat, Zeile [t, lat, lon, Tiefe m]).
// Tiefe so, wie SignalK sie liefert (unter Geber, sonst unter Kiel/Oberfläche) – keine Gezeitenkorrektur.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { png } from './coastdata.mjs';

const R = Math.PI / 180;
/** Abstand in m (kurze Strecken) */
export function distM(a, b) {
	const dy = (b.lat - a.lat) * 111195, dx = (b.lon - a.lon) * 111195 * Math.cos(a.lat * R);
	return Math.hypot(dx, dy);
}
const ok = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon) && Math.abs(p.lat) <= 85 && Math.abs(p.lon) <= 180 && Number.isFinite(p?.depth) && p.depth > 0.3 && p.depth < 500;
const cellKey = (lat, lon) => `${Math.floor(lat * 20)}:${Math.floor(lon * 20)}`; // 0,05°-Zellen für schnelle Kacheln

export function sonarStore(dir, { minM = 15 } = {}) {
	const cells = new Map(); // cellKey → [[lat, lon, depth], …]
	let size = 0, last = null;
	const index = (lat, lon, d) => {
		const k = cellKey(lat, lon);
		if (!cells.has(k)) cells.set(k, []);
		cells.get(k).push([lat, lon, d]);
		size++;
	};
	return {
		get size() {
			return size;
		},
		async init() {
			await fs.mkdir(dir, { recursive: true });
			for (const f of (await fs.readdir(dir)).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f)).sort())
				for (const l of (await fs.readFile(path.join(dir, f), 'utf8')).split('\n')) {
					try {
						const [t, lat, lon, d] = JSON.parse(l);
						if (ok({ lat, lon, depth: d })) (index(lat, lon, d), (last = { t, lat, lon }));
					} catch {
						/* leere oder kaputte Zeile */
					}
				}
		},
		/** Lotung speichern, wenn gültig und mindestens minM vom letzten gespeicherten Punkt entfernt; true = gespeichert */
		async add(p) {
			if (!ok(p) || (last && distM(last, p) < minM)) return false;
			const t = p.t ?? Date.now();
			const row = [t, Math.round(p.lat * 1e6) / 1e6, Math.round(p.lon * 1e6) / 1e6, Math.round(p.depth * 10) / 10];
			await fs.appendFile(path.join(dir, `${new Date(t).toISOString().slice(0, 7)}.jsonl`), JSON.stringify(row) + '\n');
			index(row[1], row[2], row[3]);
			last = { t, lat: row[1], lon: row[2] };
			return true;
		},
		/** Punkte im Gebiet [W, S, O, N] */
		within(w, s, e, n) {
			const out = [];
			for (let a = Math.floor(s * 20); a <= Math.floor(n * 20); a++)
				for (let b = Math.floor(w * 20); b <= Math.floor(e * 20); b++)
					for (const q of cells.get(`${a}:${b}`) ?? []) if (q[0] >= s && q[0] <= n && q[1] >= w && q[1] <= e) out.push(q);
			return out;
		}
	};
}

// Farbstufen wie die Tiefenebene (rot = flach), aber deckend
const BANDS = [
	[2, [214, 50, 50]],
	[5, [240, 150, 40]],
	[10, [235, 220, 60]],
	[20, [120, 210, 120]],
	[50, [70, 180, 230]],
	[100, [50, 120, 220]],
	[Infinity, [90, 70, 200]]
];
export const sonarColor = (d) => BANDS.find(([m]) => d <= m)[1];

/** Kachel 256 px: jede Lotung als Punkt in ihrer Tiefenfarbe, flache Punkte zuletzt (oben) */
export function sonarTile(store, z, x, y, size = 256) {
	const n = 2 ** z;
	const lon = (v) => (v / n) * 360 - 180;
	const lat = (v) => Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n))) / R;
	const pad = 2 / size; // Punkte am Rand der Nachbarkachel mitzeichnen
	const pts = store.within(lon(x - pad), lat(y + 1 + pad), lon(x + 1 + pad), lat(y - pad)).sort((a, b) => b[2] - a[2]);
	const rgba = new Uint8Array(size * size * 4);
	const r = z >= 15 ? 3 : z >= 12 ? 2 : 1;
	for (const [la, lo, d] of pts) {
		const px = Math.floor((((lo + 180) / 360) * n - x) * size);
		const py = Math.floor((((1 - Math.log(Math.tan(la * R) + 1 / Math.cos(la * R)) / Math.PI) / 2) * n - y) * size);
		const c = sonarColor(d);
		for (let dy = -r; dy <= r; dy++)
			for (let dx = -r; dx <= r; dx++) {
				const X = px + dx, Y = py + dy;
				if (X < 0 || Y < 0 || X >= size || Y >= size || dx * dx + dy * dy > r * r + 1) continue;
				const edge = dx * dx + dy * dy > (r - 1) * (r - 1) + 1 && r > 1;
				rgba.set(edge ? [20, 20, 20, 255] : [...c, 255], (Y * size + X) * 4);
			}
	}
	return png(size, size, rgba);
}
