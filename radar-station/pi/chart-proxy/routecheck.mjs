// Routen-Sicherheitscheck gegen die Offline-Daten des Pi: Küstenlinie (Land), GEBCO-Tiefe (flach) und eigene Detailkarten.
// Nur ein grobes Warnnetz: GEBCO hat ~450 m Raster, die Küstenlinie ist vereinfacht – ersetzt nicht den Blick in die Karte.
import { rayCoast, rayShallow } from './coastwatch.mjs';

const MPD = 111320; // m je Grad Breite
const END_M = 300; // Treffer so nah an einem Wegpunkt ignorieren (Hafen-Wegpunkte liegen oft „an Land“ oder im Flachen)
const local = (a, b) => [(b.lon - a.lon) * MPD * Math.cos((a.lat * Math.PI) / 180), (b.lat - a.lat) * MPD];
const at = (a, ux, uy, t) => ({ lat: a.lat + (uy * t) / MPD, lon: a.lon + (ux * t) / (MPD * Math.cos((a.lat * Math.PI) / 180)) });

/**
 * pts: [{lat, lon}], opt: { cells?, depth?, minDepth (m, positiv), hasDetail?: (lat, lon) => bool }
 * → [{ i (Index des Strecken-Endpunkts), len, land: {m, lat, lon} | null, shallow: {m, z, lat, lon} | null, noChart: {frac, lat, lon} | null }]
 */
export function checkRoute(pts, opt) {
	const out = [];
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1], b = pts[i];
		const [x, y] = local(a, b);
		const len = Math.hypot(x, y);
		const leg = { i, len: Math.round(len), land: null, shallow: null, noChart: null };
		if (len > 2 * END_M) {
			const dir = Math.atan2(x, y), ux = x / len, uy = y / len;
			const start = at(a, ux, uy, END_M), inner = len - 2 * END_M;
			if (opt.cells) {
				const h = rayCoast(opt.cells, start, [dir], inner);
				if (h) leg.land = { m: Math.round(h.m + END_M), lat: h.lat, lon: h.lon };
			}
			if (opt.depth && opt.minDepth > 0) {
				const h = rayShallow(opt.depth, start, [dir], inner, opt.minDepth, Math.max(100, Math.min(500, inner / 2000)));
				if (h) leg.shallow = { m: Math.round(h.m + END_M), z: Math.round(h.z * 10) / 10, lat: h.lat, lon: h.lon };
			}
		}
		if (opt.hasDetail) {
			// höchstens 120 Stichproben je Strecke (lange Ozean-Schläge sonst sehr viele Abfragen)
			const n = Math.max(2, Math.min(120, Math.ceil(len / 2000)));
			let miss = 0, first = null;
			for (let k = 0; k <= n; k++) {
				const p = at(a, x / (len || 1), y / (len || 1), (len * k) / n);
				if (!opt.hasDetail(p.lat, p.lon)) (miss++, (first ??= p));
			}
			if (miss) leg.noChart = { frac: Math.round((miss / (n + 1)) * 100) / 100, lat: first.lat, lon: first.lon };
		}
		out.push(leg);
	}
	return out;
}
