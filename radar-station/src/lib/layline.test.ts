import { describe, it, expect } from 'vitest';
import { layline } from './layline';
import { D2R, fromLocal } from './geo';

const pos = { lat: 36.78, lon: 14.55 };
const at = (x: number, y: number) => fromLocal(pos, x, y);

describe('layline', () => {
	it('beat: target dead upwind, on starboard tack → tack halfway (45° → square)', () => {
		// Wind aus Nord, Ziel 1000 m genau in Luv, Stb-Bug (Kurs 315°)
		const l = layline(pos, at(0, 1000), 0, -45 * D2R, 45 * D2R, 150 * D2R)!;
		expect(l.mode).toBe('beat');
		expect(l.tack).toBe('stbd');
		expect(l.toLayline).toBeCloseTo(707, 0);
		expect(l.after).toBeCloseTo(707, 0);
		expect(Math.round(l.otherHdg / D2R)).toBe(45);
		expect(Math.round(l.hdg / D2R)).toBe(-45); // Soll-Kurs aktueller Bug (für den Wendepunkt auf der Karte)
	});
	it('port tack: target slightly right of the wind → long port leg, short starboard leg', () => {
		// Wind aus Nord, Ziel 1000 m in 030°, Bb-Bug (Kurs 045°): Layline des Stb-Bugs kommt spät
		const l = layline(pos, at(500, 866), 0, 45 * D2R, 45 * D2R, 150 * D2R)!;
		expect(l.mode).toBe('beat');
		expect(l.tack).toBe('port');
		expect(l.toLayline).toBeCloseTo(966, -1);
		expect(l.after).toBeCloseTo(259, -1);
		expect(Math.round(l.otherHdg / D2R)).toBe(315);
	});
	it('direct when the target can be fetched, run when it is dead downwind', () => {
		expect(layline(pos, at(1000, 0), 0, 90 * D2R, 45 * D2R, 150 * D2R)!.mode).toBe('direct');
		const r = layline(pos, at(0, -2000), 0, 160 * D2R, 45 * D2R, 150 * D2R)!;
		expect(r.mode).toBe('run');
		expect(r.toLayline).toBeGreaterThan(0);
		expect(layline(pos, pos, 0, 0, 45 * D2R, 150 * D2R)).toBeNull();
	});
});
