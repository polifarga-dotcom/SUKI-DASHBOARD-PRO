import { describe, it, expect } from 'vitest';
import { wpName } from './wpName';

describe('wpName', () => {
	it('kurzer Name bleibt, sonst Nummer', () => {
		const pts = [{ name: 'Marina' }, {}, { name: 'x'.repeat(30) }];
		expect(pts.map((_, i) => wpName(pts, i))).toEqual(['Marina', 'WP02', 'WP03']);
	});
});
