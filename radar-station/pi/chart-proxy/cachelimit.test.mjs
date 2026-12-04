import { describe, it, expect } from 'vitest';
import { pickEvictions } from './cachelimit.mjs';

describe('pickEvictions', () => {
	const f = (p, size, atime) => ({ path: p, size, atime });
	it('nichts löschen unter der Grenze', () => {
		expect(pickEvictions([f('a', 40, 1), f('b', 50, 2)], 100)).toEqual([]);
	});
	it('älteste Zugriffe zuerst, bis unter 90 %', () => {
		expect(pickEvictions([f('neu', 50, 9), f('alt', 50, 1), f('mittel', 50, 5)], 100)).toEqual(['alt', 'mittel']);
	});
});
