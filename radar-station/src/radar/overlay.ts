// Canvas2D-Overlay über dem Radarbild: Ringe, Kompassrose, Headingline, Eigenschiff, AIS/ARPA, Vektoren,
// Tracks, CPA-Punkte, EBL/VRM, Guard Zones, Marker, Cursor.
import { wpWeather } from '../../pi/chart-proxy/routes.mjs';
import { routeLength, D2R, bearingOf, fmtDeg, fmtDist, norm2pi, numStr, ringStep, toLocal, NM, KN, dec, type LatLon } from '../lib/geo';
import type { Settings, Theme } from '../lib/settings.svelte';
import type { OwnShip } from '../data/signalk.svelte';
import type { Target } from '../collision/targets.svelte';
import type { CoastState } from '../data/coastwatch.svelte';
import type { Ebl, Marker } from './tools.svelte';
import type { Layline } from '../lib/layline';
import { toScreen, type View } from './view';
import { markIcon } from './markIcons';
import { wpName } from '../lib/wpName';
import { ICONS } from '../ui/icons';

const paths = new Map<string, Path2D>();
const pathOf = (k: string) => paths.get(k) ?? paths.set(k, new Path2D(ICONS[k] ?? '')).get(k)!;
import { squallEncounter, squallPos, squallVel, type Squall } from '../collision/squall';

export interface OverlayInput {
	view: View;
	range: number; // am Radar eingestellte Range (m)
	s: Settings;
	own: OwnShip;
	heading: number | null;
	targets: Target[];
	selected: string | null;
	ebl: Ebl[];
	markers: Marker[];
	squalls: Squall[];
	cursor: LatLon | null;
	/** Hinweisstellen von „Route hierhin“ (TSS/Sperr-/Vorsichtsgebiet), Text schon übersetzt */
	hazards?: { p: LatLon; label: string }[];
	guardHit: [boolean, boolean];
	/** Ziele mit aktivem Alarm (true = noch nicht quittiert → pulsiert) */
	alarmKeys: Map<string, boolean>;
	track: [number, number, number][];
	measure: LatLon[] | null;
	/** gespeicherte, eingeblendete Routen */
	routes: { name: string; color: string; pts: (LatLon & { name?: string })[] }[];
	alignFirst: LatLon | null;
	/** aktive Navigation: Ziel-Wegpunkt (gestrichelte Linie vom Boot, Ankunftskreis) */
	nav?: { to: LatLon; name: string; arriveM: number } | null;
	/** Laylines zum Ziel (Kreuz/Vorwind) mit Wende-/Halsenpunkt; Texte schon übersetzt */
	lay?: { dest: LatLon; lay: Layline; turn: string } | null;
	/** Küstenwache vom Pi: Korridor voraus, Landfall-Punkt, MOB-Abdrift */
	coast?: CoastState | null;
	now: number;
	label: string; // z. B. „A“ im Dual-Range-Modus
}

interface Colors {
	ring: string;
	ringText: string;
	heading: string;
	own: string;
	safe: string;
	caution: string;
	danger: string;
	lost: string;
	aton: string;
	arpa: string;
	text: string;
	textBg: string;
	ebl: string;
	vrm: string;
	guard: string;
	guardHit: string;
	compass: string;
	track: string;
	mark: string;
	ownTrack: string;
	ownFill: string;
	guardFill: string;
	guardFillHit: string;
}

const COLORS: Record<Theme, Colors> = {
	day: {
		ring: 'rgba(160,200,230,.32)',
		ringText: 'rgba(200,225,245,.85)',
		heading: 'rgba(255,255,255,.75)',
		own: '#ffffff',
		safe: '#39d98a',
		caution: '#ffb020',
		danger: '#ff3b3b',
		lost: '#9aa4ae',
		aton: '#c084fc',
		arpa: '#4fc3ff',
		text: '#e9f2fa',
		textBg: 'rgba(5,10,18,.62)',
		ebl: '#ffd23f',
		vrm: '#ffd23f',
		guard: 'rgba(255,210,63,.55)',
		guardHit: 'rgba(255,59,59,.9)',
		compass: 'rgba(200,225,245,.7)',
		track: 'rgba(200,225,245,.45)',
		mark: '#ff8a3d',
		ownTrack: '#ff4fd8',
		ownFill: 'rgba(255,255,255,.08)',
		guardFill: 'rgba(255,210,63,.06)',
		guardFillHit: 'rgba(255,59,59,.18)'
	},
	dusk: {
		ring: 'rgba(120,170,210,.28)',
		ringText: 'rgba(170,205,235,.8)',
		heading: 'rgba(230,240,250,.6)',
		own: '#e9f2fa',
		safe: '#2fc77e',
		caution: '#f5a623',
		danger: '#ff4040',
		lost: '#8892a0',
		aton: '#b48cf2',
		arpa: '#43b6f0',
		text: '#d8e6f2',
		textBg: 'rgba(3,7,12,.6)',
		ebl: '#f2c94c',
		vrm: '#f2c94c',
		guard: 'rgba(242,201,76,.45)',
		guardHit: 'rgba(255,64,64,.85)',
		compass: 'rgba(170,205,235,.6)',
		track: 'rgba(170,205,235,.4)',
		mark: '#ff8a3d',
		ownTrack: '#e04bc4',
		ownFill: 'rgba(255,255,255,.06)',
		guardFill: 'rgba(242,201,76,.05)',
		guardFillHit: 'rgba(255,64,64,.18)'
	},
	night: {
		ring: 'rgba(150,30,20,.45)',
		ringText: 'rgba(190,50,35,.85)',
		heading: 'rgba(200,50,35,.7)',
		own: '#d0402c',
		safe: '#a8321f',
		caution: '#d4572a',
		danger: '#ff3b1f',
		lost: '#6a2418',
		aton: '#8f2a1c',
		arpa: '#b23a26',
		text: '#c8442e',
		textBg: 'rgba(0,0,0,.7)',
		ebl: '#d65a32',
		vrm: '#d65a32',
		guard: 'rgba(180,50,30,.5)',
		guardHit: 'rgba(255,59,31,.9)',
		compass: 'rgba(170,45,30,.7)',
		track: 'rgba(150,40,25,.5)',
		mark: '#c84a2a',
		ownTrack: '#8f2a1c',
		ownFill: 'rgba(208,64,44,.10)',
		guardFill: 'rgba(180,50,30,.06)',
		guardFillHit: 'rgba(255,59,31,.20)'
	}
};

export function drawOverlay(ctx: CanvasRenderingContext2D, I: OverlayInput) {
	const { view: v, s } = I;
	const C = COLORS[s.theme];
	const W = v.width;
	const H = v.height;
	ctx.save();
	ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
	ctx.clearRect(0, 0, W, H);
	const R = I.range * v.ppm; // Radius der Range in px
	const font = (px: number, w = 500) => `${w} ${px}px ui-sans-serif, -apple-system, "SF Pro Text", system-ui, sans-serif`;

	// ── Range-Ringe ──
	if (s.rings && I.range > 0) {
		const { step, count } = ringStep(I.range);
		ctx.strokeStyle = C.ring;
		ctx.lineWidth = 1;
		ctx.font = font(11);
		ctx.fillStyle = C.ringText;
		ctx.textAlign = 'left';
		ctx.textBaseline = 'bottom';
		for (let i = 1; i <= count; i++) {
			const r = step * i * v.ppm;
			ctx.beginPath();
			ctx.arc(v.cx, v.cy, r, 0, Math.PI * 2);
			ctx.stroke();
			// Beschriftung bei 45° links oben, nicht über der Headingline
			const a = -Math.PI * 0.75;
			ctx.fillText(ringLabel(step * i), v.cx + Math.cos(a) * r + 3, v.cy + Math.sin(a) * r - 2);
		}
	}

	// ── Kompassrose am äußeren Ring ──
	if (s.compass && I.range > 0) {
		ctx.strokeStyle = C.compass;
		ctx.fillStyle = C.compass;
		ctx.font = font(11, 600);
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		for (let d = 0; d < 360; d += 5) {
			const a = (d * D2R - v.up) - Math.PI / 2;
			const len = d % 30 === 0 ? 10 : d % 10 === 0 ? 6 : 3;
			const x0 = v.cx + Math.cos(a) * R;
			const y0 = v.cy + Math.sin(a) * R;
			ctx.beginPath();
			ctx.moveTo(x0, y0);
			ctx.lineTo(v.cx + Math.cos(a) * (R - len), v.cy + Math.sin(a) * (R - len));
			ctx.stroke();
			if (d % 30 === 0) {
				const tx = v.cx + Math.cos(a) * (R - 20);
				const ty = v.cy + Math.sin(a) * (R - 20);
				if (tx > 8 && tx < W - 8 && ty > 8 && ty < H - 8) ctx.fillText(d === 0 ? 'N' : String(d).padStart(3, '0'), tx, ty);
			}
		}
	}

	// ── Guard Zones (relativ zum Bug) ──
	const hdg = I.heading ?? 0;
	for (let z = 0; z < 2; z++) {
		const g = s.guard[z];
		if (!g.enabled) continue;
		const full = Math.abs(norm2pi(g.end - g.start)) < 1e-6;
		const a0 = hdg + g.start - v.up - Math.PI / 2;
		const a1 = full ? a0 + Math.PI * 2 : hdg + g.end - v.up - Math.PI / 2;
		const end = full ? a1 : a0 + norm2pi(g.end - g.start);
		ctx.beginPath();
		ctx.arc(v.cx, v.cy, g.outer * v.ppm, a0, end);
		ctx.arc(v.cx, v.cy, g.inner * v.ppm, end, a0, true);
		ctx.closePath();
		const hit = I.guardHit[z];
		ctx.fillStyle = hit && Math.floor(I.now / 400) % 2 ? C.guardFillHit : C.guardFill;
		ctx.fill();
		ctx.setLineDash([6, 4]);
		ctx.strokeStyle = hit ? C.guardHit : C.guard;
		ctx.lineWidth = 1.5;
		ctx.stroke();
		ctx.setLineDash([]);
	}

	// ── Headingline + eigener COG-Vektor ──
	if (s.headingLine && I.heading != null) {
		const a = I.heading - v.up - Math.PI / 2;
		ctx.strokeStyle = C.heading;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.moveTo(v.cx, v.cy);
		const far = Math.hypot(W, H) * 1.5;
		ctx.lineTo(v.cx + Math.cos(a) * far, v.cy + Math.sin(a) * far);
		ctx.stroke();
	}
	const own = I.own;
	if (own.cog != null && own.sog != null && own.sog > 0.3 && s.vectorMode === 'true') {
		const L = own.sog * s.aisVectorMin * 60;
		const [ex, ey] = toScreen(v, Math.sin(own.cog) * L, Math.cos(own.cog) * L);
		ctx.strokeStyle = C.own;
		ctx.lineWidth = 2;
		ctx.setLineDash([8, 5]);
		ctx.beginPath();
		ctx.moveTo(v.cx, v.cy);
		ctx.lineTo(ex, ey);
		ctx.stroke();
		ctx.setLineDash([]);
	}

	// ── Kielspur ──
	if (own.pos && I.track.length > 1) {
		ctx.strokeStyle = C.ownTrack;
		ctx.lineWidth = 2;
		ctx.lineJoin = 'round';
		ctx.beginPath();
		// Punkte, die weniger als 3 px vom zuletzt gezeichneten liegen, auslassen (lange Spuren bleiben billig)
		let px = NaN;
		let py = NaN;
		for (let i = 0; i < I.track.length; i++) {
			const [, lat, lon] = I.track[i];
			const [sx, sy] = toScreen(v, ...toLocal(own.pos!, { lat, lon }));
			if (i && i < I.track.length - 1 && Math.abs(sx - px) < 3 && Math.abs(sy - py) < 3) continue;
			i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy);
			px = sx;
			py = sy;
		}
		ctx.lineTo(v.cx, v.cy);
		ctx.stroke();
	}

	// ── Marker / MOB ──
	if (own.pos) {
		for (const m of I.markers) {
			if (m.kind !== 'mob') continue;
			const [x, y] = toLocal(own.pos, m.pos);
			const [sx, sy] = toScreen(v, x, y);
			ctx.strokeStyle = C.danger;
			ctx.lineWidth = 2;
			ctx.setLineDash([8, 6]);
			ctx.beginPath();
			ctx.moveTo(v.cx, v.cy);
			ctx.lineTo(sx, sy);
			ctx.stroke();
			ctx.setLineDash([]);
		}
		for (const m of I.markers) {
			const [x, y] = toLocal(own.pos, m.pos);
			const [sx, sy] = toScreen(v, x, y);
			if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
			// Symbol (24er-SVG-Pfad) auf dunkler Scheibe (Nachtfarben bleiben erhalten)
			const col = m.kind === 'mob' ? C.danger : C.mark;
			ctx.fillStyle = C.textBg;
			ctx.strokeStyle = col;
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.arc(sx, sy, 13, 0, Math.PI * 2);
			ctx.fill();
			ctx.stroke();
			ctx.save();
			ctx.translate(sx - 8.4, sy - 8.4);
			ctx.scale(0.7, 0.7);
			ctx.lineWidth = 2.6;
			ctx.lineCap = 'round';
			ctx.lineJoin = 'round';
			ctx.strokeStyle = col;
			ctx.stroke(pathOf(markIcon(m).icon));
			ctx.restore();
			label(ctx, C, font(11, 600), m.label, sx + 15, sy - 13);
		}
	}

	// ── Squalls: vermutete Position, frühere Markierungen, Zugvektor, Eintreffen ──
	if (own.pos)
		I.squalls.forEach((sq, i) => {
			const [x, y] = toLocal(own.pos!, squallPos(sq, I.now));
			const [sx, sy] = toScreen(v, x, y);
			ctx.strokeStyle = C.caution;
			ctx.fillStyle = C.caution;
			ctx.lineWidth = 2;
			for (const f of sq.fixes) {
				const [fx, fy] = toScreen(v, ...toLocal(own.pos!, f.pos));
				ctx.fillRect(fx - 2, fy - 2, 4, 4);
			}
			ctx.setLineDash([5, 4]);
			ctx.beginPath();
			ctx.arc(sx, sy, 16, 0, Math.PI * 2);
			ctx.stroke();
			ctx.setLineDash([]);
			const vel = squallVel(sq);
			let txt = `SQ${i + 1}`;
			if (vel) {
				const T = I.s.aisVectorMin * 60;
				const [ex, ey] = toScreen(v, x + vel[0] * T, y + vel[1] * T);
				ctx.beginPath();
				ctx.moveTo(sx, sy);
				ctx.lineTo(ex, ey);
				ctx.stroke();
				txt += ` ${dec(Math.hypot(vel[0], vel[1]) / KN, 0)} kn`;
				const e = squallEncounter(sq, own.pos!, { course: own.cog, speed: own.sog }, I.now);
				if (e && e.tcpa > 0 && e.tcpa < 3 * 3600) txt += ` · ${fmtDist(e.cpa)} / ${Math.round(e.tcpa / 60)} min`;
			} else txt += ' ?';
			label(ctx, C, font(11, 700), txt, sx + 18, sy - 14);
		});

	// ── Ziele ──
	// platzierte Namensschilder in einem 64-px-Raster: nur Nachbarzellen prüfen (bei ~500 AIS-Zielen wichtig)
	const CELL = 64;
	const grid = new Map<number, [number, number, number, number][]>();
	const cellKey = (cx: number, cy: number) => cx * 4096 + cy;
	const order = [...I.targets].sort((a, b) => rank(b) - rank(a)); // gefährliche zuletzt = oben
	const labelsFirst = [...order].reverse();
	const pts = new Map<string, [number, number]>();
	const dt = (I.now - (I.targets[0]?.t ?? I.now)) / 1000;
	for (const t of order) {
		// zwischen den 2-Hz-Berechnungen flüssig weiterbewegen (Relativbewegung)
		let x = t.x;
		let y = t.y;
		if (t.cog != null && t.sog != null && t.sog > 0.26) {
			x += Math.sin(t.cog) * t.sog * dt;
			y += Math.cos(t.cog) * t.sog * dt;
		}
		if (own.cog != null && own.sog != null && own.sog > 0.26) {
			x -= Math.sin(own.cog) * own.sog * dt;
			y -= Math.cos(own.cog) * own.sog * dt;
		}
		const [sx, sy] = toScreen(v, x, y);
		if (sx < -60 || sy < -60 || sx > W + 60 || sy > H + 60) continue;
		pts.set(t.key, [sx, sy]);
		const col = t.lost ? C.lost : t.danger === 'dangerous' ? C.danger : t.danger === 'caution' ? C.caution : t.kind === 'arpa' ? C.arpa : t.aisClass === 'ATON' ? C.aton : C.safe;
		const flash = t.danger === 'dangerous' && !t.lost && Math.floor(I.now / 500) % 2 === 0;

		// Past-Track
		if (own.pos && t.kind === 'ais' && t.vessel && s.aisTrackMin > 0 && t.vessel.track.length > 1) {
			const since = I.now - s.aisTrackMin * 60000;
			ctx.fillStyle = C.track;
			for (const p of t.vessel.track) {
				if (p.t < since) continue;
				const [tx, ty] = toLocal(own.pos, p);
				const [px, py] = toScreen(v, tx, ty);
				ctx.fillRect(px - 1, py - 1, 2, 2);
			}
		} else if (own.pos && t.kind === 'arpa' && t.arpa?.track && t.arpa.track.length > 1) {
			ctx.fillStyle = C.track;
			for (const p of t.arpa.track) {
				const [tx, ty] = toLocal(own.pos, p);
				const [px, py] = toScreen(v, tx, ty);
				ctx.fillRect(px - 1, py - 1, 2, 2);
			}
		}

		// Vektor
		if (t.cog != null && t.sog != null && t.sog > 0.25 && !t.lost) {
			const L = s.aisVectorMin * 60;
			let vx = Math.sin(t.cog) * t.sog;
			let vy = Math.cos(t.cog) * t.sog;
			if (s.vectorMode === 'relative' && own.cog != null && own.sog != null) {
				vx -= Math.sin(own.cog) * own.sog;
				vy -= Math.cos(own.cog) * own.sog;
			}
			const [ex, ey] = toScreen(v, x + vx * L, y + vy * L);
			ctx.strokeStyle = col;
			ctx.lineWidth = t.danger === 'dangerous' ? 2 : 1.3;
			ctx.beginPath();
			ctx.moveTo(sx, sy);
			ctx.lineTo(ex, ey);
			ctx.stroke();
		}

		// CPA-Punkte (nur gefährlich/Vorsicht/ausgewählt, zukünftig)
		if (t.enc && t.enc.tcpa > 0 && isFinite(t.enc.tcpa) && (t.danger !== 'safe' || t.key === I.selected) && own.cog != null && own.sog != null) {
			const tc = t.enc.tcpa;
			// gleiche Schwelle wie in der CPA-Rechnung: unter ~0,5 kn gilt das Eigenschiff als stillstehend
			const sp = own.sog > 0.26 ? own.sog : 0;
			const ox = Math.sin(own.cog) * sp * tc;
			const oy = Math.cos(own.cog) * sp * tc;
			const [ax, ay] = toScreen(v, ox, oy);
			const [bx, by] = toScreen(v, ox + t.enc.cpaX, oy + t.enc.cpaY);
			ctx.strokeStyle = col;
			ctx.setLineDash([3, 3]);
			ctx.lineWidth = 1.2;
			ctx.beginPath();
			ctx.moveTo(ax, ay);
			ctx.lineTo(bx, by);
			ctx.stroke();
			ctx.setLineDash([]);
			ctx.fillStyle = col;
			ctx.beginPath();
			ctx.arc(bx, by, 3, 0, Math.PI * 2);
			ctx.fill();
			ctx.strokeRect(ax - 3, ay - 3, 6, 6);
		}

		drawSymbol(ctx, v, t, sx, sy, col, flash, C);

		// Alarmziel: Ring, pulsiert bis zur Quittierung
		const al = I.alarmKeys.get(t.key);
		if (al !== undefined) {
			const ph = (I.now % 1000) / 1000;
			ctx.strokeStyle = C.danger;
			ctx.lineWidth = 2.5;
			ctx.globalAlpha = al ? 1 - ph * 0.7 : 0.8;
			ctx.beginPath();
			ctx.arc(sx, sy, al ? 20 + ph * 12 : 20, 0, Math.PI * 2);
			ctx.stroke();
			ctx.globalAlpha = 1;
		}

		if (t.key === I.selected) {
			ctx.strokeStyle = C.text;
			ctx.lineWidth = 1.5;
			const k = 15;
			const q = 6;
			for (const [dx, dy] of [
				[-1, -1],
				[1, -1],
				[1, 1],
				[-1, 1]
			]) {
				ctx.beginPath();
				ctx.moveTo(sx + dx * k, sy + dy * (k - q));
				ctx.lineTo(sx + dx * k, sy + dy * k);
				ctx.lineTo(sx + dx * (k - q), sy + dy * k);
				ctx.stroke();
			}
		}
	}

	// Namen mit Überlappungsunterdrückung (Gefährliche und Nahe zuerst)
	if (s.aisNames) {
		ctx.font = font(11, 600);
		for (const t of labelsFirst) {
			const p = pts.get(t.key);
			if (!p) continue;
			const txt = t.radarMatch != null ? `${t.label} ◦` : t.label;
			const w = ctx.measureText(txt).width + 6;
			const bx = p[0] + 12;
			const by = p[1] - 18;
			const c0 = Math.floor(bx / CELL);
			const c1 = Math.floor((bx + w) / CELL);
			const r0 = Math.floor(by / CELL);
			const r1 = Math.floor((by + 15) / CELL);
			let hit = false;
			for (let cx = c0; cx <= c1 && !hit; cx++)
				for (let cy = r0; cy <= r1 && !hit; cy++)
					hit = !!grid.get(cellKey(cx, cy))?.some(([x, y, ww, hh]) => bx < x + ww && bx + w > x && by < y + hh && by + 15 > y);
			if (hit) continue;
			const box: [number, number, number, number] = [bx, by, w, 15];
			for (let cx = c0; cx <= c1; cx++)
				for (let cy = r0; cy <= r1; cy++) {
					const k = cellKey(cx, cy);
					const arr = grid.get(k);
					if (arr) arr.push(box);
					else grid.set(k, [box]);
				}
			label(ctx, C, ctx.font, txt, bx, by + 12, t.danger === 'dangerous' ? C.danger : undefined);
		}
	}

	// ── EBL / VRM ──
	ctx.font = font(11, 700);
	I.ebl.forEach((e, i) => {
		if (!e.on) return;
		const brg = e.relative ? hdg + e.brg : e.brg;
		const a = brg - v.up - Math.PI / 2;
		ctx.strokeStyle = C.ebl;
		ctx.lineWidth = 1.5;
		ctx.setLineDash(i === 0 ? [10, 6] : [3, 5]);
		ctx.beginPath();
		ctx.moveTo(v.cx, v.cy);
		const far = Math.hypot(W, H) * 1.5;
		ctx.lineTo(v.cx + Math.cos(a) * far, v.cy + Math.sin(a) * far);
		ctx.stroke();
		if (e.vrm > 0) {
			ctx.strokeStyle = C.vrm;
			ctx.beginPath();
			ctx.arc(v.cx, v.cy, e.vrm * v.ppm, 0, Math.PI * 2);
			ctx.stroke();
			const lx = v.cx + Math.cos(a) * e.vrm * v.ppm;
			const ly = v.cy + Math.sin(a) * e.vrm * v.ppm;
			ctx.setLineDash([]);
			label(ctx, C, ctx.font, `${i + 1}`, lx + 6, ly - 6, C.ebl);
		}
		ctx.setLineDash([]);
	});

	// ── Eigenschiff (maßstäblich ab großem Zoom, sonst Symbol) ──
	const hd = I.heading ?? own.cog ?? 0;
	const lenPx = own.length * v.ppm;
	ctx.save();
	ctx.translate(v.cx, v.cy);
	ctx.rotate(hd - v.up);
	ctx.strokeStyle = C.own;
	ctx.fillStyle = C.ownFill;
	ctx.lineWidth = 2;
	if (lenPx > 26) {
		// Umriss nach Rumpfform aus dem Bootsprofil: Einrumpfer, Katamaran (2 Rümpfe + Brücke), Trimaran (Haupt- + Schwimmer)
		const L = lenPx;
		const B = own.beam * v.ppm;
		const hull = (x: number, w: number) => {
			ctx.beginPath();
			ctx.moveTo(x, -L / 2);
			ctx.quadraticCurveTo(x + w * 1.1, -L * 0.15, x + w, L / 2);
			ctx.lineTo(x - w, L / 2);
			ctx.quadraticCurveTo(x - w * 1.1, -L * 0.15, x, -L / 2);
			ctx.fill();
			ctx.stroke();
		};
		if (own.hull === 'cat') {
			const w = Math.min(B * 0.12, L * 0.06);
			ctx.fillRect(-B / 2 + w, -L * 0.1, B - 2 * w, L * 0.45);
			ctx.strokeRect(-B / 2 + w, -L * 0.1, B - 2 * w, L * 0.45);
			hull(-B / 2 + w, w);
			hull(B / 2 - w, w);
		} else if (own.hull === 'tri') {
			hull(0, L * 0.08);
			for (const sgn of [-1, 1]) {
				ctx.beginPath();
				ctx.ellipse((sgn * B) / 2 - sgn * B * 0.04, L * 0.05, B * 0.05, L * 0.38, 0, 0, Math.PI * 2);
				ctx.stroke();
			}
		} else hull(0, Math.min(B / 2, L * 0.17));
	} else {
		ctx.beginPath();
		ctx.moveTo(0, -13);
		ctx.lineTo(8, 9);
		ctx.lineTo(0, 5);
		ctx.lineTo(-8, 9);
		ctx.closePath();
		ctx.fill();
		ctx.stroke();
	}
	ctx.restore();

	// ── Routen ──
	if (own.pos) {
		for (const r of I.routes ?? []) {
			const ps = r.pts.map((p) => toScreen(v, ...toLocal(own.pos!, p)));
			ctx.strokeStyle = r.color;
			ctx.fillStyle = r.color;
			ctx.lineWidth = 2.5;
			ctx.beginPath();
			ps.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
			ctx.stroke();
			ps.forEach(([x, y], i) => {
				ctx.beginPath();
				ctx.arc(x, y, i === 0 || i === ps.length - 1 ? 5 : 3.5, 0, Math.PI * 2);
				ctx.fill();
				if (x < -100 || x > W + 100 || y < -100 || y > H + 100) return;
				const wx = wpWeather(r.pts[i].name);
				if (wx?.vals.TWD != null) windArrow(ctx, x, y, wx.vals.TWD * D2R - v.up, wx.vals.TWS ?? 0);
				// PredictWind: statt des langen Namens Uhrzeit + Wind
				// Kennung wie in Routenliste und Routenprüfung (WP01 … bzw. kurzer Name), damit Warnungen auffindbar sind
				const id = wpName(r.pts, i);
				const short = wx ? `${id} · ${new Date(wx.eta + wx.off * 6e4).toISOString().slice(11, 16)}${wx.vals.TWS != null ? ` · ${Math.round(wx.vals.TWS)} kn` : ''}` : id;
				const nm = i === 0 ? `${r.name} · ${short}` : short;
				if (nm) label(ctx, C, font(i === 0 ? 12 : 11, i === 0 ? 800 : 600), nm, x + 8, y - 6, r.color);
			});
		}
	}

	// ── aktive Navigation: Boot → Ziel-Wegpunkt ──
	if (own.pos && I.nav) {
		const [x, y] = toScreen(v, ...toLocal(own.pos, I.nav.to));
		const [ox, oy] = toScreen(v, 0, 0);
		const [rx] = toScreen(v, I.nav.arriveM, 0);
		ctx.save();
		ctx.strokeStyle = C.ebl;
		ctx.lineWidth = 2;
		ctx.setLineDash([8, 6]);
		ctx.beginPath();
		ctx.moveTo(ox, oy);
		ctx.lineTo(x, y);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.beginPath();
		ctx.arc(x, y, Math.max(6, Math.abs(rx - ox)), 0, Math.PI * 2);
		ctx.stroke();
		ctx.restore();
		label(ctx, C, font(12, 800), I.nav.name, x + 10, y + 14, C.ebl);
	}

	// ── Laylines: beide Bugs durchs Ziel (grün Wind von Steuerbord, rot von Backbord), Wendepunkt auf dem aktuellen Bug ──
	if (own.pos && I.lay && I.lay.lay.mode !== 'direct') {
		const { lay, dest, turn } = I.lay;
		const [dx, dy] = toLocal(own.pos, dest);
		const len = Math.max(Math.hypot(dx, dy) * 1.5, NM);
		const stbdH = lay.tack === 'stbd' ? lay.hdg : lay.otherHdg;
		const portH = lay.tack === 'stbd' ? lay.otherHdg : lay.hdg;
		ctx.save();
		ctx.lineWidth = 2;
		ctx.globalAlpha = 0.85;
		for (const [h, col] of [[stbdH, C.safe], [portH, C.danger]] as const) {
			const [x0, y0] = toScreen(v, dx, dy);
			const [x1, y1] = toScreen(v, dx - Math.sin(h) * len, dy - Math.cos(h) * len); // rückwärts vom Ziel
			ctx.strokeStyle = col;
			ctx.beginPath();
			ctx.moveTo(x0, y0);
			ctx.lineTo(x1, y1);
			ctx.stroke();
		}
		// Wendepunkt: auf dem aktuellen Bug bis zur Layline des anderen Bugs
		if (lay.toLayline > 0) {
			const [ox, oy] = toScreen(v, 0, 0);
			const [tx, ty] = toScreen(v, Math.sin(lay.hdg) * lay.toLayline, Math.cos(lay.hdg) * lay.toLayline);
			ctx.globalAlpha = 1;
			ctx.strokeStyle = C.ebl;
			ctx.setLineDash([3, 5]);
			ctx.beginPath();
			ctx.moveTo(ox, oy);
			ctx.lineTo(tx, ty);
			ctx.stroke();
			ctx.setLineDash([]);
			ctx.fillStyle = C.ebl;
			ctx.beginPath();
			ctx.arc(tx, ty, 5, 0, Math.PI * 2);
			ctx.fill();
			ctx.restore();
			label(ctx, C, font(11, 700), turn, tx + 8, ty - 6, C.ebl);
		} else ctx.restore();
	}

	// ── Küstenwache: Korridor (Fächer ± Sicherheitsabstand bis Warnzeit), Treffer, Landfall, MOB-Abdrift ──
	const cw = I.coast;
	if (own.pos && cw) {
		const P = (x: number, y: number) => toScreen(v, x, y);
		const at = (p: LatLon) => P(...toLocal(own.pos!, p));
		const c = cw.corridor;
		if (c && c.dirs.length) {
			const col = c.level === 'alarm' ? C.danger : c.level === 'warn' ? C.caution : C.safe;
			const d0 = c.dirs[0], d1 = c.dirs[c.dirs.length - 1];
			const side = (d: number, k: number): [number, number] => [Math.cos(d) * k, -Math.sin(d) * k]; // senkrecht zur Richtung d (k > 0 = rechts)
			const pts: [number, number][] = [side(d0, -c.safeM), [Math.sin(d0) * c.rangeM + side(d0, -c.safeM)[0], Math.cos(d0) * c.rangeM + side(d0, -c.safeM)[1]]];
			for (const d of c.dirs) pts.push([Math.sin(d) * c.rangeM, Math.cos(d) * c.rangeM]);
			pts.push([Math.sin(d1) * c.rangeM + side(d1, c.safeM)[0], Math.cos(d1) * c.rangeM + side(d1, c.safeM)[1]], side(d1, c.safeM));
			ctx.beginPath();
			pts.map(([x, y]) => P(x, y)).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
			ctx.closePath();
			ctx.globalAlpha = c.snoozed ? 0.05 : 0.13;
			ctx.fillStyle = col;
			ctx.fill();
			ctx.globalAlpha = 1;
			ctx.strokeStyle = col;
			ctx.lineWidth = 1.5;
			ctx.setLineDash([6, 5]);
			ctx.stroke();
			ctx.setLineDash([]);
			if (c.level !== 'ok' && c.lat != null && c.lon != null && c.min != null) {
				const [x, y] = at({ lat: c.lat, lon: c.lon! });
				ctx.strokeStyle = col;
				ctx.lineWidth = 3;
				ctx.beginPath();
				ctx.moveTo(x - 8, y - 8);
				ctx.lineTo(x + 8, y + 8);
				ctx.moveTo(x + 8, y - 8);
				ctx.lineTo(x - 8, y + 8);
				ctx.stroke();
				label(ctx, C, font(12, 800), `${c.kind === 'shallow' ? '≈' : '▲'} ${Math.max(0, Math.round(c.min))} min`, x + 10, y - 8, col);
			}
		}
		const lf = cw.landfall;
		if (lf?.lat != null && lf.lon != null && lf.m != null && !(c && c.level !== 'ok')) {
			const [x, y] = at({ lat: lf.lat, lon: lf.lon });
			if (x > -20 && x < W + 20 && y > -20 && y < H + 20) {
				ctx.fillStyle = C.ebl;
				ctx.beginPath();
				ctx.moveTo(x, y - 6);
				ctx.lineTo(x + 6, y);
				ctx.lineTo(x, y + 6);
				ctx.lineTo(x - 6, y);
				ctx.closePath();
				ctx.fill();
				label(ctx, C, font(11, 700), `Landfall ${fmtDist(lf.m)}`, x + 9, y - 6, C.ebl);
			}
		}
		for (const m of cw.mob ?? []) {
			const mk = I.markers.find((k) => k.kind === 'mob' && String(k.id) === String(m.id));
			if (!mk) continue;
			const [ax, ay] = at(mk.pos), [bx, by] = at(m);
			ctx.strokeStyle = C.danger;
			ctx.lineWidth = 2;
			ctx.setLineDash([4, 4]);
			ctx.beginPath();
			ctx.moveTo(ax, ay);
			ctx.lineTo(bx, by);
			ctx.stroke();
			ctx.setLineDash([]);
			ctx.beginPath();
			ctx.arc(bx, by, 7, 0, Math.PI * 2);
			ctx.stroke();
		}
	}

	// ── Messstrecke ──
	if (own.pos && I.measure?.length) {
		const m = I.measure;
		const ps = m.map((p) => toScreen(v, ...toLocal(own.pos!, p)));
		ctx.strokeStyle = C.ebl;
		ctx.fillStyle = C.ebl;
		ctx.lineWidth = 2;
		ctx.setLineDash([10, 5]);
		ctx.beginPath();
		ps.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
		ctx.stroke();
		ctx.setLineDash([]);
		for (const [x, y] of ps) {
			ctx.beginPath();
			ctx.arc(x, y, 4, 0, Math.PI * 2);
			ctx.fill();
		}
		// je Teilstrecke Kurs + Distanz, am letzten Punkt die Summe
		for (let i = 1; i < m.length; i++) {
			const [dx, dy] = toLocal(m[i - 1], m[i]);
			label(ctx, C, font(12, 700), `${fmtDeg(bearingOf(dx, dy))}T · ${fmtDist(Math.hypot(dx, dy))}`, (ps[i - 1][0] + ps[i][0]) / 2 + 8, (ps[i - 1][1] + ps[i][1]) / 2 - 8, C.ebl);
		}
		if (m.length > 2) {
			const [x, y] = ps[ps.length - 1];
			label(ctx, C, font(13, 800), `Σ ${fmtDist(routeLength(m))}`, x + 10, y + 16, C.ebl);
		}
	}

	// ── Ausrichten: erster Punkt ──
	if (own.pos && I.alignFirst) {
		const [ax, ay] = toScreen(v, ...toLocal(own.pos, I.alignFirst));
		ctx.strokeStyle = C.ebl;
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.arc(ax, ay, 12, 0, Math.PI * 2);
		ctx.moveTo(ax - 18, ay);
		ctx.lineTo(ax + 18, ay);
		ctx.moveTo(ax, ay - 18);
		ctx.lineTo(ax, ay + 18);
		ctx.stroke();
	}

	// ── Maßstabsleiste ──
	{
		const target = 110 / v.ppm; // m für ca. 110 px
		const nice = (m: number) => {
			if (m >= 0.2 * NM) {
				const nm = m / NM;
				const p = 10 ** Math.floor(Math.log10(nm));
				const f = nm / p;
				return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p * NM;
			}
			const p = 10 ** Math.floor(Math.log10(m));
			const f = m / p;
			return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p;
		};
		const len = nice(target);
		const px = len * v.ppm;
		const x0 = W / 2 - px / 2;
		const y0 = H - 22;
		ctx.strokeStyle = C.ringText;
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.moveTo(x0, y0 - 5);
		ctx.lineTo(x0, y0);
		ctx.lineTo(x0 + px, y0);
		ctx.lineTo(x0 + px, y0 - 5);
		ctx.stroke();
		ctx.font = font(11, 600);
		ctx.fillStyle = C.ringText;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'bottom';
		ctx.fillText(fmtDist(len), W / 2, y0 - 3);
	}

	// ── Hinweisstellen der berechneten Route: Warndreieck auf der Linie mit Beschriftung ──
	if (I.hazards?.length && own.pos) {
		ctx.font = font(11, 700);
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		ctx.lineJoin = 'round';
		for (const h of I.hazards) {
			const [sx, sy] = toScreen(v, ...toLocal(own.pos, h.p));
			ctx.beginPath();
			ctx.moveTo(sx, sy - 11);
			ctx.lineTo(sx + 10, sy + 7);
			ctx.lineTo(sx - 10, sy + 7);
			ctx.closePath();
			ctx.fillStyle = C.caution;
			ctx.strokeStyle = '#000c';
			ctx.lineWidth = 2;
			ctx.fill();
			ctx.stroke();
			ctx.fillStyle = '#000';
			ctx.fillRect(sx - 1, sy - 5, 2, 6);
			ctx.fillRect(sx - 1, sy + 3, 2, 2);
			const tw = ctx.measureText(h.label).width;
			ctx.fillStyle = C.textBg;
			ctx.fillRect(sx + 13, sy - 8, tw + 8, 16);
			ctx.fillStyle = C.caution;
			ctx.fillText(h.label, sx + 17, sy);
		}
	}

	// ── Cursor ──
	if (I.cursor && own.pos) {
		const [sx, sy] = toScreen(v, ...toLocal(own.pos, I.cursor));
		// Kartenmarkierung „X“ am angetippten Punkt, dunkel umrandet, damit sie auf jeder Karte sichtbar ist
		ctx.beginPath();
		ctx.moveTo(sx - 9, sy - 9);
		ctx.lineTo(sx + 9, sy + 9);
		ctx.moveTo(sx + 9, sy - 9);
		ctx.lineTo(sx - 9, sy + 9);
		ctx.lineCap = 'round';
		ctx.strokeStyle = '#000b';
		ctx.lineWidth = 5;
		ctx.stroke();
		ctx.strokeStyle = C.text;
		ctx.lineWidth = 2.4;
		ctx.stroke();
	}

	ctx.restore();
}

function ringLabel(m: number) {
	const nm = m / NM;
	if (nm < 0.25) return `${Math.round(m)} m`;
	return numStr(+nm.toFixed(nm < 1 ? 3 : 2));
}

function rank(t: Target) {
	return t.danger === 'dangerous' ? 0 : t.danger === 'caution' ? 1 : t.lost ? 3 : 2;
}

/** Windpfeil am Wegpunkt: zeigt, wohin der Wind weht; Farbe nach Stärke */
function windArrow(ctx: CanvasRenderingContext2D, x: number, y: number, from: number, kn: number) {
	const a = from + Math.PI / 2; // „aus“-Richtung → Pfeil in Windrichtung, Bildschirmwinkel
	const dx = Math.cos(a), dy = Math.sin(a), L = 13;
	ctx.save();
	ctx.strokeStyle = ctx.fillStyle = kn >= 25 ? '#ff3b30' : kn >= 18 ? '#ff9500' : kn >= 8 ? '#34c759' : '#8e8e93';
	ctx.lineWidth = 2;
	ctx.beginPath();
	ctx.moveTo(x - dx * L, y - dy * L);
	ctx.lineTo(x + dx * L, y + dy * L);
	ctx.stroke();
	ctx.beginPath();
	ctx.moveTo(x + dx * (L + 4), y + dy * (L + 4));
	ctx.lineTo(x + dx * (L - 4) - dy * 4, y + dy * (L - 4) + dx * 4);
	ctx.lineTo(x + dx * (L - 4) + dy * 4, y + dy * (L - 4) - dx * 4);
	ctx.closePath();
	ctx.fill();
	ctx.restore();
}

function label(ctx: CanvasRenderingContext2D, C: Colors, f: string, txt: string, x: number, y: number, color?: string) {
	ctx.font = f;
	const w = ctx.measureText(txt).width;
	ctx.fillStyle = C.textBg;
	ctx.fillRect(x - 3, y - 12, w + 6, 15);
	ctx.fillStyle = color ?? C.text;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
	ctx.fillText(txt, x, y);
}

function drawSymbol(ctx: CanvasRenderingContext2D, v: View, t: Target, sx: number, sy: number, col: string, flash: boolean, C: Colors) {
	ctx.save();
	ctx.translate(sx, sy);
	ctx.strokeStyle = col;
	ctx.fillStyle = flash ? col : 'rgba(0,0,0,.35)';
	ctx.lineWidth = t.danger === 'dangerous' ? 2.4 : 1.6;
	if (t.kind === 'arpa') {
		ctx.beginPath();
		if (t.arpa?.status === 'acquiring') ctx.setLineDash([3, 3]);
		ctx.arc(0, 0, 8, 0, Math.PI * 2);
		ctx.fill();
		ctx.stroke();
		ctx.setLineDash([]);
		if (t.lost) cross(ctx, 8);
		ctx.restore();
		return;
	}
	switch (t.aisClass) {
		case 'SART': {
			ctx.beginPath();
			ctx.arc(0, 0, 10, 0, Math.PI * 2);
			ctx.stroke();
			cross(ctx, 7);
			break;
		}
		case 'ATON': {
			ctx.beginPath();
			ctx.moveTo(0, -9);
			ctx.lineTo(9, 0);
			ctx.lineTo(0, 9);
			ctx.lineTo(-9, 0);
			ctx.closePath();
			ctx.stroke();
			ctx.beginPath();
			ctx.arc(0, 0, 2, 0, Math.PI * 2);
			ctx.fillStyle = col;
			ctx.fill();
			break;
		}
		case 'BASE': {
			ctx.strokeRect(-7, -7, 14, 14);
			cross(ctx, 7);
			break;
		}
		default: {
			// Dreieck nach Heading (sonst COG); Klasse B schmaler
			const dir = t.hdg ?? t.cog ?? 0;
			ctx.rotate(dir - v.up);
			const b = t.aisClass === 'B' ? 5 : 7;
			const L = t.aisClass === 'B' ? 11 : 13;
			ctx.beginPath();
			ctx.moveTo(0, -L);
			ctx.lineTo(b, L * 0.6);
			ctx.lineTo(-b, L * 0.6);
			ctx.closePath();
			ctx.fill();
			ctx.stroke();
			// Heading-Linie, Drehrate als Haken
			if (t.hdg != null && !t.moored) {
				ctx.beginPath();
				ctx.moveTo(0, -L);
				ctx.lineTo(0, -L - 8);
				const rot = t.vessel?.rot ?? 0;
				if (Math.abs(rot) > 0.5 * D2R / 60 * 60) ctx.lineTo(rot > 0 ? 5 : -5, -L - 8);
				ctx.stroke();
			}
			if (t.lost) {
				ctx.rotate(-(dir - v.up));
				cross(ctx, 11);
			}
			if (t.radarMatch != null) {
				ctx.rotate(t.lost ? 0 : -(dir - v.up));
				ctx.strokeStyle = C.arpa;
				ctx.lineWidth = 1;
				ctx.beginPath();
				ctx.arc(0, 0, 16, 0, Math.PI * 2);
				ctx.stroke();
			}
		}
	}
	ctx.restore();
}

function cross(ctx: CanvasRenderingContext2D, r: number) {
	ctx.beginPath();
	ctx.moveTo(-r, -r);
	ctx.lineTo(r, r);
	ctx.moveTo(r, -r);
	ctx.lineTo(-r, r);
	ctx.stroke();
}

export const RANGE_NM_DEFAULT = 3 * NM;
