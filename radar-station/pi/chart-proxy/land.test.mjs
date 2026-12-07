import { describe, it, expect } from 'vitest';
import { buildIndex, starlinkStep, starlinkAck, cleanStarlink } from './land.mjs';
import { nearestCoast } from './coastwatch.mjs';

// Quadratische Insel 14.0–14.2° E, 36.0–36.2° N
const island = { geometry: { type: 'Polygon', coordinates: [[[14, 36], [14.2, 36], [14.2, 36.2], [14, 36.2], [14, 36]]] } };
const idx = buildIndex([island]);
const cells = (la, lo) => ({ q: 1e4, s: idx[`${la},${lo}`] });
const distToLand = (_, lat, lon) => nearestCoast(cells, { lat, lon });

describe('land distance', () => {
	it('measures distance to the nearest coast segment', () => {
		expect(distToLand(idx, 36.1, 14.1)).toBeCloseTo(0.1 * 111320 * Math.cos((36.1 * Math.PI) / 180) * 1, -3); // Inselmitte: bis zur Ost/West-Küste
		expect(distToLand(idx, 35.9, 14.1)).toBeCloseTo(11132, -1); // 0,1° südlich
		expect(distToLand(idx, 35.5, 14.1)).toBe(Infinity); // > 40 km
	});
	it('warns once when returning from offshore, then stays quiet until acknowledged', () => {
		const st = {}, nm = (n) => n * 1852;
		expect(starlinkStep(st, nm(8), 1)).toBeNull(); // Küstennähe: nichts
		expect(starlinkStep(st, nm(13), 2)).toBe('offshore');
		expect(starlinkStep(st, Infinity, 3)).toBeNull();
		expect(starlinkStep(st, nm(7), 4)).toBeNull(); // 7 sm: noch keine Erinnerung
		expect(starlinkStep(st, nm(5.5), 5)).toBe('back');
		expect(starlinkStep(st, nm(1), 6)).toBeNull(); // nur einmal
		expect(st.warn).toBe(5);
		starlinkAck(st);
		expect(starlinkStep(st, nm(1), 7)).toBeNull(); // nach Quittung Ruhe
		expect(starlinkStep(st, null, 8)).toBeNull(); // keine Position
	});
	it('uses the configured distances', () => {
		const st = {}, nm = (n) => n * 1852, c = cleanStarlink({ offNm: 20, backNm: 30 });
		expect(c).toEqual({ offNm: 20, backNm: 19 }); // zurück muss näher an Land liegen
		expect(starlinkStep(st, nm(15), 1, c)).toBeNull();
		expect(starlinkStep(st, nm(21), 2, c)).toBe('offshore');
		expect(starlinkStep(st, nm(18), 3, c)).toBe('back');
	});
});
