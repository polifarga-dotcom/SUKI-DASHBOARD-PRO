// Kleine Übersichtskarte (SVG) für eine Seewetter-Warnung: Küstenlinien aus den Offline-Küstendaten,
// Rechteck des Seegebiets und Bootsposition. Läuft ohne Internet.

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** box = [lat0, lat1, lon0, lon1]; boat = {lat, lon} oder null; cells(la, lo) → { q, s } (s = lon1, lat1, lon2, lat2, …) */
export function seaMapSvg(cells, box, boat, name = '', W = 260) {
	let [s, n, w, e] = box;
	if (boat && Number.isFinite(boat.lat) && Number.isFinite(boat.lon)) {
		(s = Math.min(s, boat.lat)), (n = Math.max(n, boat.lat)), (w = Math.min(w, boat.lon)), (e = Math.max(e, boat.lon));
	} else boat = null;
	const pad = Math.max(n - s, e - w) * 0.15 + 0.3;
	(s -= pad), (n += pad), (w -= pad), (e += pad);
	const k = Math.cos((((s + n) / 2) * Math.PI) / 180); // Längengrade schrumpfen mit der Breite
	const H = Math.round(Math.min(Math.max((W * (n - s)) / ((e - w) * k), 120), 260));
	const sx = W / (e - w), sy = H / (n - s);
	const X = (lon) => +((lon - w) * sx).toFixed(1), Y = (lat) => +((n - lat) * sy).toFixed(1);
	// Segmente auf 0,5-px-Raster runden und doppelte/zu kurze verwerfen → kleine Datei auch bei OSM-Küste
	const seen = new Set();
	let d = '';
	if (cells)
		for (let la = Math.floor(s); la <= Math.floor(n); la++)
			for (let lo = Math.floor(w); lo <= Math.floor(e); lo++) {
				const c = cells(la, lo);
				if (!c?.s) continue;
				for (let i = 0; i < c.s.length; i += 4) {
					const a = [c.s[i], c.s[i + 1], c.s[i + 2], c.s[i + 3]].map((v) => v / c.q);
					const p = [X(a[0]), Y(a[1]), X(a[2]), Y(a[3])].map((v) => Math.round(v * 2) / 2);
					if (p[0] === p[2] && p[1] === p[3]) continue;
					const key = p.join(',');
					if (seen.has(key)) continue;
					seen.add(key);
					d += `M${p[0]} ${p[1]}L${p[2]} ${p[3]}`;
				}
			}
	const [bs, bn, bw, be] = box;
	const r = { x: X(bw), y: Y(bn), w: +((be - bw) * sx).toFixed(1), h: +((bn - bs) * sy).toFixed(1) };
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">` +
		`<rect width="${W}" height="${H}" fill="#d9ebf5"/>` +
		`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#e0302a33" stroke="#c0201a" stroke-width="2" stroke-dasharray="6 3"/>` +
		(d ? `<path d="${d}" fill="none" stroke="#3a3f45" stroke-width="1" stroke-linecap="round"/>` : '') +
		(name ? `<text x="${r.x + 4}" y="${r.y + 14}" font-family="sans-serif" font-size="12" font-weight="700" fill="#a01510">${esc(name)}</text>` : '') +
		(boat ? `<circle cx="${X(boat.lon)}" cy="${Y(boat.lat)}" r="5" fill="#0a58ca" stroke="#fff" stroke-width="2"/>` : '') +
		`</svg>`;
}
