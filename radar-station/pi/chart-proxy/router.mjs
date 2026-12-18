// „Route hierhin“: kurze Motor-Routen offline. Raster aus CM93-Tiefen (sonst GEBCO), OSM-Küste als Land,
// Sicherheitsabstand als aufgeweitete Sperrfläche, A* über 8 Nachbarn, danach Sichtlinien-Glättung zu wenigen Wegpunkten.
// Kein Wetter, keine Gezeiten (Tiefen bezogen auf Kartennull) – ersetzt nicht den Blick in die Karte.

const MAX_PX = 1600; // Rasterkante höchstens (Rechenzeit/Speicher auf dem Pi)
export const MAX_NM = 500;
const MIN_LEG_M = 300; // kürzere Zwischenschläge fallen weg, wenn die Abkürzung frei ist
const FINE_NM = 30; // darüber: grobe Gesamtroute als Korridor, dann Abschnitt für Abschnitt (je ≤ FINE_NM) fein gerechnet

/** Sperrfläche um r Zellen aufweiten (Quadrat, zwei Durchläufe) */
export function dilate(block, w, h, r) {
	if (r < 1) return block;
	const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) {
		let last = -1e9;
		for (let x = 0; x < w; x++) if (block[y * w + x]) last = x; else if (x - last <= r) tmp[y * w + x] = 1;
		last = 1e9;
		for (let x = w - 1; x >= 0; x--) if (block[y * w + x]) (last = x), (tmp[y * w + x] = 1); else if (last - x <= r) tmp[y * w + x] = 1;
	}
	for (let x = 0; x < w; x++) {
		let last = -1e9;
		for (let y = 0; y < h; y++) if (tmp[y * w + x]) last = y; else if (y - last <= r) out[y * w + x] = 1;
		last = 1e9;
		for (let y = h - 1; y >= 0; y--) if (tmp[y * w + x]) (last = y), (out[y * w + x] = 1); else if (last - y <= r) out[y * w + x] = 1;
	}
	return out;
}

/** nächste freie Zelle (Ring um Ring) bis maxR Zellen, sonst null */
export function snap(block, w, h, x, y, maxR) {
	const ok = (X, Y) => X >= 0 && Y >= 0 && X < w && Y < h && !block[Y * w + X];
	if (ok(x, y)) return [x, y];
	for (let r = 1; r <= maxR; r++) {
		let best = null, bd = Infinity;
		for (let d = -r; d <= r; d++)
			for (const [X, Y] of [[x + d, y - r], [x + d, y + r], [x - r, y + d], [x + r, y + d]])
				if (ok(X, Y) && d * d < bd) (best = [X, Y]), (bd = d * d);
		if (best) return best;
	}
	return null;
}

/** Flutfüllung (4 Nachbarn) ab Zelle p → Maske 1 = von p aus NICHT erreichbar (gleiche Form wie block, für snap) */
export function unreachable(block, w, h, p) {
	const out = new Uint8Array(w * h).fill(1);
	const q = new Int32Array(w * h);
	let n = 0, k = 0;
	const add = (i) => !block[i] && out[i] && ((out[i] = 0), (q[n++] = i));
	add(p[1] * w + p[0]);
	while (k < n) {
		const i = q[k++], x = i % w;
		if (x > 0) add(i - 1);
		if (x < w - 1) add(i + 1);
		if (i >= w) add(i - w);
		if (i < w * (h - 1)) add(i + w);
	}
	return out;
}

/** A* auf 8 Nachbarn; Diagonalen nur, wenn beide Nachbarecken frei sind. → [[x,y],…] oder null */
export function astar(block, w, h, s, g) {
	const n = w * h, G = new Float32Array(n).fill(Infinity), from = new Int32Array(n).fill(-1), done = new Uint8Array(n);
	const heap = [], hv = []; // Binärheap: Index + f
	const push = (i, f) => {
		let k = heap.length;
		heap.push(i), hv.push(f);
		while (k > 0) {
			const p = (k - 1) >> 1;
			if (hv[p] <= f) break;
			(heap[k] = heap[p]), (hv[k] = hv[p]), (k = p);
		}
		(heap[k] = i), (hv[k] = f);
	};
	const pop = () => {
		const top = heap[0], li = heap.pop(), lf = hv.pop();
		if (heap.length) {
			let k = 0;
			for (;;) {
				let c = 2 * k + 1;
				if (c >= heap.length) break;
				if (c + 1 < heap.length && hv[c + 1] < hv[c]) c++;
				if (hv[c] >= lf) break;
				(heap[k] = heap[c]), (hv[k] = hv[c]), (k = c);
			}
			(heap[k] = li), (hv[k] = lf);
		}
		return top;
	};
	const hx = (i) => { const dx = Math.abs((i % w) - g[0]), dy = Math.abs(((i / w) | 0) - g[1]); return Math.max(dx, dy) + 0.41421356 * Math.min(dx, dy); };
	const si = s[1] * w + s[0], gi = g[1] * w + g[0];
	G[si] = 0;
	push(si, hx(si));
	while (heap.length) {
		const i = pop();
		if (i === gi) break;
		if (done[i]) continue;
		done[i] = 1;
		const x = i % w, y = (i / w) | 0;
		for (let dy = -1; dy <= 1; dy++)
			for (let dx = -1; dx <= 1; dx++) {
				if (!dx && !dy) continue;
				const X = x + dx, Y = y + dy;
				if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
				const j = Y * w + X;
				if (block[j] || done[j]) continue;
				if (dx && dy && (block[y * w + X] || block[Y * w + x])) continue;
				const c = G[i] + (dx && dy ? Math.SQRT2 : 1);
				if (c < G[j]) (G[j] = c), (from[j] = i), push(j, c + hx(j));
			}
	}
	if (from[gi] < 0 && gi !== si) return null;
	const path = [];
	for (let i = gi; i >= 0; i = i === si ? -1 : from[i]) path.push([i % w, (i / w) | 0]);
	return path.reverse();
}

/** Wendepunkte mit einem Nachbarschlag kürzer als minCells weglassen, wenn die Abkürzung frei ist (Start/Ziel bleiben) */
export function pruneShort(block, w, pts, minCells) {
	const p = [...pts];
	const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
	for (let changed = true; changed; ) {
		changed = false;
		for (let i = 1; i < p.length - 1; i++)
			if (Math.min(len(p[i - 1], p[i]), len(p[i], p[i + 1])) < minCells && clear(block, w, p[i - 1], p[i + 1])) {
				p.splice(i, 1);
				changed = true;
				break;
			}
	}
	return p;
}

/** freie Sichtlinie zwischen zwei Zellen? */
export function clear(block, w, a, b) {
	const st = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) * 2 || 1;
	for (let k = 0; k <= st; k++) if (block[Math.round(a[1] + ((b[1] - a[1]) * k) / st) * w + Math.round(a[0] + ((b[0] - a[0]) * k) / st)]) return false;
	return true;
}

/**
 * Pfad auf Wendepunkte kürzen: vom Anker aus zum WEITESTEN Pfadpunkt mit freier Sichtlinie (von hinten gesucht).
 * Grund: auf dem 8er-Raster sind viele Wege gleich lang, A* nimmt oft den an der Sperrgrenze entlang (Bucht wird ausgefahren);
 * die weiteste Sichtlinie schneidet solche Umwege quer übers tiefe Wasser ab.
 */
export function simplify(block, w, path) {
	if (path.length < 3) return path;
	const step = Math.max(1, Math.floor(path.length / 400)); // höchstens ~400 Sichtprüfungen je Wendepunkt
	const out = [path[0]];
	let a = 0;
	while (a < path.length - 1) {
		let j = a + 1;
		for (let k = path.length - 1; k > a + 1; k = k === path.length - 1 ? k - 1 - ((k - 1 - a) % step) : k - step)
			if (clear(block, w, path[a], path[k])) {
				j = k;
				break;
			}
		if (j === a + 1) while (j + 1 < path.length && clear(block, w, path[a], path[j + 1])) j++;
		out.push(path[j]);
		a = j;
	}
	return out;
}

const D2R = Math.PI / 180;
const MPD = 111320;
const distM = (a, b) => Math.hypot((b.lon - a.lon) * MPD * Math.cos(((a.lat + b.lat) / 2) * D2R), (b.lat - a.lat) * MPD);

/**
 * from/to {lat, lon}; opt { minDepth (m), clearM (m), cm93?: { raster(z,x0,y0,w,h) }, depth?: (lat,lon) => Höhe m (GEBCO), coast?: cells(la,lo) }
 * → { pts: [{lat,lon}], lenM, z, mpp, src: { cm93, gebco }, snapped: { start, end } }  oder { error }
 */
export async function planRoute(from, to, opt) {
	const nm = distM(from, to) / 1852;
	if (!(nm > 0.05)) return { error: 'start and destination are the same' };
	if (nm > MAX_NM) return { error: 'too far for the route planner ({d} nm, max {max})', p: { d: Math.round(nm), max: MAX_NM } };
	if (!opt.cm93 && !opt.depth) return { error: 'no depth data on the Pi (CM93 or GEBCO)' };
	if (nm <= FINE_NM) return planOnce(from, to, opt);
	// lange Strecke: grobe Route nur als Korridor (welche Seite der Inseln …), dann die GANZE Strecke in Abschnitten fein rechnen
	const coarse = await planOnce(from, to, opt);
	if (coarse.error) return coarse;
	const n = Math.ceil(coarse.lenM / (FINE_NM * 1852));
	const marks = [from, ...Array.from({ length: n - 1 }, (_, k) => alongM(coarse.pts, (coarse.lenM * (k + 1)) / n).p), to];
	const parts = [];
	for (let k = 1; k < marks.length; k++) {
		const r = await planOnce(marks[k - 1], marks[k], opt);
		if (r.error) return { ...r, leg: { k, n } };
		parts.push(r);
	}
	// Abschnitte aneinanderhängen; Nahtpunkte fallen weg, wenn sie fast auf der Verbindungslinie liegen (< halbe Rasterweite)
	const pts = [...parts[0].pts];
	const tol = Math.min(...parts.map((x) => x.mpp)) / 2;
	for (const r of parts.slice(1)) {
		const prev = pts.at(-2), next = r.pts[1];
		if (prev && next && offLine(prev, next, pts.at(-1)) < tol) pts.pop();
		pts.push(...r.pts.slice(1));
	}
	let lenM = 0;
	for (let i = 1; i < pts.length; i++) lenM += distM(pts[i - 1], pts[i]);
	const src = parts.reduce((a, r) => ({ cm93: a.cm93 + r.src.cm93, gebco: a.gebco + r.src.gebco }), { cm93: 0, gebco: 0 });
	const warn = parts.reduce((a, r) => ({ tss: a.tss + r.warn.tss, restricted: a.restricted + r.warn.restricted, caution: a.caution + r.warn.caution }), { tss: 0, restricted: 0, caution: 0 });
	const at = { tss: parts.flatMap((r) => r.at.tss), restricted: parts.flatMap((r) => r.at.restricted), caution: parts.flatMap((r) => r.at.caution) };
	return { pts, lenM: Math.round(lenM), z: Math.min(...parts.map((r) => r.z)), mpp: Math.max(...parts.map((r) => r.mpp)), src, snapped: { start: parts[0].snapped.start, end: parts.at(-1).snapped.end }, warn, at, legs: n };
}

/** Abstand (m) von p zur Strecke a–b (lokal eben) */
function offLine(a, b, p) {
	const k = MPD * Math.cos(a.lat * D2R);
	const bx = (b.lon - a.lon) * k, by = (b.lat - a.lat) * MPD, px = (p.lon - a.lon) * k, py = (p.lat - a.lat) * MPD;
	const L2 = bx * bx + by * by;
	const t = L2 ? Math.max(0, Math.min(1, (px * bx + py * by) / L2)) : 0;
	return Math.hypot(px - bx * t, py - by * t);
}

/** Punkt nach m Metern entlang der Linie; i = Index des Punktes davor */
export function alongM(pts, m) {
	let acc = 0;
	for (let i = 1; i < pts.length; i++) {
		const d = distM(pts[i - 1], pts[i]);
		if (acc + d >= m) {
			const f = d ? (m - acc) / d : 0;
			return { i: i - 1, p: { lat: pts[i - 1].lat + (pts[i].lat - pts[i - 1].lat) * f, lon: pts[i - 1].lon + (pts[i].lon - pts[i - 1].lon) * f } };
		}
		acc += d;
	}
	return { i: pts.length - 2, p: pts.at(-1) };
}

async function planOnce(from, to, opt) {
	const minDepth = Math.max(0.5, opt.minDepth ?? 3), clearM = Math.max(0, opt.clearM ?? 100);
	// Ausschnitt: Start/Ziel plus Rand (Umwege um Kaps), Zoom so fein wie das Raster erlaubt
	const wx = (lon, z) => ((lon + 180) / 360) * 256 * 2 ** z;
	const wy = (lat, z) => ((1 - Math.log(Math.tan(Math.PI / 4 + (lat * D2R) / 2)) / Math.PI) / 2) * 256 * 2 ** z;
	const marginM = Math.max(3000, distM(from, to) * 0.3);
	let z = 15, x0, y0, w, h;
	for (; z >= 6; z--) {
		const mpp = (156543.03 * Math.cos(((from.lat + to.lat) / 2) * D2R)) / 2 ** z;
		const m = marginM / mpp;
		x0 = Math.floor(Math.min(wx(from.lon, z), wx(to.lon, z)) - m);
		y0 = Math.floor(Math.min(wy(from.lat, z), wy(to.lat, z)) - m);
		w = Math.ceil(Math.max(wx(from.lon, z), wx(to.lon, z)) + m) - x0;
		h = Math.ceil(Math.max(wy(from.lat, z), wy(to.lat, z)) + m) - y0;
		if (w <= MAX_PX && h <= MAX_PX) break;
	}
	const N = 256 * 2 ** z;
	const lonOf = (px) => ((x0 + px + 0.5) / N) * 360 - 180;
	const latOf = (py) => Math.atan(Math.sinh(Math.PI * (1 - (2 * (y0 + py + 0.5)) / N))) / D2R;
	const mpp = (156543.03 * Math.cos(((from.lat + to.lat) / 2) * D2R)) / 2 ** z;
	// Tiefen: CM93, Lücken aus GEBCO (Höhe < 0 = Wasser)
	// feine CM93-Maßstäbe auch bei grobem Raster: die groben Zellen fassen den Küstenstreifen als eine Fläche „0–20 m“ zusammen (Mindesttiefe 0 → alles gesperrt)
	const dep = opt.cm93 ? await opt.cm93.raster(z, x0, y0, w, h, Math.min(15, z + 3), { airDraft: opt.airDraft ?? 0 }) : new Float32Array(w * h).fill(NaN);
	let nCm93 = 0, nGebco = 0;
	const block = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) {
		const la = latOf(y);
		for (let x = 0; x < w; x++) {
			const i = y * w + x;
			let d = dep[i];
			if (Number.isNaN(d)) {
				const e = opt.depth?.(la, lonOf(x));
				d = e == null ? NaN : -e;
				if (!Number.isNaN(d)) nGebco++;
			} else nCm93++;
			if (!(d >= minDepth)) block[i] = 1; // flach, Land oder gar keine Daten
		}
	}
	// OSM-Küstenlinie (genauer als GEBCO) als Land
	if (opt.coast) {
		const lat0 = latOf(h), lat1 = latOf(0), lon0 = lonOf(0), lon1 = lonOf(w);
		for (let la = Math.floor(lat0); la <= Math.floor(lat1); la++)
			for (let lo = Math.floor(lon0); lo <= Math.floor(lon1); lo++) {
				const c = opt.coast(la, lo);
				if (!c) continue;
				for (let k = 0; k + 3 < c.s.length; k += 4) {
					const ax = wx(c.s[k] / c.q, z) - x0, ay = wy(c.s[k + 1] / c.q, z) - y0, bx = wx(c.s[k + 2] / c.q, z) - x0, by = wy(c.s[k + 3] / c.q, z) - y0;
					const st = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))) || 1;
					for (let s = 0; s <= st; s++) {
						const X = Math.floor(ax + ((bx - ax) * s) / st), Y = Math.floor(ay + ((by - ay) * s) / st);
						if (X >= 0 && Y >= 0 && X < w && Y < h) block[Y * w + X] = 1;
					}
				}
			}
	}
	const safe = dilate(block, w, h, Math.round(clearM / mpp));
	// Start/Ziel liegen oft im Hafen (flach/zu nah an Land) → zur nächsten sicheren Zelle, höchstens 3 km
	const cell = (p) => [Math.floor(wx(p.lon, z) - x0), Math.floor(wy(p.lat, z) - y0)];
	const maxR = Math.ceil(Math.max(3000, 15 * mpp) / mpp);
	// eingerastet wird nur in Wasser, das mit der Gegenseite verbunden ist (sonst z. B. im abgeschlossenen Hafenbecken)
	let s = null, g = snap(safe, w, h, ...cell(to), maxR);
	if (g) s = snap(unreachable(safe, w, h, g), w, h, ...cell(from), maxR);
	if (!s) {
		s = snap(safe, w, h, ...cell(from), maxR);
		g = s && snap(unreachable(safe, w, h, s), w, h, ...cell(to), maxR);
		if (!s) return { error: 'no water deeper than {m} m within 3 km of the start', p: { m: minDepth } };
		if (!g) return { error: 'no passage found with at least {m} m depth and {c} m clearance', p: { m: minDepth, c: clearM } };
	}
	const path = astar(safe, w, h, s, g);
	if (!path) return { error: 'no passage found with at least {m} m depth and {c} m clearance', p: { m: minDepth, c: clearM } };
	const cells = pruneShort(safe, w, simplify(safe, w, path), MIN_LEG_M / mpp);
	const pts = cells.map(([x, y]) => ({ lat: latOf(y), lon: lonOf(x) }));
	// Hinweise: Meter der Route durch Verkehrstrennung / Sperrgebiet / Vorsichtsgebiet (aus CM93, nur Hinweis)
	const warn = { tss: 0, restricted: 0, caution: 0 };
	// Anfang jedes Abschnitts durch ein Hinweisgebiet (zum Hinspringen in der App)
	const at = { tss: [], restricted: [], caution: [] };
	let was = 0;
	const mark = (k, f, b, x, y) => {
		if (f & b && !(was & b) && at[k].length < 20) at[k].push({ lat: +latOf(y).toFixed(5), lon: +lonOf(x).toFixed(5) });
	};
	if (dep.flags)
		for (let i = 1; i < cells.length; i++) {
			const [ax, ay] = cells[i - 1], [bx, by] = cells[i];
			const st = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) || 1;
			for (let k = 0; k < st; k++) {
				const x = Math.round(ax + ((bx - ax) * k) / st), y = Math.round(ay + ((by - ay) * k) / st);
				const f = dep.flags[y * w + x];
				const len = (Math.hypot(bx - ax, by - ay) / st) * mpp;
				mark('tss', f, 1, x, y);
				mark('restricted', f, 2, x, y);
				mark('caution', f, 4, x, y);
				was = f;
				if (f & 1) warn.tss += len;
				if (f & 2) warn.restricted += len;
				if (f & 4) warn.caution += len;
			}
		}
	const sc = cell(from), gc = cell(to);
	const snapped = { start: s[0] !== sc[0] || s[1] !== sc[1], end: g[0] !== gc[0] || g[1] !== gc[1] };
	const all = [{ lat: from.lat, lon: from.lon }, ...pts.slice(snapped.start ? 0 : 1, snapped.end ? pts.length : -1), { lat: to.lat, lon: to.lon }];
	let lenM = 0;
	for (let i = 1; i < all.length; i++) lenM += distM(all[i - 1], all[i]);
	for (const k in warn) warn[k] = Math.round(warn[k]);
	return { pts: all, lenM: Math.round(lenM), z, mpp: Math.round(mpp), src: { cm93: nCm93, gebco: nGebco }, snapped, warn, at };
}
