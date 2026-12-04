import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parsePolar, polarSpeed, bestAngles, toGrid, fromGrid, toPredictWind, toTable, scalePolar } from './polar';

const p = parsePolar(readFileSync(new URL('./fixtures/polar-neel47.txt', import.meta.url), 'utf8'))!;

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
	it('Tabellenformat lesen und schreiben, PredictWind zurück', () => {
		const csv = parsePolar('TWA/TWS;6;10\n52;5,1;7\n90;6;8,5\n')!; // Excel deutsch: Semikolon + Dezimalkomma
		expect(csv.rows[0]).toEqual({ tws: 6, twa: [52, 90], bsp: [5.1, 6] });
		const m = parsePolar('twa/tws\t6\t10\n90\t6\t8.5\n52\t5.1\t7\n')!;
		expect(m.rows).toEqual([{ tws: 6, twa: [52, 90], bsp: [5.1, 6] }, { tws: 10, twa: [52, 90], bsp: [7, 8.5] }]);
		expect(parsePolar(toPredictWind(m))).toEqual(m);
		expect(parsePolar(toTable(m))).toEqual(m);
		expect(parsePolar(toTable(p))!.rows.map((r) => r.tws)).toEqual([6, 10, 15, 20, 27]);
	});
	it('Tabelle bearbeiten und skalieren', () => {
		const g = toGrid(p);
		expect(g.v[g.twa.indexOf(92)][g.tws.indexOf(10)]).toBe(10.3);
		expect(fromGrid(g)).toEqual(p);
		expect(polarSpeed(scalePolar(p, 0.9), 92, 10)).toBeCloseTo(9.27, 2);
	});
});
