// Natural-Earth-Raster-Index (1°-Zellen, Küstensegmente [lon1, lat1, lon2, lat2, …] in 1/10000°) und die
// Starlink-Erinnerung (Ocean Mode zurückstellen). Abstände rechnet coastwatch.mjs (nearestCoast).
const Q = 1e4;
export const OFF_NM = 12; // weiter draußen: Ocean Mode wahrscheinlich eingeschaltet
export const BACK_NM = 6; // wieder so nah an Land: erinnern, Ocean Mode zurückzustellen
/** Abstände in sm (in der App einstellbar); zurück muss näher an Land liegen als draußen */
export function cleanStarlink(c) {
	const n = (x, lo, hi, d) => (c && x != null && Number.isFinite(Number(x)) && Number(x) >= lo && Number(x) <= hi ? Math.round(Number(x) * 10) / 10 : d);
	const offNm = n(c?.offNm, 3, 50, OFF_NM);
	return { offNm, backNm: Math.min(n(c?.backNm, 1, 49, BACK_NM), offNm - 1) };
}

/** GeoJSON-Features (Polygon/MultiPolygon) → Raster-Index */
export function buildIndex(features) {
	const idx = {};
	const add = (a, b) => {
		const [x1, y1] = a, [x2, y2] = b;
		for (let la = Math.floor(Math.min(y1, y2)); la <= Math.floor(Math.max(y1, y2)); la++)
			for (let lo = Math.floor(Math.min(x1, x2)); lo <= Math.floor(Math.max(x1, x2)); lo++)
				(idx[`${la},${lo}`] ??= []).push(Math.round(x1 * Q), Math.round(y1 * Q), Math.round(x2 * Q), Math.round(y2 * Q));
	};
	for (const f of features) {
		const g = f.geometry;
		const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
		for (const p of polys) for (const ring of p) for (let i = 1; i < ring.length; i++) add(ring[i - 1], ring[i]);
	}
	return idx;
}

/**
 * Alle 5 min mit dem Küstenabstand (m) aufrufen. st wird verändert (persistieren!).
 * Liefert 'offshore' beim ersten Mal > 12 sm, 'back' beim ersten Mal danach < 6 sm, sonst null.
 */
export function starlinkStep(st, distM, t, cfg = cleanStarlink(null)) {
	if (distM == null || Number.isNaN(distM)) return null;
	const nm = distM / 1852;
	st.distNm = Number.isFinite(nm) ? Math.round(nm * 10) / 10 : null;
	st.checked = t;
	if (nm > cfg.offNm && !st.offshore) {
		st.offshore = t;
		return 'offshore';
	}
	if (st.offshore && nm < cfg.backNm && !st.warn) {
		st.warn = t;
		return 'back';
	}
	return null;
}

/** Crew hat bestätigt (Ocean Mode zurückgestellt bzw. nicht nötig) → bis zur nächsten Fahrt über 12 sm Ruhe */
export function starlinkAck(st) {
	delete st.offshore;
	delete st.warn;
	return st;
}
