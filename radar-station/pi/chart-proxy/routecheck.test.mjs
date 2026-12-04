import { describe, it, expect } from 'vitest';
import { checkRoute } from './routecheck.mjs';
import { buildIndex } from './land.mjs';

const line = (lat, lon0, lon1) => ({ geometry: { type: 'Polygon', coordinates: [[[lon0, lat], [lon1, lat]]] } });
const idx = buildIndex([line(36.05, 13.9, 14.3)]); // Küste quer über 36,05° N
const cells = (la, lo) => ({ q: 1e4, s: idx[`${la},${lo}`] });

describe('checkRoute', () => {
	it('Land, Flachwasser und fehlende Detailkarte je Strecke', () => {
		const pts = [{ lat: 36, lon: 14.1 }, { lat: 36.1, lon: 14.1 }, { lat: 36.1, lon: 14.5 }];
		// Tiefe: östlich von 14,3° nur 2 m, sonst 50 m (GEBCO: negativ = Wasser)
		const depth = (lat, lon) => (lon > 14.3 ? -2 : -50);
		const r = checkRoute(pts, { cells, depth, minDepth: 3, hasDetail: (lat) => lat < 36.06 });
		expect(r[0].land.m).toBeGreaterThan(5400); // Küste bei ~5566 m
		expect(r[0].land.m).toBeLessThan(5700);
		expect(r[0].shallow).toBe(null);
		expect(r[0].noChart.frac).toBeGreaterThan(0.3);
		expect(r[1].land).toBe(null); // ostwärts auf 36,1° kreuzt die Küste nicht
		expect(r[1].shallow.z).toBe(-2);
		expect(r[1].noChart.frac).toBe(1);
	});
	it('ohne Daten nichts melden, sehr kurze Strecken nur Kartencheck', () => {
		const r = checkRoute([{ lat: 36, lon: 14 }, { lat: 36.001, lon: 14 }], { minDepth: 3 });
		expect(r).toEqual([{ i: 1, len: 111, land: null, shallow: null, noChart: null }]);
	});
});
