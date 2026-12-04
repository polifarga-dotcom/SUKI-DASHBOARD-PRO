import { describe, it, expect } from 'vitest';
import { navCalc, startLeg } from './nav';
import { NM } from './geo';

const P = (lat: number, lon: number) => ({ lat, lon });

describe('navCalc', () => {
	// Strecke genau nach Norden von 36,0/14,0 nach 36,1/14,0
	const a = P(36, 14), b = P(36.1, 14);
	it('XTE: rechts der Linie positiv, links negativ', () => {
		const r = navCalc(P(36.05, 14.01), 0, 3, a, b);
		expect(r.xte!).toBeGreaterThan(800);
		expect(r.xte!).toBeLessThan(950); // 0,01° Länge ≈ 899 m auf 36° N
		expect(navCalc(P(36.05, 13.99), 0, 3, a, b).xte!).toBeLessThan(-800);
		expect(r.passed).toBe(false);
	});
	it('Peilung, Distanz, VMG und Lot überquert', () => {
		const r = navCalc(P(36.05, 14), 0, 5, a, b);
		expect(r.btw).toBeCloseTo(0, 3);
		expect(r.dtw / NM).toBeCloseTo(3, 1);
		expect(r.vmg).toBeCloseTo(5, 3);
		expect(navCalc(P(36.11, 14), 0, 5, a, b).passed).toBe(true);
		expect(navCalc(P(36.05, 14), Math.PI, 5, a, b).vmg).toBeCloseTo(-5, 3);
	});
	it('Restdistanz über die folgenden Wegpunkte, Gehe-zu ohne XTE', () => {
		const r = navCalc(P(36.05, 14), null, null, null, b, [P(36.2, 14)]);
		expect(r.xte).toBe(null);
		expect(r.vmg).toBe(null);
		expect(r.remain / NM).toBeCloseTo(9, 0);
	});
});

describe('startLeg', () => {
	const pts = [P(36, 14), P(36.1, 14), P(36.1, 14.2), P(36.3, 14.2)];
	it('am Start → Punkt 1, unterwegs → Ende der nächsten Strecke', () => {
		expect(startLeg(pts, P(36, 14))).toBe(1);
		expect(startLeg(pts, P(36.1, 14.1))).toBe(2);
		expect(startLeg(pts, P(36.2, 14.21))).toBe(3);
		expect(startLeg(pts, null)).toBe(1);
	});
});
