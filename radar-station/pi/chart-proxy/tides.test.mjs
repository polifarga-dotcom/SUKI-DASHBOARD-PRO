import { describe, it, expect } from 'vitest';
import { extremes, tideConvert, tideUrl } from './tides.mjs';

describe('tides', () => {
	it('finds high and low water between the hourly values', () => {
		// halbtägige Gezeit (12,42 h), Hochwasser bei 3,1 h
		const H = 3600e3, P = 12.42;
		const pts = Array.from({ length: 30 }, (_, i) => ({ t: i * H, h: Math.cos((2 * Math.PI * (i - 3.1)) / P) }));
		const e = extremes(pts);
		expect(e[0].hi).toBe(true);
		expect(Math.abs(e[0].t / H - 3.1)).toBeLessThan(0.05);
		expect(e[0].h).toBeCloseTo(1, 1);
		expect(e[1].hi).toBe(false);
		expect(Math.abs(e[1].t / H - (3.1 + P / 2))).toBeLessThan(0.05);
	});
	it('converts the Open-Meteo answer and skips missing values', () => {
		const r = tideConvert({ latitude: 36.79, longitude: 14.54, hourly: { time: [0, 3600, 7200, 10800], sea_level_height_msl: [0.1, 0.3, null, 0.2] } });
		expect(r.pts).toHaveLength(3);
		expect(r.range).toBe(0.2);
		expect(tideConvert({ hourly: {} })).toBeNull();
		expect(tideUrl(36.781, 14.546)).toContain('latitude=36.78&longitude=14.55');
	});
});
