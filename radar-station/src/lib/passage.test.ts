import { describe, it, expect } from 'vitest';
import { simulate, legSpeed } from './passage';
import { parsePolar } from './polar';

// einfache Polare: bei 10 und 20 kn TWS, Winkel 40/90/150/180
const polar = parsePolar('10\t40\t4\t90\t7\t150\t6\t180\t5\n20\t40\t6\t90\t9\t150\t8\t180\t7')!;
const H = 3600e3;
// 10 sm genau nach Norden
const pts = [{ lat: 36, lon: 14 }, { lat: 36 + 10 / 60, lon: 14 }];

describe('passage', () => {
	it('Halbwind: Polarfahrt, ETA aus Strecke / Fahrt', () => {
		const p = simulate(pts, 0, polar, () => ({ tws: 10, twd: 90 }), 3);
		expect(p.arr / H).toBeCloseTo(10 / 7, 1);
		expect(p.motorFrac).toBe(0);
		expect(p.wps[1].twa).toBeCloseTo(90, 0);
		expect(p.maxTws).toBe(10);
	});
	it('Wind von vorn: Kreuzen mit bester VMG, Flaute/keine Daten: Motor', () => {
		const s = legSpeed(polar, { tws: 10, twd: 0 }, 0, 3);
		expect(s.up).toBe(true);
		expect(s.kn).toBeGreaterThan(2.5);
		expect(s.kn).toBeLessThan(4);
		const calm = simulate(pts, 0, polar, () => ({ tws: 1, twd: 90 }), 5);
		expect(calm.motorFrac).toBe(1);
		expect(calm.arr / H).toBeCloseTo(2, 1);
		const none = simulate(pts, 0, polar, () => null, 5);
		expect(none.noWindFrac).toBe(1);
		expect(simulate(pts, 0, null, () => null, 5).arr / H).toBeCloseTo(2, 1);
	});
});
