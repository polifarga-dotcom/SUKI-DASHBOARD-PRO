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
	const index = (lat, lon, d, t) => {
		const k = cellKey(lat, lon);
		if (!cells.has(k)) cells.set(k, []);
		cells.get(k).push([lat, lon, d, t]);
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
						if (ok({ lat, lon, depth: d })) (index(lat, lon, d, t), (last = { t, lat, lon }));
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
			index(row[1], row[2], row[3], t);
			last = { t, lat: row[1], lon: row[2] };
			return true;
		},
		/** nächste Lotung im Umkreis maxM (m) → { lat, lon, depth, t, dist } oder null */
		near(lat, lon, maxM = 300) {
			const d = maxM / 111195, dl = d / Math.max(0.1, Math.cos(lat * R));
			let best = null;
			for (const [la, lo, dep, t] of this.within(lon - dl, lat - d, lon + dl, lat + d)) {
				const m = distM({ lat, lon }, { lat: la, lon: lo });
				if (m <= maxM && (!best || m < best.dist)) best = { lat: la, lon: lo, depth: dep, t: t ?? null, dist: Math.round(m) };
			}
			return best;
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

// 3×5-Ziffern (Zeilen als Bits, links = 4) für Tiefenzahlen in der Kachel
const FONT = [[7, 5, 5, 5, 7], [2, 6, 2, 2, 7], [7, 1, 7, 4, 7], [7, 1, 7, 1, 7], [5, 5, 7, 1, 1], [7, 4, 7, 1, 7], [7, 4, 7, 5, 7], [7, 1, 2, 2, 2], [7, 5, 7, 5, 7], [7, 5, 7, 1, 7]];
/** Tiefe als Seekarten-Lotung: ganze Meter groß, unter 10 m die Zehntel klein tiefgestellt (7₂ = 7,2 m) → Liste von Glyphen {c, s, dx, dy} und Breite */
export function soundingGlyphs(d) {
	const whole = String(Math.floor(d < 10 ? d : Math.round(d)));
	const out = [];
	let x = 0;
	for (const ch of whole) (out.push({ c: +ch, s: 2, dx: x, dy: 0 }), (x += 8));
	if (d < 10) {
		const t = Math.round((d % 1) * 10) % 10;
		out.push({ c: t, s: 1, dx: x, dy: 6 }), (x += 4);
	}
	return { g: out, w: x - 2, h: 11 };
}
function drawText(rgba, size, X, Y, glyphs) {
	const set = (x, y, c) => x >= 0 && y >= 0 && x < size && y < size && rgba.set(c, (y * size + x) * 4);
	const pix = [];
	for (const { c, s, dx, dy } of glyphs)
		for (let r = 0; r < 5; r++) for (let k = 0; k < 3; k++) if (FONT[c][r] & (4 >> k)) for (let a = 0; a < s; a++) for (let b = 0; b < s; b++) pix.push([X + dx + k * s + b, Y + dy + r * s + a]);
	for (const [x, y] of pix) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) set(x + b, y + a, [255, 255, 255, 255]); // heller Rand
	for (const [x, y] of pix) set(x, y, [15, 25, 45, 255]);
}

/** Kachel 256 px: jede Lotung als Punkt in ihrer Tiefenfarbe, flache Punkte zuletzt (oben) */
export function sonarTile(store, z, x, y, size = 256) {
	const n = 2 ** z;
	const lon = (v) => (v / n) * 360 - 180;
	const lat = (v) => Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n))) / R;
	// Punkte am Rand der Nachbarkacheln mitzeichnen; ab z14 breiter, damit Zahlen über die Kachelgrenze nicht abgeschnitten sind
	// shortcut: Ausdünnen je Kachel – an Kachelgrenzen kann eine Zahl doppelt oder fehlen; bei Bedarf global je Zoom ausdünnen
	const pad = (z >= 14 ? 34 : 2) / size;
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
	// ab Zoom 14 Tiefenzahlen rechts neben den Punkten; flachste zuerst, keine Überlappung (Zahl samt Punkt, Rand 3–5 px)
	if (z >= 14) {
		const boxes = [];
		for (const [la, lo, d] of [...pts].reverse()) {
			const px = Math.floor((((lo + 180) / 360) * n - x) * size) + r + 3;
			const py = Math.floor((((1 - Math.log(Math.tan(la * R) + 1 / Math.cos(la * R)) / Math.PI) / 2) * n - y) * size) - 5;
			const { g, w, h } = soundingGlyphs(d);
			const b = [px - 2 * r - 6, py - 3, px + w + 5, py + h + 3]; // Abstand inkl. eigenem Punkt links
			if (boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
			boxes.push(b);
			drawText(rgba, size, px, py, g);
		}
	}
	return png(size, size, rgba);
}
