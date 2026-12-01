import { describe, it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { snapshot, events, logStore, voyage, hourDue } from './logbook.mjs';

describe('logbook', () => {
	it('takes a snapshot from SignalK and Node-RED', () => {
		const sk = {
			navigation: { position: { value: { latitude: 36.781923, longitude: 14.546968 } }, speedOverGround: { value: 3 }, courseOverGroundTrue: { value: Math.PI / 2 } },
			environment: { wind: { speedTrue: { value: 10 }, directionTrue: { values: { a: { value: Math.PI } } } }, outside: { pressure: { value: 101250 } } }
		};
		expect(snapshot(sk, { engine: { hrs: 943.6 }, wind: { kn: 12 } })).toEqual({ lat: 36.78192, lon: 14.54697, cog: 90, sog: 5.8, hdg: null, tws: 19.4, twd: 180, aws: 12, baro: 1012.5, depth: null, eng: 943.6 });
		expect(snapshot(null, null).lat).toBeNull();
	});
	it('detects events between two states', () => {
		const a = { alarmKeys: ['wind'], anchor: { act: false }, engine: { on: false }, mob: [] };
		const b = { alarmKeys: ['wind', 'gps_jump'], anchor: { act: true, rad: 40 }, engine: { on: true, hrs: 10 }, mob: [{ id: 1, lat: 36.1, lon: 14.2, by: 'Helm button' }] };
		expect(events(a, b, 'Anna', 'Ben')).toEqual(['Alarm: gps jump', 'Anchor set (radius 40 m)', 'Engine on (10 h)', 'MAN OVERBOARD 36.10000 14.20000 (Helm button)', 'Watch: Ben']);
		expect(events(b, a, 'Ben', 'Ben')).toEqual(['Anchor up', 'Engine off']);
		expect(events(null, a, undefined, 'Anna')).toEqual([]); // erster Lauf: kein Wechsel
	});
	it('stores per month, reads ranges and deletes only notes', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'log-'));
		const s = logStore(dir);
		await s.init();
		const t0 = Date.UTC(2026, 10, 30, 23);
		await s.append({ t: t0, k: 'h' });
		await s.append({ t: t0 + 2 * 3600e3, k: 'n', txt: 'reef 1' });
		expect((await s.read(t0, t0 + 3 * 3600e3)).map((e) => e.k)).toEqual(['h', 'n']); // über den Monatswechsel
		expect(await s.removeNote(t0)).toBe(false);
		expect(await s.removeNote(t0 + 2 * 3600e3)).toBe(true);
		expect(await s.read(0, Infinity)).toHaveLength(1);
	});
	it('detects departure and arrival, ignores short gusts and anchor drift', () => {
		const st = {}, m = 60e3, T = Date.UTC(2026, 10, 22, 7, 30);
		const run = (from, to, sog, lat0 = 36.78, step = 0, off = false) => {
			const out = [];
			for (let t = from; t <= to; t += 30e3) out.push(...voyage(st, { t: T + t, lat: lat0 + step * ((t - from) / 30e3), lon: 14.55, sog, eng: false, off }));
			return out;
		};
		expect(run(0, 3 * m, 3)).toEqual([]); // 3 min Fahrt: noch kein Ablegen
		expect(run(3.5 * m, 4 * m, 0.2)).toEqual([]); // kurz langsam: Zähler zurück
		expect(run(5 * m, 10 * m, 6, 36.78, 0)).toEqual(['Departed']);
		expect(st.moving).toBe(true);
		run(10.5 * m, 40 * m, 6, 36.78, 0.0008);
		run(40.5 * m, 70 * m, 6, 36.8272, 0.0008, true); // zweite halbe Stunde offshore; zusammen ~1 h, 119 × 89 m ≈ 5,7 sm
		expect(run(71 * m, 90 * m, 0.3, 36.875)).toEqual([]); // 19 min langsam
		const a = run(91 * m, 92 * m, 0.3, 36.875);
		expect(a).toHaveLength(1);
		expect(a[0]).toMatch(/^Arrived \(5\.\d nm in 1\.\d h, 0\.5 h offshore > 12 nm\)$/);
		expect(st.moving).toBe(false);
	});
	it('writes hourly entries only underway, otherwise every 6 h', () => {
		const st = {}, h = (H, lat, eng = false) => hourDue(st, { t: Date.UTC(2026, 10, 22, H), lat, lon: 14.55, eng });
		h(5, 36.78); // erster Lauf merkt sich nur die Position
		expect(h(7, 36.7801)).toBe(false); // am Anker geschwoit (~11 m)
		expect(h(12, 36.7802)).toBe(true); // 12 UTC: Sechs-Stunden-Eintrag
		expect(h(13, 36.7802, true)).toBe(true); // Motor an
		expect(h(14, 36.80)).toBe(true); // 2 km versetzt
		st.moving = true;
		expect(h(15, 36.80)).toBe(true);
	});
});
