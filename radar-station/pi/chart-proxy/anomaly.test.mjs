import { describe, it, expect } from 'vitest';
import { step, sample, ew, learning, cleanFlow } from './anomaly.mjs';

const MIN = 60e3;
const base = { day: '2026-01-01', h: 12, dcW: null, sog: 0, aws: 2, eng: false, rpm: null, temp: null, water: null, waterCap: 600, fuel: null, fuelCap: 315, rig: null };
/** n Minuten mit Werten fahren; f(i) liefert die Abweichungen je Minute */
function run(st, t0, n, f) {
	let out = [];
	for (let i = 0; i < n; i++) out = step(st, { ...base, ...f(i) }, t0 + i * MIN);
	return out;
}

describe('anomaly', () => {
	it('ew: Mittelwert und Varianz', () => {
		const b = {};
		for (const x of [2, 4, 4, 4, 5, 5, 7, 9]) ew(b, x, 100);
		expect(b.m).toBeCloseTo(5, 6);
		expect(b.v).toBeCloseTo(4, 6);
	});

	it('Motortemperatur je Drehzahl: lernen, dann zu heiß melden, andere Drehzahl unberührt', () => {
		const st = {};
		// 2 h bei 2000 U/min und 80 °C (± 0,5)
		run(st, 0, 120, (i) => ({ eng: true, rpm: 2000, temp: 80 + (i % 2 ? 0.5 : -0.5) }));
		expect(learning(st, 0).engBands).toEqual([2000]);
		// Motor neu gestartet, warm, jetzt 87 °C
		let a = run(st, 1e8, 25, (i) => ({ eng: true, rpm: 2000, temp: i < 18 ? 80 : 87 }));
		expect(a).toMatchObject([{ id: 'eng', dir: 'hi', temp: 87, base: 80, rpm: 2000 }]);
		// Motor aus → Meldung weg
		expect(step(st, { ...base }, 2e8)).toEqual([]);
		// 2500 U/min noch nicht gelernt → keine Meldung trotz 95 °C
		a = run(st, 3e8, 30, () => ({ eng: true, rpm: 2500, temp: 95 }));
		expect(a).toEqual([]);
	});

	it('Stromverbrauch: nach 7 Tagen deutlich mehr als sonst zur selben Stunde', () => {
		const st = {};
		for (let d = 1; d <= 8; d++) run(st, d * 1e8, 60, () => ({ day: `2026-01-0${d}`, h: 3, dcW: d === 8 ? 160 : 100 + (d % 2) * 5 }));
		// Abschluss der Stunde 3 an Tag 8 → gemeldet; Tag 9 normal → wieder weg
		expect(step(st, { ...base, day: '2026-01-08', h: 4, dcW: 100 }, 9e8)).toMatchObject([{ id: 'dc', dir: 'hi', w: 160, base: 103, h: 3 }]);
		run(st, 10e8, 60, () => ({ day: '2026-01-09', h: 3, dcW: 104 }));
		expect(step(st, { ...base, day: '2026-01-09', h: 4, dcW: 100 }, 11e8)).toEqual([]);
	});

	it('Wasser nachts, Diesel bei stehendem Motor', () => {
		const st = {};
		const a = run(st, 0, 60, (i) => ({ h: 2, water: 400 - i * 0.5 }));
		expect(a.map((x) => x.id)).toEqual(['water']);
		expect(step(st, { ...base, h: 13 }, 1e7)).toEqual([]);
		const b = run(st, 2e7, 40, (i) => ({ fuel: i < 20 ? 300 : 290 }));
		expect(b).toMatchObject([{ id: 'fuel', l: 10 }]);
		expect(step(st, { ...base, eng: true }, 3e7)).toEqual([]);
	});

	it('Frischwasser: 100 l in unter einer Stunde, auch tagsüber und unterwegs', () => {
		const st = {};
		expect(run(st, 0, 60, (i) => ({ h: 15, sog: 3, water: 500 - i * 1.2 }))).toEqual([]); // 72 l/h: normal
		const a = run(st, 60 * MIN, 50, (i) => ({ h: 16, sog: 3, water: 428 - i * 2.5 }));
		expect(a).toMatchObject([{ id: 'waterFast' }]);
		expect(a[0].l).toBeGreaterThanOrEqual(100);
		expect(run(st, 200 * MIN, 61, () => ({ h: 18, water: 300 }))).toEqual([]); // nach einer Stunde ohne Verbrauch weg
	});

	it('Wasserfluss: offener Hahn im Seegang, Dusche kurz nicht', () => {
		const st = { flow: { pumpLpm: 12, tapLpm: 6 } };
		const slosh = (i) => (i % 3 === 0 ? 9 : i % 3 === 1 ? -7 : 0); // ±9 l Schwappen
		expect(run(st, 0, 30, (i) => ({ water: 500 + slosh(i) }))).toEqual([]);
		// 4 min Dusche mit 6 l/min, danach Ruhe → keine Meldung
		expect(run(st, 30 * MIN, 20, (i) => ({ water: 500 - Math.min(i, 4) * 6 + slosh(i) }))).toEqual([]);
		// Hahn offen: 5 l/min im Seegang → nach spätestens 10 min Alarm
		const a = run(st, 50 * MIN, 11, (i) => ({ water: 476 - i * 5 + slosh(i) }));
		expect(a).toMatchObject([{ id: 'waterFlow' }]);
		expect(a[0].lpm).toBeGreaterThan(3.5);
		expect(a[0].min).toBeGreaterThan(50);
		// Hahn zu → weg
		expect(run(st, 61 * MIN, 10, (i) => ({ water: 426 + slosh(i) }))).toEqual([]);
		expect(cleanFlow({ pumpLpm: '99', tapLpm: 4.25, rigPct: 1 })).toMatchObject({ pumpLpm: 12, tapLpm: 4.3, rigPct: 15, waterFastL: 100 });
	});

	it('eigene Schwelle: Frischwasser schon ab 40 l je Stunde', () => {
		const st = { flow: { waterFastL: 40 } };
		expect(run(st, 0, 30, (i) => ({ h: 18, water: 300 - i * 1.5 }))).toMatchObject([{ id: 'waterFast' }]);
	});

	it('Riggspannung bei Ruhe gegen die Vortage', () => {
		const st = {};
		let a = [];
		for (let d = 1; d <= 7; d++) a = run(st, d * 1e8, 70, () => ({ day: `2026-01-0${d}`, rig: d === 7 ? 17000 : 22000 }));
		expect(a).toMatchObject([{ id: 'rig', dir: 'lo' }]);
	});

	it('sample liest Node-RED und SignalK', () => {
		const s = sample({ tz: 'Europe/Rome', energy: { ok: true, dc: { w: 127 } }, engine: { on: false, temp: 43, tempLive: false }, tanks: [{ kind: 'water', l: 414, cap: 600 }] }, { rigging: { port: { tension: { value: 20000 } }, starboard: { tension: { value: 22000 } } } }, Date.UTC(2026, 11, 3, 23, 30));
		expect(s).toMatchObject({ day: '2026-12-04', h: 0, dcW: 127, temp: null, water: 414, rig: 21000, fuel: null });
	});
});
