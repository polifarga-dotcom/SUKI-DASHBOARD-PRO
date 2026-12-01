// Gezeiten aus dem Open-Meteo-Meerespegel (sea_level_height_msl: Gezeiten + Windstau, Modell ca. 8 km).
// Stündliche Werte → Hoch-/Niedrigwasser per Parabel durch drei Stunden (Zeit auf Minuten genau genug).
const URL0 = 'https://marine-api.open-meteo.com/v1/marine';

export const tideUrl = (lat, lon) => `${URL0}?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&hourly=sea_level_height_msl&timeformat=unixtime&timezone=GMT&past_days=1&forecast_days=7`;

/** Hoch- und Niedrigwasser aus einer Stundenreihe [{t (ms), h (m)}] */
export function extremes(pts) {
	const out = [];
	for (let i = 1; i < pts.length - 1; i++) {
		const [a, b, c] = [pts[i - 1].h, pts[i].h, pts[i + 1].h];
		if (![a, b, c].every(Number.isFinite)) continue;
		const hi = b > a && b >= c, lo = b < a && b <= c;
		if (!hi && !lo) continue;
		const den = a - 2 * b + c;
		const x = den ? (0.5 * (a - c)) / den : 0; // Scheitel der Parabel, −0,5…0,5 Stunden
		const h = b - 0.25 * (a - c) * x;
		const step = pts[i + 1].t - pts[i].t;
		out.push({ t: Math.round(pts[i].t + x * step), h: Math.round(h * 100) / 100, hi });
	}
	return out;
}

/** Antwort von Open-Meteo → {pts, ext, range} */
export function tideConvert(j) {
	const tt = j?.hourly?.time ?? [], hh = j?.hourly?.sea_level_height_msl ?? [];
	const pts = tt.map((t, i) => ({ t: t * 1000, h: hh[i] })).filter((p) => Number.isFinite(p.h));
	if (pts.length < 3) return null;
	const hs = pts.map((p) => p.h);
	return { lat: j.latitude, lon: j.longitude, pts, ext: extremes(pts), range: Math.round((Math.max(...hs) - Math.min(...hs)) * 100) / 100 };
}
