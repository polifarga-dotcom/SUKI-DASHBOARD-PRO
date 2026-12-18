// CM93 (C-MAP v2, wie OpenCPN es liest) → Kachelbilder. Format nach OpenCPN gui/src/cm93.cpp (GPL), für den privaten Bordgebrauch.
// Daten: CM93-Ordner unter DATA/charts (erkannt an CM93OBJ.DIC): <root>/<LLLLOOOO>/<Maßstab Z,A…G>/<s LLL OOOO>.<Maßstab>
import { readFileSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { png } from './coastdata.mjs';

// Byte-Tabelle aus OpenCPN; jedes Byte der Zelldatei ist damit kodiert
const T0 = [
	0xCD, 0xEA, 0xDC, 0x48, 0x3E, 0x6D, 0xCA, 0x7B, 0x52, 0xE1, 0xA4, 0x8E, 0xAB, 0x05, 0xA7, 0x97,
	0xB9, 0x60, 0x39, 0x85, 0x7C, 0x56, 0x7A, 0xBA, 0x68, 0x6E, 0xF5, 0x5D, 0x02, 0x4E, 0x0F, 0xA1,
	0x27, 0x24, 0x41, 0x34, 0x00, 0x5A, 0xFE, 0xCB, 0xD0, 0xFA, 0xF8, 0x6C, 0x74, 0x96, 0x9E, 0x0E,
	0xC2, 0x49, 0xE3, 0xE5, 0xC0, 0x3B, 0x59, 0x18, 0xA9, 0x86, 0x8F, 0x30, 0xC3, 0xA8, 0x22, 0x0A,
	0x14, 0x1A, 0xB2, 0xC9, 0xC7, 0xED, 0xAA, 0x29, 0x94, 0x75, 0x0D, 0xAC, 0x0C, 0xF4, 0xBB, 0xC5,
	0x3F, 0xFD, 0xD9, 0x9C, 0x4F, 0xD5, 0x84, 0x1E, 0xB1, 0x81, 0x69, 0xB4, 0x09, 0xB8, 0x3C, 0xAF,
	0xA3, 0x08, 0xBF, 0xE0, 0x9A, 0xD7, 0xF7, 0x8C, 0x67, 0x66, 0xAE, 0xD4, 0x4C, 0xA5, 0xEC, 0xF9,
	0xB6, 0x64, 0x78, 0x06, 0x5B, 0x9B, 0xF2, 0x99, 0xCE, 0xDB, 0x53, 0x55, 0x65, 0x8D, 0x07, 0x33,
	0x04, 0x37, 0x92, 0x26, 0x23, 0xB5, 0x58, 0xDA, 0x2F, 0xB3, 0x40, 0x5E, 0x7F, 0x4B, 0x62, 0x80,
	0xE4, 0x6F, 0x73, 0x1D, 0xDF, 0x17, 0xCC, 0x28, 0x25, 0x2D, 0xEE, 0x3A, 0x98, 0xE2, 0x01, 0xEB,
	0xDD, 0xBC, 0x90, 0xB0, 0xFC, 0x95, 0x76, 0x93, 0x46, 0x57, 0x2C, 0x2B, 0x50, 0x11, 0x0B, 0xC1,
	0xF0, 0xE7, 0xD6, 0x21, 0x31, 0xDE, 0xFF, 0xD8, 0x12, 0xA6, 0x4D, 0x8A, 0x13, 0x43, 0x45, 0x38,
	0xD2, 0x87, 0xA0, 0xEF, 0x82, 0xF1, 0x47, 0x89, 0x6A, 0xC8, 0x54, 0x1B, 0x16, 0x7E, 0x79, 0xBD,
	0x6B, 0x91, 0xA2, 0x71, 0x36, 0xB7, 0x03, 0x3D, 0x72, 0xC6, 0x44, 0x8B, 0xCF, 0x15, 0x9F, 0x32,
	0xC4, 0x77, 0x83, 0x63, 0x20, 0x88, 0xF6, 0xAD, 0xF3, 0xE8, 0x4A, 0xE9, 0x35, 0x1C, 0x5F, 0x19,
	0x1F, 0x7D, 0x70, 0xFB, 0xD1, 0x51, 0x10, 0xD3, 0x2E, 0x61, 0x9D, 0x5C, 0x2A, 0x42, 0xBE, 0xE6,
];
const DEC = new Uint8Array(256);
T0.forEach((v, i) => (DEC[v ^ 8] = i));
export const ENC = Uint8Array.from(T0, (v) => v ^ 8); // für Tests
const A = 6378388; // Halbachse des CM93-Mercator
const D2R = Math.PI / 180;

/** Wörterbücher: Objektklassen (Nummer → S-57-Name) und Attribute (Nummer → Name, Typ) */
export function loadDict(dir) {
	const read = (n) => {
		for (const f of [n, n.toLowerCase()])
			try {
				return readFileSync(path.join(dir, f), 'latin1');
			} catch {
				/* andere Schreibweise */
			}
		return '';
	};
	const TY = { aFLOAT: 'R', aBYTE: 'B', aSTRING: 'S', aCMPLX: 'C', aLIST: 'L', aWORD10: 'W', aLONG: 'G' };
	const cls = [], attr = [];
	for (const l of read('CM93OBJ.DIC').split(/\r?\n/)) {
		const [n, id] = l.split('|');
		if (n && id) cls[+id] = n.trim();
	}
	for (const l of read('CM93ATTR.DIC').split(/\r?\n/)) {
		if (l.startsWith(';')) continue;
		const [n, id, ty] = l.split('|');
		if (n && id) attr[+id] = { name: n.trim(), t: TY[ty?.trim()] ?? '?' };
	}
	return { cls, attr };
}

// Web-Mercator 0…1 (Kachelpixel = v · 2^z · 256)
const mx = (lon) => (lon + 180) / 360;
const my = (lat) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * D2R) / 2)) / Math.PI) / 2;

/** Zelldatei (kodiert) → { feats: [{ c: Klasse, g: 'A'|'L'|'P'|'S', a: Attribute, r: [Float64Array x,y,…][], d?: Tiefen, bb }] } */
export function parseCell(raw, dict) {
	const b = Uint8Array.from(raw, (v) => DEC[v]);
	const dv = new DataView(b.buffer);
	let o = 0;
	const u8 = () => b[o++];
	const u16 = () => ((o += 2), dv.getUint16(o - 2, true));
	const i32 = () => ((o += 4), dv.getInt32(o - 4, true));
	const f64 = () => ((o += 8), dv.getFloat64(o - 8, true));
	if (u16() + i32() + i32() !== b.length) throw new Error('corrupt cell');
	f64(), f64(), f64(), f64(); // lon/lat min/max
	const e0 = f64(), n0 = f64(), e1 = f64(), n1 = f64();
	const nVec = u16();
	i32(), i32(), i32();
	const n3d = u16();
	i32(), i32();
	const n2d = u16();
	u16(), u16();
	const nFeat = u16();
	o = 138; // Prolog 10 + Kopf 128 Byte
	let dx = e1 - e0;
	if (dx < 0) dx += A * 2 * Math.PI;
	const xr = dx / 65535, yr = (n1 - n0) / 65535;
	const vec = [];
	for (let i = 0; i < nVec; i++) {
		const n = u16(), p = new Uint16Array(n * 2);
		for (let k = 0; k < n * 2; k++) p[k] = u16();
		vec.push(p);
	}
	const p3 = [];
	for (let i = 0; i < n3d; i++) {
		const n = u16(), p = new Uint16Array(n * 3);
		for (let k = 0; k < n * 3; k++) p[k] = u16();
		p3.push(p);
	}
	const p2 = new Uint16Array(n2d * 2);
	for (let k = 0; k < n2d * 2; k++) p2[k] = u16();
	const objs = [];
	for (let i = 0; i < nFeat; i++) {
		const ob = { c: dict.cls[u8()] ?? '?', geo: u8(), a: {} };
		let bytes = u16();
		const g = ob.geo & 0x0f;
		if (g === 4 || g === 2) {
			const n = u16();
			bytes -= n * 2 + 2;
			ob.segs = [];
			for (let k = 0; k < n; k++) {
				const v = u16();
				if ((v & 0x1fff) >= nVec) throw new Error('bad edge index');
				ob.segs.push({ e: vec[v & 0x1fff], rev: !!((v >> 13) & 4), edge: !!((v >> 13) & 1) }); // edge: Kante liegt auf dem Zellrand
			}
		} else if (g === 1) {
			const v = u16();
			bytes -= 2;
			ob.pt = v < n2d ? [p2[v * 2], p2[v * 2 + 1]] : null;
		} else if (g === 8) {
			const v = u16();
			bytes -= 2;
			ob.p3 = p3[v] ?? null;
		}
		if (ob.geo & 0x10) {
			const n = u8();
			bytes -= n * 2 + 1;
			o += n * 2;
		}
		if (ob.geo & 0x20) {
			u16();
			bytes -= 2;
		}
		if (ob.geo & 0x80) {
			const nattr = u8();
			bytes -= 5;
			const end = o + bytes;
			for (let k = 0; k < nattr && o < end; k++) {
				const at = dict.attr[u8()];
				if (!at) break; // Typ unbekannt → Länge unbekannt
				const cstr = () => {
					const s = o;
					while (o < end && b[o]) o++;
					return Buffer.from(b.subarray(s, o++)).toString('latin1');
				};
				let v;
				if (at.t === 'B') v = u8();
				else if (at.t === 'W') v = u16() / 10;
				else if (at.t === 'G') v = i32();
				else if (at.t === 'R') v = ((o += 4), dv.getFloat32(o - 4, true));
				else if (at.t === 'S') v = cstr();
				else if (at.t === 'C') (o += 3), (v = cstr());
				else if (at.t === 'L') v = Array.from(b.subarray(o + 1, (o += 1 + b[o])));
				else break;
				ob.a[at.name] = v;
			}
			o = end;
		}
		objs.push(ob);
	}
	const X = (x, ox) => mx(((x * xr + e0 - ox) / (D2R * A) + 540) % 360 - 180);
	const Y = (y, oy) => (1 - (y * yr + n0 - oy) / A / Math.PI) / 2; // Mercator-Nordwert → Web-Mercator 0…1
	const feats = [];
	for (const ob of objs) {
		const f = { c: ob.c, a: ob.a, r: [] };
		const g = ob.geo & 0x0f;
		if (g === 4) {
			f.g = 'A';
			let ring = [], sx, sy;
			for (const s of ob.segs) {
				const n = s.e.length / 2;
				for (let k = 0; k < n; k++) {
					const j = s.rev ? n - 1 - k : k;
					const x = s.e[j * 2], y = s.e[j * 2 + 1];
					if (!ring.length) (sx = x), (sy = y);
					if (k === 0 && ring.length) continue; // Anfangspunkt = Endpunkt des Vorgängers
					ring.push(x, y);
				}
				const ex = ring[ring.length - 2], ey = ring[ring.length - 1];
				if (ring.length > 2 && ex === sx && ey === sy) f.r.push(ring), (ring = []);
			}
			if (ring.length > 4) f.r.push(ring);
			// Umriss ohne Zellrand-Kanten (sonst gerade Linien an jeder Zellgrenze)
			f.o = ob.segs.filter((s) => !s.edge).map((s) => {
				const n = s.e.length / 2, line = [];
				for (let k = 0; k < n; k++) {
					const j = s.rev ? n - 1 - k : k;
					line.push(s.e[j * 2], s.e[j * 2 + 1]);
				}
				return line;
			});
		} else if (g === 2) {
			f.g = 'L';
			for (const s of ob.segs) {
				const n = s.e.length / 2, ring = [];
				for (let k = 0; k < n; k++) {
					const j = s.rev ? n - 1 - k : k;
					ring.push(s.e[j * 2], s.e[j * 2 + 1]);
				}
				f.r.push(ring);
			}
		} else if (g === 1 && ob.pt) {
			f.g = 'P';
			f.r.push([...ob.pt]);
		} else if (g === 8 && ob.p3) {
			f.g = 'S';
			const n = ob.p3.length / 3, ring = [];
			f.d = [];
			for (let k = 0; k < n; k++) {
				ring.push(ob.p3[k * 3], ob.p3[k * 3 + 1]);
				const zz = ob.p3[k * 3 + 2];
				f.d.push(zz >= 12000 ? zz - 12000 : zz / 10);
			}
			f.r.push(ring);
		} else continue;
		feats.push(f);
	}
	// WGS84-Versatz je Abdeckungsfläche _m_sor (eine Zelle hat oft mehrere mit verschiedenem Versatz);
	// jedes Objekt bekommt den Versatz der Fläche, in der sein erster Punkt liegt (Rohkoordinaten)
	const sors = feats.filter((f) => f.c === '_m_sor' && f.g === 'A' && (f.a._wgsox || f.a._wgsoy));
	const offOf = (f) => {
		const px = f.r[0]?.[0], py = f.r[0]?.[1];
		const s = px == null ? null : sors.find((s) => inRings(s.r, px, py));
		return s ? [s.a._wgsox ?? 0, s.a._wgsoy ?? 0] : [0, 0];
	};
	for (const f of feats) {
		const [ox, oy] = offOf(f);
		let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
		const tr = (ring) => {
			const out = new Float64Array(ring.length);
			for (let k = 0; k < ring.length; k += 2) (out[k] = X(ring[k], ox)), (out[k + 1] = Y(ring[k + 1], oy));
			return out;
		};
		if (f.o) f.o = f.o.map(tr);
		f.r = f.r.map((ring) => {
			const out = new Float64Array(ring.length);
			for (let k = 0; k < ring.length; k += 2) {
				const x = X(ring[k], ox), y = Y(ring[k + 1], oy);
				out[k] = x;
				out[k + 1] = y;
				if (x < x0) x0 = x;
				if (x > x1) x1 = x;
				if (y < y0) y0 = y;
				if (y > y1) y1 = y;
			}
			return out;
		});
		// über die Datumsgrenze: Westteil (x≈0) hinter den Ostteil (x≈1) legen, sonst wird ein Streifen um die ganze Welt gezogen
		if (x1 - x0 > 0.5) {
			for (const r of [...f.r, ...(f.o ?? [])]) for (let k = 0; k < r.length; k += 2) if (r[k] < 0.5) r[k] += 1;
			[x0, x1] = [Infinity, -Infinity];
			for (const r of f.r) for (let k = 0; k < r.length; k += 2) (x0 = Math.min(x0, r[k])), (x1 = Math.max(x1, r[k]));
		}
		f.bb = [x0, y0, x1, y1];
	}
	return { feats };
}

/** Punkt in Fläche (gerade/ungerade über alle Ringe, Koordinaten x,y,x,y,…) */
function inRings(rings, px, py) {
	let inside = false;
	for (const r of rings)
		for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
			const yi = r[i + 1], yj = r[j + 1];
			if (yi > py !== yj > py && px < ((r[j] - r[i]) * (py - yi)) / (yj - yi) + r[i]) inside = !inside;
		}
	return inside;
}

// ── Zellen finden ──
const SCALES = [['Z', 120], ['A', 60], ['B', 30], ['C', 12], ['D', 3], ['E', 1], ['F', 1], ['G', 1]];
/** Kachel-Zoom → Maßstabsstufe (Z 1:20 Mio … G 1:7500), ungefähr wie OpenCPN */
export const scaleForZ = (z) => (z <= 6 ? 0 : z <= 8 ? 1 : z <= 10 ? 2 : z === 11 ? 3 : z === 12 ? 4 : z === 13 ? 5 : z <= 15 ? 6 : 7);
const p = (n, w) => String(n).padStart(w, '0');
/** Zellnamen (ohne Unterzellen-Ziffer) für ein Lat/Lon-Rechteck */
export function cellKeys(si, lat0, lat1, lon0, lon1) {
	const [ch, dv] = SCALES[si];
	const out = [];
	const la0 = Math.floor((lat0 * 3 + 240) / dv), la1 = Math.floor((lat1 * 3 + 240) / dv);
	const lo0 = Math.floor((lon0 + 360) * 3), lo1 = Math.floor((lon1 + 360) * 3);
	for (let a = la0; a <= la1; a++) {
		const jlat = a * dv + 30;
		const seen = new Set();
		for (let u = lo0; u <= lo1 + dv; u += 1) {
			const jlon = Math.floor((u % 1080) / dv) * dv;
			if (u > lo1 && jlon !== Math.floor((lo1 % 1080) / dv) * dv) break;
			if (seen.has(jlon)) continue;
			seen.add(jlon);
			out.push({ dir: `${p(Math.floor((jlat - 30) / 60) * 60 + 30, 4)}${p(Math.floor(jlon / 60) * 60, 4)}`, ch, key: `${p(jlat, 3)}${p(jlon, 4)}` });
		}
	}
	return out;
}

// ── Zeichnen ──
const DEPTH = [[0, [138, 176, 124]], [2, [115, 182, 230]], [5, [150, 200, 240]], [10, [185, 218, 246]], [20, [212, 232, 250]]];
const depthCol = (d) => (d == null ? [255, 255, 255] : (DEPTH.find(([m]) => d < m)?.[1] ?? [255, 255, 255]));
const COLOUR = { 1: [255, 255, 255], 2: [20, 20, 20], 3: [220, 30, 30], 4: [20, 160, 60], 5: [40, 80, 220], 6: [245, 200, 0], 7: [128, 128, 128], 8: [140, 90, 40], 9: [255, 170, 0], 10: [140, 60, 200], 11: [255, 120, 0], 12: [210, 0, 160], 13: [255, 150, 190] };
const LAND = [208, 192, 140], BUILT = [190, 170, 120], COAST = [50, 50, 50], CONTOUR = [100, 130, 160], SOUND = [60, 60, 70], MAGENTA = [200, 0, 160];
// 3×5-Ziffern für Tiefenzahlen
const FONT = { 0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001', 5: '111100111001111', 6: '111100111101111', 7: '111001001001001', 8: '111101111101111', 9: '111101111001111', '.': '000000000000010' };

/** Scanline-Füllung, gerade-ungerade-Regel (Löcher), Pixelmitten; put(X, Y) nur innerhalb w×h */
function scanFill(rings, PX, PY, w, h, put) {
	const ys = [];
	for (let Y = 0; Y < h; Y++) ys.push([]);
	for (const r of rings)
		for (let k = 0; k < r.length; k += 2) {
			const k2 = (k + 2) % r.length;
			const ax = PX(r[k]), ay = PY(r[k + 1]), bx = PX(r[k2]), by = PY(r[k2 + 1]);
			if (ay === by) continue;
			const lo = Math.max(0, Math.ceil(Math.min(ay, by) - 0.5)), hi = Math.min(h - 1, Math.ceil(Math.max(ay, by) - 0.5) - 1);
			for (let Y = lo; Y <= hi; Y++) ys[Y].push(ax + ((Y + 0.5 - ay) / (by - ay)) * (bx - ax));
		}
	for (let Y = 0; Y < h; Y++) {
		const xs = ys[Y].sort((a, b) => a - b);
		for (let k = 0; k + 1 < xs.length; k += 2) {
			const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b2 = Math.min(w - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
			for (let X = a; X <= b2; X++) put(X, Y);
		}
	}
}
/** Linienzug (x,y,x,y,…) pixelweise; put(X, Y) nur innerhalb w×h */
function scanLine(r, PX, PY, w, h, put) {
	const p = (X, Y) => X >= 0 && Y >= 0 && X < w && Y < h && put(X, Y);
	for (let k = 0; k + 3 < r.length; k += 2) {
		const x1 = PX(r[k]), y1 = PY(r[k + 1]), x2 = PX(r[k + 2]), y2 = PY(r[k + 3]);
		if (Math.max(x1, x2) < -1 || Math.min(x1, x2) > w || Math.max(y1, y2) < -1 || Math.min(y1, y2) > h) continue;
		const st = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1))) || 1;
		for (let s = 0; s <= st; s++) p(Math.round(x1 + ((x2 - x1) * s) / st), Math.round(y1 + ((y2 - y1) * s) / st));
	}
}
/** Objekte im Ausschnitt tb (Mercator 0…1) ± pad; über die Datumsgrenze (x > 1) zusätzlich eine Weltbreite nach Westen verschoben */
function visibleFeats(cs, tb, pad) {
	const vis = (f) => f.bb[2] >= tb[0] - pad && f.bb[0] <= tb[2] + pad && f.bb[3] >= tb[1] - pad && f.bb[1] <= tb[3] + pad;
	const w1 = (r) => r.map((v, k) => (k % 2 ? v : v - 1));
	const west = (f) => ({ ...f, r: f.r.map(w1), o: f.o?.map(w1), bb: [f.bb[0] - 1, f.bb[1], f.bb[2] - 1, f.bb[3]] });
	const feats = cs.flatMap((c) => c.feats);
	return [...feats, ...feats.filter((f) => f.bb[2] > 1).map(west)].filter(vis);
}

/** Hinweis-Bits im Flag-Raster (Route kreuzt …) */
export const FLAG = { tss: 1, restricted: 2, caution: 4 };

/**
 * Tiefenraster für die Routensuche, Weltpixel bei Zoom z, Ausschnitt x0,y0 (w×h):
 * je Pixel geringste Tiefe in m (Tiefenfläche DRVAL1, Lotungen, Hindernisse), -99 = Land/gesperrt, NaN = keine CM93-Daten.
 * out.flags: Uint8 je Pixel mit FLAG-Bits (Verkehrstrennung, Sperr-/Militär-/Verklappungsgebiet, Vorsichtsgebiet PRCARE) – nur Hinweis, keine Sperre.
 * opt.airDraft (m, 0 = aus): Brücken/Freileitungen/Rohrbrücken mit geringerer (oder unbekannter) Durchfahrtshöhe sperren.
 */
export function depthRaster(cells, base, z, x0, y0, w, h, opt = {}) {
	const N = 2 ** z * 256, PX = (v) => v * N - x0, PY = (v) => v * N - y0;
	const out = new Float32Array(w * h).fill(NaN);
	const flags = (out.flags = new Uint8Array(w * h));
	const put = (v) => (X, Y) => (out[Y * w + X] = v);
	const flag = (b) => (X, Y) => (flags[Y * w + X] |= b);
	const low = (v) => (X, Y) => { const i = Y * w + X; if (!(out[i] <= v)) out[i] = v; };
	const tb = [x0 / N, y0 / N, (x0 + w) / N, (y0 + h) / N];
	const areas = (list) => {
		for (const f of list) {
			if (f.g !== 'A') continue;
			if (/^(DEPARE|DRGARE)$/.test(f.c)) scanFill(f.r, PX, PY, w, h, put(f.a.DRVAL1 ?? NaN));
			else if (f.c === 'LNDARE') scanFill(f.r, PX, PY, w, h, put(-99));
		}
	};
	const coarse = visibleFeats(base, tb, 0);
	areas(coarse);
	const all = visibleFeats(cells, tb, 0);
	areas(all);
	// Hinweisflächen aus allen Maßstäben
	const FL = { TSSLPT: FLAG.tss, TSEZNE: FLAG.tss, TSSRON: FLAG.tss, TSSCRS: FLAG.tss, RESARE: FLAG.restricted, MIPARE: FLAG.restricted, DMPGRD: FLAG.restricted, PRCARE: FLAG.caution }; // CTNARE nicht: in CM93 meist Kartenhinweise über ganze Zellen
	for (const f of [...coarse, ...all]) if (f.g === 'A' && FL[f.c]) scanFill(f.r, PX, PY, w, h, flag(FL[f.c]));
	const air = opt.airDraft > 0;
	const px = (f, k, fn) => { const X = Math.round(PX(f.r[0][k])), Y = Math.round(PY(f.r[0][k + 1])); if (X >= 0 && Y >= 0 && X < w && Y < h) fn(X, Y); };
	for (const f of all) {
		if (/^(COALNE|SLCONS|LNDARE)$/.test(f.c)) {
			if (f.g === 'P') px(f, 0, put(-99));
			else for (const r of f.o ?? f.r) scanLine(r, PX, PY, w, h, put(-99));
		} else if (f.c === 'SOUNDG') for (let k = 0; k < f.d.length; k++) px(f, k * 2, low(f.d[k]));
		else if (/^(OBSTRN|UWTROC|WRECKS)$/.test(f.c)) {
			const v = low(f.a.VALSOU ?? 0);
			if (f.g === 'P') px(f, 0, v);
			else if (f.g === 'A') scanFill(f.r, PX, PY, w, h, v);
		} else if (f.c === 'MARCUL') {
			// Fischfarm/Muschelzucht: Netze und Verankerungen – nicht durchfahren
			if (f.g === 'A') scanFill(f.r, PX, PY, w, h, put(-99));
			else if (f.g === 'P') px(f, 0, put(-99));
		} else if (air && /^(BRIDGE|CBLOHD|PIPOHD)$/.test(f.c)) {
			const clr = f.a.VERCLR ?? f.a.VERCCL ?? f.a.VERCOP;
			if (clr != null && clr >= opt.airDraft) continue;
			if (f.g === 'A') scanFill(f.r, PX, PY, w, h, put(-99));
			else if (f.g === 'L') for (const r of f.r) scanLine(r, PX, PY, w, h, put(-99));
		}
	}
	return out;
}

/** base: Zellen eines gröberen Maßstabs, nur als Flächen unter den Detailzellen (füllt deren Lücken, ohne grobe Küstenlinien darüber) */
export function renderTile(cells, z, x, y, size = 256, base = []) {
	const rgba = new Uint8Array(size * size * 4);
	const N = 2 ** z * size;
	const PX = (v) => v * N - x * size, PY = (v) => v * N - y * size;
	const set = (X, Y, c) => {
		if (X < 0 || Y < 0 || X >= size || Y >= size) return;
		const i = (Y * size + X) * 4;
		(rgba[i] = c[0]), (rgba[i + 1] = c[1]), (rgba[i + 2] = c[2]), (rgba[i + 3] = 255);
	};
	const fill = (rings, c) => scanFill(rings, PX, PY, size, size, (X, Y) => set(X, Y, c));
	const line = (r, c) => scanLine(r, PX, PY, size, size, (X, Y) => set(X, Y, c));
	const disc = (X, Y, rad, c, edge) => {
		for (let dy = -rad; dy <= rad; dy++)
			for (let dx = -rad; dx <= rad; dx++) {
				const d = dx * dx + dy * dy;
				if (d <= rad * rad) set(X + dx, Y + dy, edge && d > (rad - 1) * (rad - 1) ? edge : c);
			}
	};
	const text = (s, X, Y, c) => {
		let cx = X - Math.round((s.length * 4 - 1) / 2);
		for (const ch of s) {
			const g = FONT[ch];
			if (g) for (let i = 0; i < 15; i++) if (g[i] === '1') set(cx + (i % 3), Y - 2 + Math.floor(i / 3), c);
			cx += ch === '.' ? 2 : 4;
		}
	};
	const visible = (cs) => visibleFeats(cs, [x / 2 ** z, y / 2 ** z, (x + 1) / 2 ** z, (y + 1) / 2 ** z], 8 / N);
	// Flächen (Tiefe, Baggergebiet, Land, Ortschaft)
	const areas = (list) => {
		const by = (re) => list.filter((f) => re.test(f.c) && f.g === 'A');
		for (const f of by(/^(DEPARE|DRGARE|ITDARE)$/)) fill(f.r, depthCol(f.a.DRVAL1));
		for (const f of by(/^LNDARE$/)) fill(f.r, LAND);
		for (const f of by(/^BUAARE$/)) fill(f.r, BUILT);
	};
	areas(visible(base));
	const all = visible(cells);
	const by = (re) => all.filter((f) => re.test(f.c));
	areas(all);
	// Linien
	for (const f of by(/^DEPCNT$/)) for (const r of f.r) line(r, CONTOUR);
	for (const f of by(/^(COALNE|SLCONS|LNDARE)$/)) if (f.g !== 'P') for (const r of f.o ?? f.r) line(r, COAST);
	// Punkte
	const pt = (f, k = 0) => [Math.round(PX(f.r[0][k])), Math.round(PY(f.r[0][k + 1]))];
	for (const f of by(/^LNDARE$/)) if (f.g === 'P') disc(...pt(f), 2, LAND, COAST);
	if (z >= 12)
		for (const f of by(/^SOUNDG$/))
			for (let k = 0; k < f.d.length; k++) {
				const d = f.d[k];
				text(d < 10 ? String(Math.round(d * 10) / 10) : String(Math.round(d)), Math.round(PX(f.r[0][k * 2])), Math.round(PY(f.r[0][k * 2 + 1])), SOUND);
			}
	if (z >= 11) {
		for (const f of by(/^(OBSTRN|UWTROC|WRECKS)$/)) {
			if (f.g === 'A') {
				for (const r of f.o ?? f.r) line(r, COAST);
				continue;
			}
			const [X, Y] = pt(f);
			for (let d = -2; d <= 2; d++) set(X + d, Y, COAST), set(X, Y + d, COAST);
		}
		for (const f of by(/^LIGHTS$/)) if (f.g === 'P') disc(...pt(f), 3, MAGENTA);
		for (const f of by(/^(BOY|BCN)/)) if (f.g === 'P') disc(...pt(f), 3, COLOUR[f.a.COLOUR?.[0]] ?? [128, 128, 128], [20, 20, 20]);
	}
	return png(size, size, rgba);
}

/** CM93-Ordner: Zellen je Kachel suchen, geparste Zellen und fertige Kacheln zwischenspeichern */
export function cm93Store(root) {
	const dict = loadDict(root);
	const dirs = new Map(); // "LLLLOOOO/X" → Map(key → [Dateien])
	const cells = new Map(), tiles = new Map();
	const lru = (m, k, v, max) => (m.delete(k), m.set(k, v), m.size > max && m.delete(m.keys().next().value), v);
	let rootDirs = null;
	async function listing(d, ch) {
		const id = d + '/' + ch;
		if (dirs.has(id)) return dirs.get(id);
		rootDirs ??= new Map((await fs.readdir(root).catch(() => [])).map((n) => [n.toUpperCase(), n]));
		const rd = rootDirs.get(d);
		const m = new Map();
		if (rd)
			for (const sd of [ch, ch.toLowerCase()]) {
				const files = await fs.readdir(path.join(root, rd, sd)).catch(() => null);
				for (const f of files ?? []) {
					if (f.length < 10 || f.slice(9).toUpperCase() !== ch) continue;
					const k = f.slice(1, 8);
					if (!m.has(k)) m.set(k, []);
					m.get(k).push(path.join(root, rd, sd, f));
				}
				if (files) break;
			}
		dirs.set(id, m);
		return m;
	}
	async function cell(file) {
		if (cells.has(file)) return lru(cells, file, cells.get(file), 400);
		let c;
		try {
			c = parseCell(await fs.readFile(file), dict);
		} catch {
			c = { feats: [] }; // defekte Zelle wie OpenCPN überspringen
		}
		return lru(cells, file, c, 400);
	}
	async function cellsAt(si, lat0, lat1, lon0, lon1) {
		const out = [];
		for (const c of cellKeys(si, lat0, lat1, lon0, lon1)) for (const f of (await listing(c.dir, c.ch)).get(c.key) ?? []) out.push(await cell(f));
		return out;
	}
	async function tile(z, x, y) {
		const k = `${z}/${x}/${y}`;
		if (tiles.has(k)) return lru(tiles, k, tiles.get(k), 600);
		const n = 2 ** z;
		const lon0 = (x / n) * 360 - 180, lon1 = ((x + 1) / n) * 360 - 180;
		const lat = (t) => Math.atan(Math.sinh(Math.PI * (1 - (2 * t) / n))) / D2R;
		const lat0 = lat(y + 1), lat1 = lat(y);
		// gewählter Maßstab oben, darunter der nächstgröbere vorhandene (füllt Lücken am Rand der Detailkarten)
		const si = scaleForZ(z);
		const fine = await cellsAt(si, lat0, lat1, lon0, lon1);
		let base = [];
		for (let s = si - 1; s >= 0 && !base.some((c) => c.feats.length); s--) base = await cellsAt(s, lat0, lat1, lon0, lon1);
		// grobe Zellen nur als Flächen darunter – ihre Küstenlinien und Landzipfel lägen sonst schräg über der Detailkarte
		const buf = fine.some((c) => c.feats.length) ? renderTile(fine, z, x, y, 256, base) : renderTile(base, z, x, y);
		return lru(tiles, k, buf, 600);
	}
	/** Tiefenraster (siehe depthRaster) für einen Weltpixel-Ausschnitt bei Zoom z; Maßstab passend zu zDetail (Standard z) plus gröbere Zellen darunter */
	async function raster(z, x0, y0, w, h, zDetail = z, opt = {}) {
		const N = 2 ** z * 256;
		const lon = (px) => (px / N) * 360 - 180, lat = (py) => Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / N))) / D2R;
		const bb = [lat(y0 + h), lat(y0), lon(x0), lon(x0 + w)];
		const si = scaleForZ(zDetail);
		const fine = await cellsAt(si, ...bb);
		const base = [];
		for (let s = si - 1; s >= 0; s--) base.unshift(...(await cellsAt(s, ...bb)));
		return depthRaster(fine, base, z, x0, y0, w, h, opt);
	}
	/** gibt es im Ausschnitt CM93-Zellen (Maßstab zum Zoom oder gröber)? */
	async function hasData(bb, z) {
		for (let s = scaleForZ(z); s >= 0; s--) for (const c of cellKeys(s, bb[1], bb[3], bb[0], bb[2])) if ((await listing(c.dir, c.ch)).has(c.key)) return true;
		return false;
	}
	return { tile, hasData, raster, dict };
}
