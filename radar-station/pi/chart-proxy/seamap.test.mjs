import { describe, it, expect } from 'vitest';
import { seaMapSvg } from './seamap.mjs';

describe('seaMapSvg', () => {
	const cells = (la, lo) => (la === 37 && lo === 15 ? { q: 1e4, s: [150000, 370000, 155000, 375000, 150000, 370000, 155000, 375000, 150000, 370000, 150001, 370001] } : null);
	it('Gebiet, Küste (ohne Doppelte/Nullsegmente) und Boot', () => {
		const svg = seaMapSvg(cells, [36.5, 39.5, 15.3, 18], { lat: 36.78, lon: 14.55 }, 'BOOT');
		expect(svg).toMatch(/^<svg[^>]+viewBox="0 0 260 \d+"/);
		expect(svg.match(/M[\d.]+ [\d.]+L/g)).toHaveLength(1);
		expect(svg).toContain('stroke-dasharray');
		expect(svg).toContain('<circle');
		expect(svg).toContain('>BOOT</text>');
	});
	it('ohne Boot und ohne Küstendaten', () => {
		const svg = seaMapSvg(null, [36.5, 39.5, 15.3, 18], null, '<x>');
		expect(svg).not.toContain('<circle');
		expect(svg).not.toContain('<path');
		expect(svg).toContain('&#60;x&#62;');
	});
});
