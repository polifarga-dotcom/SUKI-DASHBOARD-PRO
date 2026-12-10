import { describe, it, expect } from 'vitest';
import { advanceNav } from './navadvance.mjs';

// Route nach Norden: 0 → 1 sm → 2 sm
const pts = [{ lat: 36, lon: 14 }, { lat: 36 + 1 / 60, lon: 14 }, { lat: 36 + 2 / 60, lon: 14 }];
const routes = [{ id: 'r', pts }];
const nav = { route: 'r', leg: 1, goto: null, arrive: 185 };

describe('advanceNav', () => {
	it('stays on the leg before the waypoint', () => {
		expect(advanceNav(nav, routes, { lat: 36 + 0.5 / 60, lon: 14 })).toBeNull();
	});
	it('switches when the perpendicular is crossed, even well off the waypoint', () => {
		expect(advanceNav(nav, routes, { lat: 36 + 1.01 / 60, lon: 14.01 })?.leg).toBe(2);
	});
	it('switches when within a third of the arrival circle', () => {
		expect(advanceNav(nav, routes, { lat: 36 + 1 / 60 - 0.0004, lon: 14 })?.leg).toBe(2); // ~45 m davor
		expect(advanceNav({ ...nav, arrive: 60 }, routes, { lat: 36 + 1 / 60 - 0.0004, lon: 14 })).toBeNull();
	});
	it('keeps the last waypoint, ignores goto, stops when the route is gone', () => {
		expect(advanceNav({ ...nav, leg: 2 }, routes, { lat: 36.1, lon: 14 })).toBeNull();
		expect(advanceNav({ route: null, leg: 1, goto: { lat: 1, lon: 1 } }, routes, { lat: 36, lon: 14 })).toBeNull();
		expect(advanceNav(nav, [{ id: 'other', pts }], { lat: 36, lon: 14 })).toMatchObject({ route: null, leg: 1 });
	});
});
