// Küsten- und Tiefendaten auf dem Pi (offline), aktualisiert nur per Knopf (coast-update.mjs):
//   DATA/coastdata/osm/<lat>_<lon>.bin  OSM-Küstenlinie je 1°-Zelle, Int32 [lon1, lat1, lon2, lat2, …] in 1e-5°
//   DATA/coastdata/ne.json              Natural Earth 1:10 Mio. (Rückfall, wenn OSM fehlt), 1e-4°
//   DATA/coastdata/gebco.tif            GEBCO 2026, globales Höhenraster 15″ (BigTIFF, Deflate-Kacheln + Übersichten)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** kleiner LRU-Cache */
function lru(max) {
	const m = new Map();
	return {
		get(k, make) {
			if (m.has(k)) {
				const v = m.get(k);
				m.delete(k);
				m.set(k, v);
				return v;
			}
			const v = make();
			m.set(k, v);
			if (m.size > max) m.delete(m.keys().next().value);
			return v;
		}
	};
}

export const cellFile = (la, lo) => `${la}_${lo}.bin`;

/** Küstenzellen: OSM, sonst Natural Earth; cells(la, lo) → { q, s } */
export function coastCells(dir) {
	const osmDir = path.join(dir, 'osm');
	const hasOsm = fs.existsSync(path.join(osmDir, 'done'));
	let ne = null;
	if (!hasOsm) {
		try {
			ne = JSON.parse(fs.readFileSync(path.join(dir, 'ne.json'), 'utf8'));
		} catch {
			ne = null;
		}
	}
	if (!hasOsm && !ne) return null;
	const cache = lru(400);
	const cells = hasOsm
		? (la, lo) =>
				cache.get(`${la},${lo}`, () => {
					try {
						const b = fs.readFileSync(path.join(osmDir, cellFile(la, lo)));
						return { q: 1e5, s: new Int32Array(b.buffer, b.byteOffset, b.length >> 2) };
					} catch {
						return null; // keine Küste in dieser Zelle
					}
				})
		: (la, lo) => (ne[`${la},${lo}`] ? { q: 1e4, s: ne[`${la},${lo}`] } : null);
	cells.source = hasOsm ? 'osm' : 'ne';
	return cells;
}

// ── GEBCO (BigTIFF) ──
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 11: 4, 12: 8, 16: 8 };
function readIfds(fd) {
	const rd = (pos, len) => {
		const b = Buffer.alloc(len);
		fs.readSync(fd, b, 0, len, pos);
		return b;
	};
	const h = rd(0, 16);
	if (h.toString('latin1', 0, 2) !== 'II' || h.readUInt16LE(2) !== 43) throw new Error('not a little-endian BigTIFF');
	let off = Number(h.readBigUInt64LE(8));
	const levels = [];
	while (off) {
		const n = Number(rd(off, 8).readBigUInt64LE(0));
		const b = rd(off + 8, n * 20 + 8);
		const tag = {};
		for (let i = 0; i < n; i++) {
			const p = i * 20, id = b.readUInt16LE(p), ty = b.readUInt16LE(p + 2), cnt = Number(b.readBigUInt64LE(p + 4));
			const sz = (TYPE_SIZE[ty] ?? 1) * cnt;
			const raw = sz <= 8 ? b.subarray(p + 12, p + 12 + sz) : rd(Number(b.readBigUInt64LE(p + 12)), sz);
			const arr = [];
			for (let j = 0; j < cnt; j++)
				arr.push(ty === 3 ? raw.readUInt16LE(2 * j) : ty === 4 ? raw.readUInt32LE(4 * j) : ty === 16 ? Number(raw.readBigUInt64LE(8 * j)) : ty === 12 ? raw.readDoubleLE(8 * j) : raw[j]);
			tag[id] = arr;
		}
		if (tag[259]?.[0] !== 8 || tag[258]?.[0] !== 16) throw new Error('expected 16-bit deflate tiles');
		levels.push({ w: tag[256][0], h: tag[257][0], tw: tag[322][0], th: tag[323][0], offs: tag[324], cnts: tag[325], pred: tag[317]?.[0] ?? 1 });
		off = Number(b.readBigUInt64LE(n * 20));
	}
	return levels;
}

/** GEBCO-Raster: depth(lat, lon) → Höhe m (Wasser negativ); level 0 = volle Auflösung, höhere = Übersichten */
export function gebco(file) {
	if (!fs.existsSync(file)) return null;
	const fd = fs.openSync(file, 'r');
	const levels = readIfds(fd);
	const cache = lru(96); // à 512 KB entpackt
	const tile = (L, ti) =>
		cache.get(`${L}:${ti}`, () => {
			const lv = levels[L], n = lv.cnts[ti];
			if (!n) return null;
			const b = Buffer.alloc(n);
			fs.readSync(fd, b, 0, n, lv.offs[ti]);
			const raw = zlib.inflateSync(b);
			const a = new Int16Array(raw.buffer, raw.byteOffset, raw.length >> 1);
			if (lv.pred === 2) for (let r = 0; r < lv.th; r++) for (let c = 1; c < lv.tw; c++) a[r * lv.tw + c] += a[r * lv.tw + c - 1];
			return a;
		});
	const sample = (L, lat, lon) => {
		const lv = levels[L];
		const col = Math.min(lv.w - 1, Math.max(0, Math.floor(((lon + 180) / 360) * lv.w)));
		const row = Math.min(lv.h - 1, Math.max(0, Math.floor(((90 - lat) / 180) * lv.h)));
		const tx = Math.floor(col / lv.tw), ty = Math.floor(row / lv.th);
		const t = tile(L, ty * Math.ceil(lv.w / lv.tw) + tx);
		return t ? t[(row % lv.th) * lv.tw + (col % lv.tw)] : null;
	};
	const depth = (lat, lon) => (Number.isFinite(lat) && Number.isFinite(lon) ? sample(0, lat, lon) : null);
	depth.sample = sample;
	depth.levels = levels;
	depth.close = () => fs.closeSync(fd);
	return depth;
}

// ── Tiefen-Ebene: Web-Mercator-Kachel 256 px → PNG (Land durchsichtig, Tiefenstufen blau, Stufengrenzen als Linien) ──
const BANDS = [
	[2, [214, 74, 74, 170]], // 0–2 m: rötlich, Vorsicht
	[5, [240, 170, 80, 150]],
	[10, [150, 205, 240, 140]],
	[20, [120, 185, 230, 125]],
	[50, [90, 160, 215, 110]],
	[100, [65, 135, 200, 100]],
	[200, [45, 110, 185, 90]],
	[1000, [30, 85, 165, 80]],
	[Infinity, [20, 60, 140, 70]]
];
const band = (z) => (z >= 0 ? -1 : BANDS.findIndex(([d]) => -z <= d));

/** Kachelzeilen → PNG (RGBA, ohne Filter) */
export function png(w, h, rgba) {
	const crc = (buf) => {
		let c = ~0;
		for (const x of buf) {
			c ^= x;
			for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
		}
		return ~c >>> 0;
	};
	const chunk = (type, data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
		const c = Buffer.alloc(4);
		c.writeUInt32BE(crc(td));
		return Buffer.concat([len, td, c]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr.set([8, 6, 0, 0, 0], 8);
	const raw = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export function depthTile(depth, z, x, y, size = 256) {
	// passende Übersichtsstufe: Rasterpunkt ≈ Pixel (volle Auflösung 1/240°)
	const degPerPx = 360 / (size * 2 ** z);
	let L = 0;
	while (L + 1 < depth.levels.length && 360 / depth.levels[L + 1].w <= degPerPx) L++;
	const n = 2 ** z;
	const lon = (px) => ((x + px / size) / n) * 360 - 180;
	const lat = (py) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py / size)) / n))) * 180) / Math.PI;
	const bands = new Int8Array(size * size);
	const lons = Array.from({ length: size }, (_, i) => lon(i + 0.5));
	for (let py = 0; py < size; py++) {
		const la = lat(py + 0.5);
		for (let px = 0; px < size; px++) {
			const v = depth.sample(L, la, lons[px]);
			bands[py * size + px] = v == null ? -1 : band(v);
		}
	}
	const rgba = new Uint8Array(size * size * 4);
	for (let i = 0; i < size * size; i++) {
		const b = bands[i];
		if (b < 0) continue;
		const [r, g, bl, a] = BANDS[b][1];
		// Linie an Stufengrenzen (rechts/unten Nachbar anders) → dunkler und deckender
		const px = i % size;
		const edge = (px + 1 < size && bands[i + 1] !== b && bands[i + 1] >= 0) || (i + size < size * size && bands[i + size] !== b && bands[i + size] >= 0);
		rgba.set(edge ? [r * 0.55, g * 0.55, bl * 0.6, 230] : [r, g, bl, a], i * 4);
	}
	return png(size, size, rgba);
}

// ── Küsten-Ebene: OSM-Küstenlinie (bzw. Natural Earth) als Linie auf durchsichtiger Kachel ──
const COAST_RGBA = [255, 40, 200, 255]; // Standard magenta: hebt sich von heller und dunkler Karte ab
/** Linienfarbe aus „rrggbb“ (App-Einstellung), sonst Standard */
export const coastRgba = (hex) => (/^[0-9a-f]{6}$/i.test(hex ?? '') ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(255) : COAST_RGBA);
export const COAST_MIN_Z = 7; // darunter zu viele 1°-Zellen je Kachel → leere Kachel
export function coastTile(cells, z, x, y, size = 256, rgbaColor = COAST_RGBA) {
	const rgba = new Uint8Array(size * size * 4);
	if (z >= COAST_MIN_Z) {
		const n = 2 ** z;
		const px = (lon) => ((lon + 180) / 360) * n * size - x * size;
		const py = (lat) => ((1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2) * n * size - y * size;
		const lon0 = (x / n) * 360 - 180, lon1 = ((x + 1) / n) * 360 - 180;
		const lat = (t) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * t) / n))) * 180) / Math.PI;
		const lat0 = lat(y + 1), lat1 = lat(y);
		const dot = (X, Y) => {
			for (let dy = -1; dy < 2; dy++)
				for (let dx = -1; dx < 2; dx++) {
					const xx = X + dx, yy = Y + dy;
					if (xx >= 0 && yy >= 0 && xx < size && yy < size) rgba.set(rgbaColor, (yy * size + xx) * 4);
				}
		};
		for (let la = Math.floor(lat0); la <= Math.floor(lat1); la++)
			for (let lo = Math.floor(lon0); lo <= Math.min(179, Math.floor(lon1)); lo++) {
				const c = cells(la, lo);
				if (!c) continue;
				const { q, s } = c;
				for (let i = 0; i + 3 < s.length; i += 4) {
					const x1 = px(s[i] / q), y1 = py(s[i + 1] / q), x2 = px(s[i + 2] / q), y2 = py(s[i + 3] / q);
					if (Math.max(x1, x2) < -2 || Math.min(x1, x2) > size + 2 || Math.max(y1, y2) < -2 || Math.min(y1, y2) > size + 2) continue;
					const steps = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1))) || 1;
					for (let k = 0; k <= steps; k++) dot(Math.round(x1 + ((x2 - x1) * k) / steps), Math.round(y1 + ((y2 - y1) * k) / steps));
				}
			}
	}
	return png(size, size, rgba);
}
