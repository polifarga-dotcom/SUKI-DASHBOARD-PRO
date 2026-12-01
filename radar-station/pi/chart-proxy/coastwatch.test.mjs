import { describe, it, expect } from 'vitest';
import { capsuleHit, evaluate, nearestCoast, rayCoast, cleanCfg } from './coastwatch.mjs';
import { buildIndex } from './land.mjs';

const line = (lat, lon0, lon1) => ({ geometry: { type: 'Polygon', coordinates: [[[lon0, lat], [lon1, lat]]] } });
const cellsOf = (features) => {
	const idx = buildIndex(features);
	return (la, lo) => ({ q: 1e4, s: idx[`${la},${lo}`] });
};
// Küste genau 0,05° nördlich (≈ 5566 m) des Bootes
const coast = cellsOf([line(36.05, 13.9, 14.3)]);
const boat = { t: 1e12, lat: 36.0, lon: 14.1, cog: 0, twd: null, tws: null, eng: true, anchor: { act: false }, mob: [] };
const NM = 1852, KN = 1852 / 3600;

describe('capsuleHit', () => {
	it('hits a segment ahead and an endpoint beside the track', () => {
		expect(capsuleHit(0, 1, 100, -500, 1000, 500, 1000)).toBeCloseTo(900, 6);
		expect(capsuleHit(0, 1, 100, 50, 200, 50, 800)).toBeCloseTo(200 - Math.sqrt(7500), 6);
		expect(capsuleHit(0, 1, 100, 500, -100, 500, 900)).toBe(Infinity); // 500 m seitlich
		expect(capsuleHit(0, 1, 100, -500, -1000, 500, -1000)).toBe(Infinity); // achteraus
		expect(capsuleHit(0, 1, 100, -50, 50, 50, 50)).toBe(0); // schon im Puffer
	});
});

describe('coast watch', () => {
	it('measures nearest coast and rays', () => {
		expect(nearestCoast(coast, boat)).toBeCloseTo(5566, -1);
		expect(rayCoast(coast, boat, [0], 10000).m).toBeCloseTo(5566, -1);
		expect(rayCoast(coast, boat, [Math.PI], 10000)).toBeNull();
	});
	it('corridor: ok, warn, alarm by time to land; quiet below minKn and when snoozed', () => {
		const cfg = { warnMin: 15, alarmMin: 5, safeNm: 0.2 };
		const hitM = 5566 - 0.2 * NM;
		expect(evaluate({ ...boat, sog: 6 }, cfg, coast).corridor.level).toBe('ok'); // 28 min
		const w = evaluate({ ...boat, sog: 15 }, cfg, coast).corridor;
		expect(w.level).toBe('warn');
		expect(w.min).toBeCloseTo(hitM / (15 * KN) / 60, 3);
		expect(evaluate({ ...boat, sog: 40 }, cfg, coast).corridor.level).toBe('alarm'); // 4,2 min
		expect(evaluate({ ...boat, sog: 1.5 }, cfg, coast).corridor).toBeNull();
		expect(evaluate({ ...boat, sog: 40, snoozeUntil: boat.t + 1 }, cfg, coast).corridor.level).toBe('ok');
		expect(evaluate({ ...boat, sog: 40, cog: Math.PI / 2 }, cfg, coast).corridor.level).toBe('ok'); // parallel zur Küste
	});
	it('detects shallow water ahead from the depth grid', () => {
		const depth = (lat) => (lat > 36.03 ? -2 : -20); // Untiefe ab ≈ 3340 m
		const c = evaluate({ ...boat, sog: 15 }, { warnMin: 15 }, coast, depth).corridor;
		expect(c.kind).toBe('shallow');
		expect(c.m).toBeGreaterThan(3300);
		expect(c.m).toBeLessThan(3500);
		// selbst schon flach → Raster an der Küste ungenau, nur Land zählt
		expect(evaluate({ ...boat, sog: 15 }, { warnMin: 15 }, coast, () => -2).corridor.kind).toBe('land');
	});
	it('landfall, lee shore, anchor circle, drift and MOB drift', () => {
		const lf = evaluate({ ...boat, sog: 6 }, {}, coast).landfall;
		expect(lf.m).toBeCloseTo(5566, -1);
		expect(lf.min).toBeCloseTo(5566 / (6 * KN) / 60, 1);
		// vor Anker 300 m südlich der Küste, Wind aus Süd (twd 180°) 25 kn → Legerwall
		const near = { ...boat, lat: 36.05 - 300 / 111320, sog: 0, anchor: { act: true, rad: 50 }, twd: Math.PI, tws: 25 };
		expect(evaluate(near, {}, coast).lee.m).toBeCloseTo(300, -1);
		expect(evaluate({ ...near, tws: 10 }, {}, coast).lee).toBeNull();
		expect(evaluate({ ...near, twd: 0 }, {}, coast).lee).toBeNull(); // ablandig
		expect(evaluate(near, {}, coast).anchorCirc).toBeNull(); // 300 m > 50 m + 30
		expect(evaluate({ ...near, anchor: { act: true, rad: 290 } }, {}, coast).anchorCirc.clear).toBe(10);
		// Drift 1,5 kn ohne Motor Richtung Küste: 5566 − 370 m → ~112 min > 30 → nichts; mit 120 min → Drift
		const drift = { ...boat, sog: 1.5, eng: false };
		expect(evaluate(drift, {}, coast).drift).toBeNull();
		expect(evaluate(drift, { driftMin: 120 }, coast).drift.min).toBeCloseTo((5566 - 0.2 * NM) / (1.5 * KN) / 60, 0);
		expect(evaluate({ ...drift, eng: true }, { driftMin: 120 }, coast).drift).toBeNull();
		// MOB vor 10 min, Wind aus Süd 20 kn → Abdrift 0,6 kn nach Nord
		const mob = evaluate({ ...boat, sog: 0, twd: Math.PI, tws: 20, mob: [{ id: 1, lat: 36, lon: 14.1, t: boat.t - 600e3 }] }, {}, coast).mob[0];
		expect(mob.driftKn).toBeCloseTo(0.6, 6);
		expect((mob.lat - 36) * 111320).toBeCloseTo(0.6 * KN * 600, 0);
		expect(mob.min).toBeGreaterThan(250);
	});
	it('cleans settings', () => {
		expect(cleanCfg({ warnMin: 999, alarmMin: 20, on: 'x', evil: 1 })).toMatchObject({ warnMin: 60, alarmMin: 20, on: true });
		expect(cleanCfg({ warnMin: 5, alarmMin: 10 }).alarmMin).toBe(5);
		expect(cleanCfg({}).evil).toBeUndefined();
	});
});
