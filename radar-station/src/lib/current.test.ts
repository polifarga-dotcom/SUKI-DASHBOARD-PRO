import { describe, it, expect } from 'vitest';
import { calcCurrent } from './current';

const D = Math.PI / 180;
describe('calcCurrent', () => {
	it('no current when ground and water motion match', () => {
		expect(calcCurrent(3, 40 * D, 3, 40 * D).drift).toBeCloseTo(0, 6);
	});
	it('stopped in the water but moving east over ground → current sets east', () => {
		const c = calcCurrent(1, 90 * D, 0, 0);
		expect(c.drift).toBeCloseTo(1, 6);
		expect(c.set / D).toBeCloseTo(90, 4);
	});
	it('heading north 5 kn through water, 4 kn over ground → 1 kn current setting south', () => {
		const c = calcCurrent(4, 0, 5, 0);
		expect(c.drift).toBeCloseTo(1, 6);
		expect(c.set / D).toBeCloseTo(180, 4);
	});
});
