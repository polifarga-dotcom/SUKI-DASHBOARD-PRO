import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { moonPhase, phaseName, nextPhase, skyEvents, solunar, nightLight, sunAlt } from './astro';

const at = (s: string) => Date.parse(s);
const min = (a: number, b: number) => Math.abs(a - b) / 60e3;

describe('astro', () => {
	it('Mondphasen bekannter Daten', () => {
		// Vollmond 2024-04-23 23:49 UTC, Neumond 2024-04-08 18:21 UTC (totale Sonnenfinsternis)
		expect(moonPhase(at('2024-04-23T23:49Z')).frac).toBeGreaterThan(0.99);
		expect(phaseName(moonPhase(at('2024-04-23T23:49Z')).phase)).toBe('Full moon');
		expect(moonPhase(at('2024-04-08T18:21Z')).frac).toBeLessThan(0.01);
		expect(phaseName(moonPhase(at('2024-04-15T19:13Z')).phase)).toBe('First quarter');
		expect(min(nextPhase(at('2024-04-10T00:00Z'), 0.5)!, at('2024-04-23T23:49Z'))).toBeLessThan(180);
	});
	it('Sonnenauf-/-untergang Hamburg 2024-06-21 (04:51 / 21:52 MESZ)', () => {
		const ev = skyEvents(at('2024-06-21T00:00+02:00'), at('2024-06-22T00:00+02:00'), 53.55, 10.0);
		const rise = ev.find((e) => e.kind === 'sunrise')!, set = ev.find((e) => e.kind === 'sunset')!;
		expect(min(rise.t, at('2024-06-21T04:51+02:00'))).toBeLessThan(5);
		expect(min(set.t, at('2024-06-21T21:52+02:00'))).toBeLessThan(5);
	});
	it('Mond: Kulmination oben und unten im Wechsel, Solunar-Fenster', () => {
		const ev = skyEvents(at('2024-04-20T00:00Z'), at('2024-04-22T00:00Z'), 37.9, 23.7);
		const k = ev.filter((e) => e.kind === 'transit' || e.kind === 'underfoot').map((e) => e.kind);
		expect(k.length).toBeGreaterThanOrEqual(3);
		for (let i = 1; i < k.length; i++) expect(k[i]).not.toBe(k[i - 1]);
		const s = solunar(ev);
		expect(s.filter((p) => p.major).every((p) => p.to - p.from === 2 * 3600e3)).toBe(true);
		expect(s.filter((p) => !p.major).every((p) => p.to - p.from === 3600e3)).toBe(true);
	});
	it('Nachtlicht: Vollmond hell, Neumond dunkel', () => {
		expect(nightLight(at('2024-04-23T12:00Z'), 37.9, 23.7)!.level).toBe('bright');
		expect(nightLight(at('2024-04-08T12:00Z'), 37.9, 23.7)!.level).toBe('dark');
		expect(nightLight(at('2024-06-21T12:00Z'), 78.2, 15.6)).toBe(null); // Spitzbergen, Mitternachtssonne
		expect(sunAlt(at('2024-06-21T12:00Z'), 0, 0)).toBeGreaterThan(60);
	});
});

// B&G-Zeus-Wetterseite (public/mfd/astro-calc.js, ES5) muss genauso rechnen wie die App
describe('astro-calc.js (Zeus)', () => {
	const mod = { exports: {} as any };
	new Function('module', readFileSync(new URL('../../public/mfd/astro-calc.js', import.meta.url), 'utf8'))(mod);
	const Z = mod.exports;
	it('gleiche Phasen, Ereignisse, Solunar und Nachtsicht', () => {
		for (const [t, lat, lon] of [[at('2026-12-11T11:00Z'), 36.8, 14.5], [at('2024-04-23T20:00Z'), 54.3, 10.1], [at('2025-06-21T12:00Z'), -33.9, 151.2]]) {
			expect(Z.moonPhase(t)).toEqual(moonPhase(t));
			expect(Z.nextPhase(t, 0.5)).toBe(nextPhase(t, 0.5));
			const ev = skyEvents(t, t + 864e5, lat, lon);
			expect(Z.skyEvents(t, t + 864e5, lat, lon)).toEqual(ev);
			expect(Z.solunar(ev)).toEqual(solunar(ev));
			expect(Z.nightLight(t, lat, lon)).toEqual(nightLight(t, lat, lon));
		}
	});
});
