import { describe, it, expect } from 'vitest';
import { usageStep, usageReset, usageView, usageDeleteYear, backfillYears, dropBlack, emptyUsage, dayKey } from './usage.mjs';

const T0 = Date.parse('2026-12-08T06:00:00Z');
const tank = (l) => ({ name: 'WATER', kind: 'water', l, cap: 600, pct: (l / 600) * 100 });

describe('usage', () => {
	it('Wasser: Verbrauch, Wassermacher als Ereignis, Rauschen ignoriert', () => {
		const st = emptyUsage();
		let t = T0, l = 400;
		const run = (min, dl) => {
			for (let i = 0; i < min * 6; i++, t += 10e3) {
				l += dl / 6;
				const noise = i % 2 ? 3 : -3; // Schwappen ±3 l
				usageStep(st, { tz: 'Europe/Rome', tanks: [tank(l + noise)] }, t);
			}
		};
		usageStep(st, { tanks: [{ name: 'BLACK MAIN', kind: 'black', l: 10, cap: 41 }] }, t);
		expect(st.tk['BLACK MAIN']).toBeUndefined(); // Fäkalientanks nicht erfasst
		run(60, 0); // ruhig: nichts zählen
		expect(st.days['2026-12-08']?.t?.WATER ?? { u: 0, a: 0 }).toEqual({ u: 0, a: 0 });
		run(60, -1); // 60 l verbraucht
		run(120, 1.5); // Wassermacher 180 l
		run(45, 0); // Pause → Ereignis abgeschlossen
		const w = st.days['2026-12-08'].t.WATER;
		expect(w.u).toBeGreaterThan(50);
		expect(w.u).toBeLessThan(70);
		expect(w.a).toBeGreaterThan(165);
		expect(w.a).toBeLessThan(195);
		expect(st.ev).toHaveLength(1);
		expect(st.ev[0].l).toBeGreaterThan(165);
		expect(st.trip.WATER.u).toBe(w.u);
		usageReset(st, 'WATER', t);
		expect(st.trip.WATER).toEqual({ since: t, u: 0, a: 0 });
		expect(usageView(st, 'Europe/Rome').ev).toHaveLength(1);
		expect(st.years['2026'].WATER).toEqual(w); // Jahressumme läuft mit
		const old = { ...st, years: {} };
		expect(backfillYears(old).years['2026'].WATER).toEqual(w);
		const withBlack = { ...emptyUsage(), tk: { 'BLACK GUEST': {} }, trip: { 'BLACK GUEST': {}, WATER: {} }, days: { '2026-12-08': { t: { 'BLACK GUEST': {}, WATER: {} } } }, ev: [{ k: 'BLACK GUEST' }] };
		expect(dropBlack(withBlack)).toMatchObject({ tk: {}, trip: { WATER: {} }, days: { '2026-12-08': { t: { WATER: {} } } }, ev: [] });
		expect(usageDeleteYear(st, '2026', 'WATER')).toBe(true);
		expect(st.years['2026']).toBeUndefined();
	});
	it('Motorbatterie: Laden/Entladen aus U × I, Tag, Jahr, Trip', () => {
		const st = emptyUsage();
		const s = (a, soc) => ({ energy: { ok: true, bat: {}, pv: {}, bats: [{ n: 'Batt. Engine', v: 12, a, soc }] } });
		usageStep(st, s(0, 100), T0);
		for (let i = 1; i <= 360; i++) usageStep(st, s(-10, 95), T0 + i * 10e3); // 1 h mit 10 A entladen
		for (let i = 361; i <= 540; i++) usageStep(st, s(20, 100), T0 + i * 10e3); // 0,5 h mit 20 A laden
		const d = st.days[dayKey(T0)].bx['Batt. Engine'];
		expect(d.aout).toBeCloseTo(10);
		expect(d.cout).toBeCloseTo(120);
		expect(d.ain).toBeCloseTo(10);
		expect([d.smin, d.smax]).toEqual([95, 100]);
		expect(st.years['2026']['bat:Batt. Engine'].aout).toBeCloseTo(10);
		expect(st.trip['bat:Batt. Engine'].cin).toBeCloseTo(120);
		expect(usageReset(st, 'bat:Batt. Engine', T0)).toBe(true);
		expect(st.trip['bat:Batt. Engine']).toEqual({ since: T0, cin: 0, cout: 0, ain: 0, aout: 0 });
		expect(usageReset(st, 'bat:Unbekannt')).toBe(false);
	});
	it('Solar: Tagesertrag vom Cerbo, je MPPT, Jahr und Trip', () => {
		const st = emptyUsage();
		const pv = (today, w, a, b) => ({ energy: { ok: true, bat: {}, pv: { today, w, mppts: [{ n: '#1', kwh: a }, { n: '#2', kwh: b }] } } });
		usageStep(st, pv(1.2, 300, 0.7, 0.5), T0); // allererster Wert: Ertrag des Tages bis jetzt
		usageStep(st, pv(1.5, 450, 0.9, 0.6), T0 + 10e3);
		const d = st.days[dayKey(T0)].s;
		expect(d).toEqual({ y: 1.5, peak: 450, m: { '#1': 0.9, '#2': 0.6 } });
		// Bord-Tag wechselt, Cerbo-Zähler noch nicht: nichts doppelt
		usageStep(st, pv(1.5, 0, 0.9, 0.6), Date.parse('2026-12-08T23:30:00Z'));
		expect(st.days['2026-12-09']?.s?.y ?? 0).toBe(0);
		usageStep(st, pv(0.2, 80, 0.1, 0.1), Date.parse('2026-12-09T08:00:00Z')); // Cerbo zurückgesetzt
		expect(st.days['2026-12-09'].s.y).toBe(0.2);
		expect(st.years['2026'].solar.y).toBe(1.7);
		expect(st.years['2026'].solar.m).toEqual({ '#1': 1, '#2': 0.7 });
		expect(st.trip.solar.y).toBe(1.7);
		expect(usageReset(st, 'solar')).toBe(true);
		expect(st.trip.solar.y).toBe(0);
	});
	it('Batterie: Wh und Ah, Lücken nicht überbrücken, Tagesgrenze in Bordzeit', () => {
		const st = emptyUsage();
		let t = T0;
		const e = (w, a) => ({ ok: true, bat: { w, a, soc: 80 }, pv: { w: 0 } });
		for (let i = 0; i <= 360; i++, t += 10e3) usageStep(st, { energy: e(-120, -10) }, t);
		const b = st.days[dayKey(T0, undefined)].b;
		expect(b.cout).toBeCloseTo(120, 0);
		expect(b.aout).toBeCloseTo(10, 1);
		t += 5 * 60e3; // 5 min Lücke
		usageStep(st, { energy: e(-120, -10) }, t);
		expect(st.days[dayKey(T0)].b.cout).toBeCloseTo(120, 0);
		expect(dayKey(Date.parse('2026-12-08T23:30:00Z'), 'Europe/Rome')).toBe('2026-12-09');
		expect(st.years['2026'].battery.cout).toBeCloseTo(120, 0);
		// Tage bis 1.1. des Vorjahres bleiben, ältere fallen weg
		st.days['2025-01-01'] = {}, st.days['2024-12-31'] = {};
		usageStep(st, { energy: e(-120, -10) }, t + 10e3);
		expect(Object.keys(st.days)).toContain('2025-01-01');
		expect(Object.keys(st.days)).not.toContain('2024-12-31');
	});
});
