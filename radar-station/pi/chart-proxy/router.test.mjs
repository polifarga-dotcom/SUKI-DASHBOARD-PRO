import { describe, it, expect } from 'vitest';
import { astar, dilate, simplify, snap, unreachable, planRoute, alongM, pruneShort } from './router.mjs';

// 20×10-Raster mit Mauer bei x=10, Lücke unten (y=8)
const W = 20, H = 10;
const wall = () => {
	const b = new Uint8Array(W * H);
	for (let y = 0; y < 8; y++) b[y * W + 10] = 1;
	return b;
};

describe('router', () => {
	it('A* findet den Weg durch die Lücke', () => {
		const p = astar(wall(), W, H, [2, 2], [17, 2]);
		expect(p[0]).toEqual([2, 2]);
		expect(p.at(-1)).toEqual([17, 2]);
		expect(p.some(([x, y]) => x === 10 && y >= 8)).toBe(true);
	});
	it('kein Weg → null', () => {
		const b = wall();
		b[8 * W + 10] = b[9 * W + 10] = 1;
		expect(astar(b, W, H, [2, 2], [17, 2])).toBeNull();
	});
	it('Glättung lässt nur Wendepunkte übrig', () => {
		const b = wall();
		const s = simplify(b, W, astar(b, W, H, [2, 2], [17, 2]));
		expect(s.length).toBeLessThanOrEqual(4);
		expect(s[0]).toEqual([2, 2]);
		expect(s.at(-1)).toEqual([17, 2]);
	});
	it('Aufweiten schließt die Lücke', () => {
		const d = dilate(wall(), W, H, 1);
		expect(d[8 * W + 10]).toBe(1);
		expect(d[2 * W + 11]).toBe(1);
		expect(d[2 * W + 13]).toBe(0);
	});
	it('Einrasten auf die nächste freie Zelle', () => {
		expect(snap(wall(), W, H, 10, 3, 3)).toEqual([9, 3]);
		expect(snap(new Uint8Array(4).fill(1), 2, 2, 0, 0, 3)).toBeNull();
	});
	it('Glättung schneidet eine ausgefahrene Bucht ab', () => {
		// freies Feld, Pfad läuft am unteren Rand entlang und wieder hoch → direkt von Start zu Ziel
		const b = new Uint8Array(W * H);
		const p = [[1, 1], ...Array.from({ length: 8 }, (_, i) => [1, 2 + i]), ...Array.from({ length: 16 }, (_, i) => [2 + i, 9]), ...Array.from({ length: 8 }, (_, i) => [17, 8 - i])];
		expect(simplify(b, W, p)).toEqual([[1, 1], [17, 1]]);
	});
	it('kurze Zwischenschläge fallen weg, wenn die Abkürzung frei ist', () => {
		const b = new Uint8Array(W * H);
		expect(pruneShort(b, W, [[1, 1], [2, 2], [15, 2], [18, 8]], 3)).toEqual([[1, 1], [15, 2], [18, 8]]);
		const w2 = wall();
		expect(pruneShort(w2, W, [[9, 2], [9, 8], [11, 8], [11, 2]], 3)).toEqual([[9, 2], [9, 8], [11, 8], [11, 2]]);
	});
	it('Erreichbarkeit: hinter geschlossener Mauer nicht erreichbar', () => {
		const b = wall();
		b[8 * W + 10] = b[9 * W + 10] = 1;
		const u = unreachable(b, W, H, [2, 2]);
		expect(u[2 * W + 5]).toBe(0);
		expect(u[2 * W + 15]).toBe(1);
		expect(snap(u, W, H, 12, 2, 5)).toEqual([9, 2]);
	});
	it('Punkt entlang der Linie', () => {
		const r = alongM([{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }], 111320 * 1.5);
		expect(r.i).toBe(1);
		expect(r.p.lat).toBeCloseTo(0.5, 2);
	});
	it('lange Strecke (offenes Meer) zweistufig', async () => {
		const r = await planRoute({ lat: 37, lon: 14 }, { lat: 37, lon: 16 }, { minDepth: 3, clearM: 100, depth: () => -500 });
		expect(r.error).toBeUndefined();
		expect(r.pts[0]).toEqual({ lat: 37, lon: 14 });
		expect(r.pts.at(-1)).toEqual({ lat: 37, lon: 16 });
		expect(r.lenM).toBeLessThan(180000);
	});
	it('planRoute um eine Landzunge (nur GEBCO)', async () => {
		// Wasser 20 m, Landzunge bei lon 15.0 von lat 36.99 nach Norden
		const depth = (lat, lon) => (Math.abs(lon - 15) < 0.005 && lat > 36.99 ? 10 : -20);
		const r = await planRoute({ lat: 37, lon: 14.95 }, { lat: 37, lon: 15.05 }, { minDepth: 3, clearM: 100, depth });
		expect(r.error).toBeUndefined();
		expect(Math.min(...r.pts.map((p) => p.lat))).toBeLessThan(36.99);
		expect(r.pts[0]).toEqual({ lat: 37, lon: 14.95 });
		expect(r.pts.at(-1)).toEqual({ lat: 37, lon: 15.05 });
	});
});
