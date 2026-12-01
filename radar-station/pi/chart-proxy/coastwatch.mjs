// Küstenwache: Korridor voraus (Land/Untiefe in x min), Landfall, Legerwall vor Anker, Ankerkreis, Drift, MOB-Drift.
// Datenquellen werden übergeben (reine Funktionen, testbar):
//   cells(la, lo) → { q, s } Küstensegmente der 1°-Zelle [lon1, lat1, lon2, lat2, …] in 1/q Grad (oder undefined)
//   depth(lat, lon) → Höhe in m (negativ = Wassertiefe) oder null
// Ebene Näherung um den Bootsort (gut bis ~100 sm).
const MPD = 111320;
const KN = 1852 / 3600; // m/s je kn
const NM = 1852;
export const LANDFALL_MAX_NM = 100;

export const DEFAULTS = {
	on: true, // Küstenwarnung (Korridor voraus)
	warnMin: 15, // Warnung, wenn Land/Untiefe in so vielen Minuten erreicht
	alarmMin: 5, // Alarm mit Ton
	safeNm: 0.2, // Korridorbreite (halbe Breite) = Sicherheitsabstand
	minDepth: 4, // Wasser flacher als das gilt als Untiefe (GEBCO)
	minKn: 2, // darunter keine Korridorwarnung (Hafen, Anker, Manöver)
	fanDeg: 10, // Fächer ± um den COG (Strom, Steuern, GPS)
	leeOn: true, // Legerwall vor Anker
	leeKn: 20,
	leeM: 500,
	anchorCircOn: true, // Ankerkreis reicht ans Ufer
	driftOn: true, // Drift ohne Motor/Anker
	driftMin: 30
};
const RANGE = { warnMin: [1, 60], alarmMin: [1, 30], safeNm: [0.05, 2], minDepth: [0, 30], minKn: [0.5, 6], fanDeg: [0, 30], leeKn: [5, 60], leeM: [100, 3000], driftMin: [5, 120] };

/** Einstellungen aus der App prüfen (unbekannte Felder weg, Zahlen begrenzen) */
export function cleanCfg(c = {}) {
	const out = { ...DEFAULTS };
	for (const [k, d] of Object.entries(DEFAULTS)) {
		const v = c[k];
		if (typeof d === 'boolean' && typeof v === 'boolean') out[k] = v;
		if (typeof d === 'number' && typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(RANGE[k][1], Math.max(RANGE[k][0], v));
	}
	if (out.alarmMin > out.warnMin) out.alarmMin = out.warnMin;
	return out;
}

/** kleinstes t ≥ 0 entlang des Strahls t·u (Ursprung 0), ab dem der Abstand zur Strecke AB ≤ r ist; sonst Infinity */
export function capsuleHit(ux, uy, r, ax, ay, bx, by) {
	const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
	// Ursprung schon im Puffer?
	const w0 = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
	if (Math.hypot(ax + w0 * dx, ay + w0 * dy) <= r) return 0;
	let best = Infinity;
	// Kreise um A und B
	for (const [px, py] of [[ax, ay], [bx, by]]) {
		const b = ux * px + uy * py, c = px * px + py * py - r * r, disc = b * b - c;
		if (disc >= 0) {
			const t = b - Math.sqrt(disc);
			if (t >= 0 && t < best) best = t;
		}
	}
	// parallel versetzte Strecken (± r)
	const l = Math.sqrt(l2);
	if (l) {
		const nx = -dy / l, ny = dx / l;
		for (const s of [r, -r]) {
			const px = ax + s * nx, py = ay + s * ny;
			// t·u = P + w·d  →  Kreuzprodukte
			const den = ux * dy - uy * dx;
			if (Math.abs(den) < 1e-12) continue;
			const t = (px * dy - py * dx) / den;
			const w = (px * uy - py * ux) / den;
			if (t >= 0 && w >= 0 && w <= 1 && t < best) best = t;
		}
	}
	return best;
}

const frame = (lat) => [MPD * Math.cos((lat * Math.PI) / 180), MPD];
const toPos = (pos, x, y) => {
	const [kx, ky] = frame(pos.lat);
	return { lat: pos.lat + y / ky, lon: pos.lon + x / kx };
};

/** Küstensegmente, die das Rechteck box = [x0, y0, x1, y1] (lokale m um pos) berühren → f(ax, ay, bx, by) */
function eachSeg(cells, pos, box, f) {
	const [kx, ky] = frame(pos.lat);
	const [x0, y0, x1, y1] = box;
	for (let la = Math.floor(pos.lat + y0 / ky); la <= Math.floor(pos.lat + y1 / ky); la++)
		for (let lo = Math.floor(pos.lon + x0 / kx); lo <= Math.floor(pos.lon + x1 / kx); lo++) {
			const c = cells(la, ((((lo + 180) % 360) + 360) % 360) - 180);
			if (!c?.s) continue;
			const { q, s } = c;
			for (let i = 0; i < s.length; i += 4) {
				const ax = (s[i] / q - pos.lon) * kx, bx = (s[i + 2] / q - pos.lon) * kx;
				if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1) continue; // schnell: ganz außerhalb
				const ay = (s[i + 1] / q - pos.lat) * ky, by = (s[i + 3] / q - pos.lat) * ky;
				if (Math.max(ay, by) < y0 || Math.min(ay, by) > y1) continue;
				f(ax, ay, bx, by);
			}
		}
}

/** Abstand (m) zur nächsten Küste, Infinity wenn weiter als maxM */
export function nearestCoast(cells, pos, maxM = 40000) {
	let best = Infinity;
	eachSeg(cells, pos, [-maxM, -maxM, maxM, maxM], (ax, ay, bx, by) => {
		const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
		const w = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
		const d = Math.hypot(ax + w * dx, ay + w * dy);
		if (d < best) best = d;
	});
	return best <= maxM ? best : Infinity;
}

/** erster Küstentreffer über mehrere Strahlen (Richtungen rad, rechtweisend), Breite r → { m, dir, lat, lon } oder null */
export function rayCoast(cells, pos, dirs, maxM, r = 0) {
	const us = dirs.map((d) => [Math.sin(d), Math.cos(d)]);
	let best = Infinity, bi = 0;
	// stückweise (je 10 sm) nur den Streifen um die Strahlen absuchen, beim ersten Treffer aufhören
	const L = 10 * NM;
	for (let a = 0; a < maxM && best > a; a += L) {
		const b = Math.min(maxM, a + L);
		const xs = us.flatMap(([x]) => [x * a, x * b]), ys = us.flatMap(([, y]) => [y * a, y * b]);
		const box = [Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r];
		eachSeg(cells, pos, box, (ax, ay, bx, by) => {
			for (let i = 0; i < us.length; i++) {
				const t = capsuleHit(us[i][0], us[i][1], r, ax, ay, bx, by);
				if (t < best) [best, bi] = [t, i];
			}
		});
	}
	if (!(best <= maxM)) return null;
	return { m: best, dir: dirs[bi], ...toPos(pos, us[bi][0] * best, us[bi][1] * best) };
}

/** erster Punkt flacher als minDepth entlang der Strahlen (Schritt step m) → { m, dir, lat, lon, z } oder null */
export function rayShallow(depth, pos, dirs, maxM, minDepth, step = 100) {
	let best = null;
	for (const d of dirs) {
		const ux = Math.sin(d), uy = Math.cos(d);
		for (let t = step; t <= maxM && (!best || t < best.m); t += step) {
			const p = toPos(pos, ux * t, uy * t);
			const z = depth(p.lat, p.lon);
			if (z != null && z > -minDepth) {
				best = { m: t, dir: d, ...p, z };
				break;
			}
		}
	}
	return best;
}

const fan = (c, deg) => (deg > 0 ? [c - (deg * Math.PI) / 180, c - (deg * Math.PI) / 360, c, c + (deg * Math.PI) / 360, c + (deg * Math.PI) / 180] : [c]);

/**
 * Eine Auswertung (alle ~10 s).
 * inp: { t, lat, lon, cog (rad), sog (kn, geglättet), twd (rad), tws (kn), eng, anchor: { act, alarm, lat?, lon?, rad }, mob: [{ id, lat, lon, t }], snoozeUntil }
 */
export function evaluate(inp, cfgIn, cells, depth) {
	const cfg = cleanCfg(cfgIn);
	const out = { corridor: null, landfall: null, lee: null, anchorCirc: null, drift: null, mob: [] };
	if (inp.lat == null || inp.lon == null || !cells) return out;
	const pos = { lat: inp.lat, lon: inp.lon };
	const sog = inp.sog ?? 0, ms = sog * KN;
	const hasCog = inp.cog != null && Number.isFinite(inp.cog);
	const safe = cfg.safeNm * NM;
	const startZ = depth ? depth(pos.lat, pos.lon) : null;
	// Untiefen nur prüfen, wenn wir selbst laut GEBCO tiefer stehen (an der Küste ist das Raster ungenau)
	const useDepth = depth && startZ != null && startZ <= -cfg.minDepth;
	const ahead = (dirs, maxM) => {
		const land = rayCoast(cells, pos, dirs, maxM, safe);
		const sh = useDepth ? rayShallow(depth, pos, dirs, Math.min(maxM, land?.m ?? Infinity), cfg.minDepth) : null;
		return sh && (!land || sh.m < land.m) ? { ...sh, kind: 'shallow' } : land ? { ...land, kind: 'land' } : null;
	};

	// 1. Korridor voraus
	if (cfg.on && hasCog && sog >= cfg.minKn) {
		const rangeM = ms * cfg.warnMin * 60;
		const dirs = fan(inp.cog, cfg.fanDeg);
		const h = ahead(dirs, rangeM);
		const snoozed = inp.snoozeUntil > inp.t;
		const min = h ? h.m / ms / 60 : null;
		out.corridor = { rangeM, dirs, safeM: safe, snoozed, level: !h || snoozed ? 'ok' : min <= cfg.alarmMin ? 'alarm' : 'warn', ...(h && { m: h.m, min, kind: h.kind, lat: h.lat, lon: h.lon }) };
	}
	// 3. Landfall: nächstes Land genau voraus (ohne Breite), bis 100 sm
	if (hasCog && sog >= 0.5) {
		const h = rayCoast(cells, pos, [inp.cog], LANDFALL_MAX_NM * NM, 0);
		out.landfall = h ? { m: h.m, min: h.m / ms / 60, lat: h.lat, lon: h.lon } : { m: null, min: null };
	}
	// 1. Legerwall vor Anker: starker Wind auf eine nahe Küste in Lee
	const anchored = !!inp.anchor?.act;
	if (cfg.leeOn && anchored && inp.twd != null && inp.tws != null) {
		const h = rayCoast(cells, pos, fan(inp.twd + Math.PI, 30), cfg.leeM, 0);
		if (h && inp.tws >= cfg.leeKn) out.lee = { m: h.m, tws: inp.tws };
	}
	// 2. Ankerkreis: reicht der Schwojkreis (um den Anker, sonst um das Boot) bis ans Ufer?
	if (cfg.anchorCircOn && anchored && inp.anchor.rad) {
		const c = inp.anchor.lat != null ? { lat: inp.anchor.lat, lon: inp.anchor.lon } : pos;
		const d = nearestCoast(cells, c, inp.anchor.rad + 200);
		if (d < inp.anchor.rad + 30) out.anchorCirc = { m: d, rad: inp.anchor.rad, clear: Math.round(d - inp.anchor.rad) };
	}
	// 4. Drift: langsam ohne Motor und nicht (sicher) vor Anker → wann Land?
	if (cfg.driftOn && hasCog && !inp.eng && sog >= 0.3 && sog < cfg.minKn && (!anchored || inp.anchor.alarm)) {
		const h = ahead(fan(inp.cog, cfg.fanDeg), ms * cfg.driftMin * 60);
		if (h) out.drift = { m: h.m, min: h.m / ms / 60, kind: h.kind };
	}
	// 5. MOB-Drift: Abdrift ≈ 3 % der Windgeschwindigkeit nach Lee (ohne Strom) → geschätzte Position, Zeit bis Land
	if (inp.twd != null && inp.tws != null)
		for (const m of inp.mob ?? []) {
			const v = 0.03 * inp.tws * KN, dir = inp.twd + Math.PI;
			const dt = Math.max(0, (inp.t - m.t) / 1000);
			const p = toPos({ lat: m.lat, lon: m.lon }, Math.sin(dir) * v * dt, Math.cos(dir) * v * dt);
			const h = v > 0 ? rayCoast(cells, p, [dir], 10 * NM, 0) : null;
			out.mob.push({ id: m.id, lat: p.lat, lon: p.lon, driftKn: v / KN, m: h?.m ?? null, min: h ? h.m / v / 60 : null });
		}
	return out;
}
