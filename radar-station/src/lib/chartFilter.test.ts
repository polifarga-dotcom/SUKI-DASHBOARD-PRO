import { describe, it, expect } from 'vitest';
import { chartFilter } from './chartFilter';

describe('chartFilter', () => {
	it('Tag ohne Filter, Dämmerung nur Helligkeit', () => {
		expect(chartFilter('day', 'invert', 30, 55, false)).toBe('');
		expect(chartFilter('dusk', 'invert', 30, 55, false)).toBe('brightness(0.55) contrast(1.1)');
	});
	it('Nacht: invertiert, außer bei Satellitenbildern', () => {
		expect(chartFilter('night', 'invert', 30, 55, false)).toMatch(/^invert\(1\) brightness\(0\.3\)/);
		expect(chartFilter('night', 'invert', 30, 55, true)).not.toContain('invert');
		expect(chartFilter('night', 'dim', 20, 55, false)).toBe('brightness(0.2) sepia(1) hue-rotate(-40deg) saturate(3)');
	});
});
