import { describe, it, expect } from 'vitest';
import { cleanPrefs, DEV_ID } from './devprefs.mjs';

describe('devprefs', () => {
	it('lässt nur gültige Box-IDs und Positionen 0…1 durch', () => {
		expect(cleanPrefs({ mapBoxes: ['sog', 'sog', 'BAD!', 7, 'aws'], pos: { sog: [0.2, 1.4], aws: ['x', 1], '../x': [0, 0], cog: [0.5] } })).toEqual({
			mapBoxes: ['sog', 'aws'],
			pos: { sog: [0.2, 1] }
		});
		expect(cleanPrefs(null)).toEqual({ mapBoxes: [], pos: {} });
	});
	it('Geräte-ID ohne Pfadzeichen', () => {
		expect(DEV_ID.test('dev-k3j9x2')).toBe(true);
		expect(DEV_ID.test('../etc')).toBe(false);
	});
});
