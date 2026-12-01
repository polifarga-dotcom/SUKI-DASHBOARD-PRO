import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parsePolar, polarSpeed, bestAngles } from './polar';

const p = parsePolar(readFileSync(new URL('../../public/polar.txt', import.meta.url), 'utf8'))!;

describe('polar (Neel 47, PredictWind)', () => {
	it('liest alle Windstärken', () => expect(p.rows.map((r) => r.tws)).toEqual([6, 10, 15, 20, 27]));
	it('interpoliert zwischen Winkeln und Windstärken', () => {
		expect(polarSpeed(p, 90, 10)).toBeCloseTo(10.25, 2); // zwischen 88° (10,2) und 92° (10,3)
		expect(polarSpeed(p, 92, 12.5)).toBeCloseTo((10.3 + 11.4) / 2, 2);
		expect(polarSpeed(p, 92, 40)).toBeCloseTo(13.5, 1); // über 27 kn: Rand
	});
	it('beste Winkel aus der korrigierten Polare', () => {
		const b15 = bestAngles(p, 15);
		expect(b15.up.twa).toBeGreaterThanOrEqual(46);
		expect(b15.up.twa).toBeLessThanOrEqual(50);
		expect(b15.down.twa).toBeGreaterThan(150);
		expect(bestAngles(p, 6).up.twa).toBeGreaterThanOrEqual(50);
	});
	it('lehnt Unsinn ab', () => expect(parsePolar('hallo\n')).toBeNull());
});
