import { describe, it, expect } from 'vitest';
import { engineSegments } from '../../../src/lib/utils/geo';

describe('engineSegments', () => {
	it('splits the track where the engine state changes, without gaps', () => {
		const p = (lat: number, on: boolean) => ({ lat, lon: 0, on });
		const s = engineSegments([p(1, false), p(2, false), p(3, true), p(4, true), p(5, false)]);
		expect(s.map((x) => x.on)).toEqual([false, true, false]);
		expect(s.map((x) => x.latlngs.map((l) => l[0]))).toEqual([[1, 2], [2, 3, 4], [4, 5]]);
		expect(engineSegments([])).toEqual([]);
	});
});
