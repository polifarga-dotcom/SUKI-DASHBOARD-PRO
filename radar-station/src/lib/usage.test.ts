import { describe, it, expect } from 'vitest';
import { periodDays, rangeDays, sumTank, sumBat, sumSolar, addDays, type Usage } from './usage';

describe('usage', () => {
	it('Zeiträume', () => {
		expect(periodDays('Yesterday', '2026-12-01')).toEqual(['2026-11-30']);
		expect(periodDays('Last 7 days', '2026-12-08')).toHaveLength(7);
		expect(periodDays('This month', '2026-12-03')).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
		const lm = periodDays('Last month', '2026-03-15');
		expect([lm[0], lm.length]).toEqual(['2026-02-01', 28]);
		expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
		expect(periodDays('This year', '2026-01-03')).toEqual(['2026-01-01', '2026-01-02', '2026-01-03']);
		expect(periodDays('Last year', '2026-06-01')).toHaveLength(365);
		expect(rangeDays('2026-02-27', '2026-03-01')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01']);
		expect(rangeDays('2026-03-02', '2026-03-01')).toEqual([]);
	});
	it('Summen', () => {
		const u: Usage = { tz: 'UTC', years: {}, trip: {}, ev: [], days: { '2026-12-07': { t: { WATER: { u: 40, a: 0 } }, b: { cin: 500, cout: 900, ain: 40, aout: 70, pv: 600, smin: 61, smax: 95 } }, '2026-12-08': { t: { WATER: { u: 20, a: 150 } } } } };
		expect(sumTank(u, 'WATER', periodDays('Last 7 days', '2026-12-08'))).toEqual({ used: 60, added: 150, n: 2 });
		expect(sumBat(u, ['2026-12-07', '2026-12-08'])).toMatchObject({ cout: 900, smin: 61, n: 1 });
		u.days['2026-12-08'].bx = { 'Batt. Engine': { cin: 30, cout: 10, ain: 2, aout: 1, pv: 0, smin: 97, smax: 100 } };
		expect(sumBat(u, ['2026-12-07', '2026-12-08'], 'Batt. Engine')).toMatchObject({ cin: 30, cout: 10, smin: 97, n: 1 });
		u.days['2026-12-07'].s = { y: 2, peak: 800, m: { '#1': 1.2, '#2': 0.8 } };
		u.days['2026-12-08'].s = { y: 1, peak: 500, m: { '#1': 0.6, '#2': 0.4 } };
		const so = sumSolar(u, ['2026-12-07', '2026-12-08']);
		expect([so.kwh, so.peak, so.n]).toEqual([3, 800, 2]);
		expect(so.m['#1']).toBeCloseTo(1.8);
		expect(so.m['#2']).toBeCloseTo(1.2);
	});
});
