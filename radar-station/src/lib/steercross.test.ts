import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parsePolar, bestAngles, polarSpeed } from './polar';
import { steerTarget } from './steercross';
import { D2R, KN } from './geo';

const polar = parsePolar(readFileSync(new URL('./fixtures/polar-neel47.txt', import.meta.url), 'utf8'))!;
const b = bestAngles(polar, 15);
const base = { hdg: 0, tws: 15 * KN, speed: null, polar, brg: null, fallback: { up: 45, down: 150 } };

describe('steerTarget', () => {
	it('am Wind Steuerbordbug: Punkt rechts, wenn zu tief', () => {
		const r = steerTarget({ ...base, twa: 60 * D2R, speed: b.up.bsp * KN * 0.5 });
		expect(r.mode).toBe('up');
		expect(r.targetTwa).toBe(b.up.twa);
		expect(r.off! / D2R).toBeCloseTo(60 - b.up.twa, 6);
		expect(r.ratio).toBeCloseTo(0.5, 6);
	});
	it('am Wind Backbordbug: Punkt links, wenn zu tief', () => {
		expect(steerTarget({ ...base, twa: -60 * D2R }).off! / D2R).toBeCloseTo(-(60 - b.up.twa), 6);
	});
	it('vor dem Wind: bester Vorwindwinkel, Fahrt über Soll auf 1 begrenzt', () => {
		const r = steerTarget({ ...base, twa: 170 * D2R, speed: 30 * KN });
		expect(r.mode).toBe('down');
		expect(r.off! / D2R).toBeCloseTo(170 - b.down.twa, 6);
		expect(r.ratio).toBe(1);
	});
	it('Wegpunkt: Peilung als Ziel, Sollfahrt am TWA dorthin', () => {
		const r = steerTarget({ ...base, hdg: 10 * D2R, twa: 80 * D2R, brg: 30 * D2R, speed: 5 * KN });
		expect(r.mode).toBe('wpt');
		expect(r.off! / D2R).toBeCloseTo(20, 6);
		expect(r.targetBsp).toBeCloseTo(polarSpeed(polar, 60, 15), 6);
	});
	it('ohne Polare: eingestellte Winkel, keine Fahrtlinie', () => {
		const r = steerTarget({ ...base, polar: null, twa: 50 * D2R, speed: 5 * KN });
		expect(r.off! / D2R).toBeCloseTo(5, 6);
		expect(r.ratio).toBeNull();
	});
});

// B&G-Zeus-Seite (public/mfd/steer-calc.js, ES5) muss genauso rechnen wie die App
describe('steer-calc.js (Zeus)', () => {
	const mod = { exports: {} as any };
	new Function('module', readFileSync(new URL('../../public/mfd/steer-calc.js', import.meta.url), 'utf8'))(mod);
	const Z = mod.exports;
	const zp = Z.parsePolar(readFileSync(new URL('./fixtures/polar-neel47.txt', import.meta.url), 'utf8'));
	it('liest die Polare gleich', () => expect(zp).toEqual(polar));
	it('gleiche Ziele und Fahrtverhältnisse', () => {
		for (const s of [
			{ ...base, twa: 60 * D2R, speed: 4 * KN },
			{ ...base, twa: -170 * D2R, speed: 30 * KN },
			{ ...base, twa: 100 * D2R, speed: 6 * KN },
			{ ...base, hdg: 10 * D2R, twa: 80 * D2R, brg: 30 * D2R, speed: 5 * KN },
			{ ...base, polar: null, twa: 50 * D2R, speed: 5 * KN },
		])
		{
			const z = Z.steerTarget({ ...s, polar: s.polar ? zp : null }), a = steerTarget(s);
			expect({ ...z, off: z.off?.toFixed(9) }).toEqual({ ...a, off: a.off?.toFixed(9) });
		}
	});
});
