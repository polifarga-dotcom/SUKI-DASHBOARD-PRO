import { describe, it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { snapshot, events, logStore, voyage, hourDue, entryId, toRow, fromRow, syncBatch, applySync, SYNC_BATCH, SYNC_TRIPS, syncAll, syncDelay, tripOut, mergeTrips, tripEntries, cleanEdit, patchEntry, markDirty, markDeleted, kindOf, ENTRY_EDIT, TRIP_EDIT } from './logbook.mjs';

describe('logbook', () => {
	it('takes a snapshot from SignalK and Node-RED', () => {
		const sk = {
			navigation: { position: { value: { latitude: 36.781923, longitude: 14.546968 } }, speedOverGround: { value: 3 }, courseOverGroundTrue: { value: Math.PI / 2 } },
			environment: { wind: { speedTrue: { value: 10 }, directionTrue: { values: { a: { value: Math.PI } } } }, outside: { pressure: { value: 101250 } } }
		};
		expect(snapshot(sk, { engine: { hrs: 943.6 }, wind: { kn: 12 } })).toEqual({ lat: 36.78192, lon: 14.54697, cog: 90, sog: 5.8, hdg: null, tws: 19.4, twd: 180, aws: 12, baro: 1012.5, depth: null, eng: 943.6, on: null, awa: null, soc: null, rpm: null, etemp: null, air: null, water: null });
		expect(snapshot(null, null).lat).toBeNull();
	});
	it('detects events between two states', () => {
		const a = { alarmKeys: ['wind'], anchor: { act: false }, engine: { on: false }, mob: [] };
		const b = { alarmKeys: ['wind', 'gps_jump'], anchor: { act: true, rad: 40 }, engine: { on: true, hrs: 10 }, mob: [{ id: 1, lat: 36.1, lon: 14.2, by: 'Helm button' }] };
		expect(events(a, b, 'Anna', 'Ben')).toEqual(['Alarm: gps jump', 'Anchor set (radius 40 m)', 'Engine on (10 h)', 'MAN OVERBOARD 36.10000 14.20000 (Helm button)', 'Watch: Ben']);
		expect(events(b, a, 'Ben', 'Ben')).toEqual(['Anchor up', 'Engine off']);
		expect(events(null, a, undefined, 'Anna')).toEqual([]); // erster Lauf: kein Wechsel
	});
	it('stores per month, reads ranges, upserts and deletes by id', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'log-'));
		const s = logStore(dir);
		await s.init();
		const t0 = Date.UTC(2026, 10, 30, 23);
		await s.append({ t: t0, k: 'h' });
		await s.append({ t: t0 + 2 * 3600e3, k: 'n', txt: 'reef 1' });
		expect((await s.read(t0, t0 + 3 * 3600e3)).map((e) => e.k)).toEqual(['h', 'n']); // über den Monatswechsel
		const [h, n] = await s.read(0, Infinity);
		expect(h.id).toBe(entryId({ t: t0, k: 'h' })); // id wird mitgespeichert
		await s.upsert([{ ...n, txt: 'reef 2' }, { t: t0 + 40 * 864e5, k: 'n', id: 'x', txt: 'later' }]);
		expect((await s.read(0, Infinity)).map((e) => e.txt ?? e.k)).toEqual(['h', 'reef 2', 'later']);
		await s.upsert([{ ...n, t: t0 - 864e5 }]); // Zeit geändert → anderer Monat, keine Dublette
		expect((await s.read(0, Infinity)).filter((e) => e.id === n.id)).toHaveLength(1);
		expect((await s.remove([n.id, 'nope'])).map((e) => e.id)).toEqual([n.id]);
		await s.removeTrip('none');
		expect(await s.read(0, Infinity)).toHaveLength(2);
	});
	it('records a trip like log-position: backdated start, regular track points, idle tail trimmed', () => {
		const st = {}, m = 60e3, T = Date.UTC(2026, 10, 22, 7, 30);
		let lat = 36.78;
		const all = { ev: [], pts: [], ended: null };
		const run = (from, to, sog, step = 0, extra = {}) => {
			for (let t = from; t < to; t += 30e3) {
				lat += step;
				const o = voyage(st, { t: T + t, lat, lon: 14.55, sog, on: false, eng: 100 + t / 3600e3, ...extra }, () => 'trip-1');
				all.ev.push(...o.ev), all.pts.push(...o.pts), (all.ended = o.ended ?? all.ended);
			}
		};
		run(0, 1.5 * m, 3);
		run(1.5 * m, 2 * m, 0.2); // kurz langsam: Zähler zurück
		run(2 * m, 3 * m, 3, 0, { anchor: true }); // Ankerwache aktiv: kein Start
		expect(st.moving).toBeFalsy();
		run(3 * m, 6 * m, 6, 0.0004);
		expect(all.ev).toEqual(['Departed']);
		expect(st.trip.started_at).toBe(T + 3 * m); // rückdatiert auf den ersten schnellen Moment
		expect(all.pts.map((p) => p.trip)).toEqual(['trip-1', 'trip-1']);
		run(6 * m, 66 * m, 6, 0.0004, { off: true }); // 1 h offshore, 120 × 44,5 m
		run(66 * m, 80 * m, 0.3); // 14 min Ruhe: noch keine Ankunft
		expect(st.moving).toBe(true);
		expect(st.pend.length).toBeGreaterThan(0); // Ruhe-Punkte warten
		run(80 * m, 82 * m, 0.3);
		expect(st.moving).toBe(false);
		const tr = all.ended;
		expect(tr.ended_at).toBe(T + 65.5 * m); // letzter Moment ≥ 0,5 kn
		expect(all.pts.every((p) => p.t <= tr.ended_at)).toBe(true); // Ruhe-Schwanz verworfen
		expect(tr.total_nm).toBeCloseTo(all.pts.reduce((a, p) => a + p.dist, 0), 2);
		expect(tr.total_nm).toBeGreaterThan(2.8);
		expect(tr.sail_nm).toBe(tr.total_nm);
		expect(tr.max_sog_kn).toBe(6);
		expect(tr.engine_hours).toBeCloseTo(81.5 / 60 - 3 / 60, 1);
		expect(all.ev[1]).toMatch(/^Arrived \(\d\.\d nm in 1\.0 h, 1\.0 h offshore > 12 nm\)$/);
		expect(st.done).toEqual([tr]);
	});
	it('keeps the trip through a data gap and respects the auto-trip switch', () => {
		const st = { auto: false }, T = 0;
		for (let t = 0; t < 600e3; t += 30e3) voyage(st, { t, lat: 36 + t / 1e9, lon: 14, sog: 5 });
		expect(st.moving).toBeFalsy();
		st.auto = true;
		for (let t = 600e3; t < 800e3; t += 30e3) voyage(st, { t, lat: 36 + t / 1e7, lon: 14, sog: 5 });
		expect(st.moving).toBe(true);
		for (let t = 800e3; t < 3600e3; t += 30e3) voyage(st, { t: T + t, lat: null, lon: null, sog: null }); // 45 min ohne Daten
		expect(st.moving).toBe(true);
	});
	it('builds upload batches with a cursor and applies the reply', () => {
		const st = { trip: { id: 'a', started_at: 0, total_nm: 1 }, done: [{ id: 'b', started_at: 0, ended_at: 5 }] };
		markDeleted(st, 'e', 'x');
		const list = Array.from({ length: SYNC_BATCH + 3 }, (_, i) => ({ t: i, k: 'p', trip: 'a', dist: 0.1 }));
		list.push({ t: 1, k: 'n', src: 'pro', txt: 'from pro' });
		const b = syncBatch(st, list);
		expect(b.entries).toHaveLength(SYNC_BATCH);
		expect(b.more).toBe(true);
		expect(b.trips.map((t) => t.id)).toEqual(['b', 'a']);
		applySync(st, b, { now: 'N', auto: true, closed: [] });
		expect(st).toMatchObject({ syncT: SYNC_BATCH - 1, done: [], gone: { e: [], t: [] }, pullT: 'N' });
		const b2 = syncBatch(st, list);
		expect(b2.entries.map((e) => e.t)).toEqual(list.filter((e) => !e.src).map((e) => e.t).slice(0, SYNC_BATCH)); // 10 min Überlappung (hier alles), Pro-Notizen nie
		expect(syncBatch({ syncT: 2e6 }, [{ t: 2e6 - 300e3, k: 'p' }, { t: 1e6, k: 'p' }]).entries).toHaveLength(1); // rückdatierter Startpunkt
		applySync(st, b2, { closed: ['a'] }); // in der Pro-App beendet
		expect(st.trip).toBeNull();
		applySync(st, syncBatch(st, []), { open: { id: 'c', started_at: '2026-12-09T10:00:00Z', total_nm: 4.2 } });
		expect(st).toMatchObject({ moving: true, trip: { id: 'c', total_nm: 4.2 } }); // in der Pro-App gestartet
	});
	it('maps entries to log_entries rows with stable ids', () => {
		const e = { t: Date.UTC(2026, 11, 9), k: 'n', txt: 'reef 1', by: 'Anna', lat: 36.1, lon: 14.2, sog: 5, on: true };
		expect(entryId(e)).toBe(entryId({ ...e }));
		expect(entryId(e)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		expect(entryId(e)).not.toBe(entryId({ ...e, txt: 'reef 2' }));
		expect(toRow(e)).toMatchObject({ kind: 'n', source: 'manual', notes: 'reef 1', author: 'Anna', engine_on: true, trip_id: null, logged_at: '2026-12-09T00:00:00.000Z' });
		expect(toRow({ t: 0, k: 'e', txt: 'Departed' })).toMatchObject({ kind: 'e', source: 'auto', notes: 'Departed', distance_nm: null });
		expect(fromRow({ id: 'u', logged_at: '2026-12-09T00:00:00Z', notes: 'hi', source: 'manual' })).toMatchObject({ t: e.t, k: 'n', id: 'u', src: 'pro', txt: 'hi' });
		const r = toRow({ ...e, sails: 'Main + genoa', sea: 3, hdg: 91 });
		expect(fromRow(r)).toMatchObject({ k: 'n', txt: 'reef 1', by: 'Anna', sails: 'Main + genoa', sea: 3, lat: 36.1, on: true }); // hin und zurück verlustfrei
		expect([kindOf({ source: 'manual' }), kindOf({ notes: 'Engine on' }), kindOf({}), kindOf({ kind: 'h', source: 'manual' })]).toEqual(['n', 'e', 'p', 'h']);
		expect(entryId(fromRow({ id: 'u', logged_at: '2026-12-09T00:00:00Z' }))).toBe('u');
	});
	it('writes hourly entries only during a trip', () => {
		expect(hourDue({})).toBe(false);
		expect(hourDue({ moving: false, hourEng: true })).toBe(false); // am Anker, auch mit Motor: nur Ereignisse
		expect(hourDue({ moving: true })).toBe(true);
	});
	it('reads the full set of values', () => {
		const sk = { environment: { wind: { angleApparent: { value: -0.26 } }, outside: { temperature: { value: 300.75 } }, water: { temperature: { value: 295.15 } } } };
		expect(snapshot(sk, { batt: { soc: 97 }, engine: { rpm: 1850, temp: 81, tempLive: true, on: true } })).toMatchObject({ awa: -15, soc: 97, rpm: 1850, etemp: 81, air: 27.6, water: 22, on: true });
		expect(snapshot(null, { engine: { temp: 43, tempLive: false } }).etemp).toBeNull(); // kalter Motor: kein Messwert
		expect(toRow({ t: 0, k: 'p', awa: -15, soc: 97, rpm: 1850, air: 27.6 })).toMatchObject({ apparent_wind_angle_deg: -15, batt_soc: 97, engine_rpm: 1850, air_temp_c: 27.6 });
	});
	it('keeps the trip list for the Radar app', async () => {
		const a = { id: 'a', started_at: 1, ended_at: 2, total_nm: 3, sogSum: 9, n: 3, from: { lat: 1, lon: 2 } };
		let list = mergeTrips([], [tripOut(a)]);
		expect(list[0]).not.toHaveProperty('sogSum'); // Recorder-Interna bleiben draußen
		expect(list[0].started_at).toBe('1970-01-01T00:00:00.001Z');
		list = mergeTrips(list, [tripOut({ id: 'b', started_at: 5, ended_at: 6 }), { id: 'a', name: 'Syracuse → Malta', from_port: 'Syracuse', to_port: 'Malta', boat_id: 'x' }]);
		expect(list.map((t) => t.id)).toEqual(['b', 'a']);
		expect(list[1]).toMatchObject({ name: 'Syracuse → Malta', total_nm: 3 });
		expect(list[1]).not.toHaveProperty('boat_id');
		expect(mergeTrips(list, [], ['b']).map((t) => t.id)).toEqual(['a']); // in der Pro-App gelöscht
		expect(mergeTrips([{ id: 'old', started_at: 7, ended_at: 8 }])[0].ended_at).toBe('1970-01-01T00:00:00.008Z'); // altes Format (ms)
		expect(tripOut({ id: 'c', started_at: 1, ended_at: 9 }, true).ended_at).toBeNull();
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'trip-'));
		const book = logStore(dir);
		await book.init();
		for (const e of [{ t: 10e6, k: 'p', trip: 'a' }, { t: 11e6, k: 'h', trip: 'a' }, { t: 12e6, k: 'p', trip: 'b' }, { t: 13e6, k: 'n' }]) await book.append(e);
		expect((await tripEntries(book, { id: 'a', started_at: 10e6, ended_at: 12e6 })).map((e) => e.k)).toEqual(['p', 'h']);
		await book.removeTrip('a');
		expect((await book.read(0, Infinity)).map((e) => e.trip ?? null)).toEqual(['b', null]);
	});
	it('uploads the whole offline buffer once the internet is back (offshore)', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'logsync-'));
		const book = logStore(dir);
		await book.init();
		// 10 Tage offshore ohne Netz: 8 beendete Fahrten + eine offene, Trackpunkte alle 5 min, dazu Stundeneinträge und Notizen
		const T = Date.UTC(2026, 11, 1), st = { syncT: T - 1, pullT: 'P0', done: [] };
		let t = T;
		for (let f = 0; f < 9; f++) {
			const id = `trip-${f}`;
			for (let i = 0; i < 300; i++, t += 300e3) await book.append({ t, k: 'p', trip: id, lat: 36, lon: 14, dist: 0.4 });
			await book.append({ t: t++, k: 'n', txt: `note ${f}`, trip: id });
			if (f < 8) st.done.push({ id, started_at: t - 9e7, ended_at: t, total_nm: 120 });
			else st.trip = { id, started_at: t - 9e7, total_nm: 120 };
		}
		const total = (await book.read(0, Infinity)).length;
		// Server-Attrappe: wie logbook-sync (Einträge ohne bekannte Fahrt verlieren die Zuordnung → darf nie passieren)
		const trips = new Set(), rows = new Map();
		let online = false, calls = 0;
		const post = async (b) => {
			calls++;
			if (!online) throw new Error('fetch failed');
			expect(b.trips.length).toBeLessThanOrEqual(SYNC_TRIPS + 1);
			for (const tr of b.trips) trips.add(tr.id);
			for (const r of b.entries) {
				expect(r.trip_id == null || trips.has(r.trip_id)).toBe(true);
				rows.set(r.id, r);
			}
			return { now: `N${calls}`, auto: true, closed: [] };
		};
		const save = async () => {};
		// offline: jeder Versuch scheitert, nichts geht verloren, Cursor bleibt
		for (let k = 0; k < 3; k++) await expect(syncAll(st, book, post, save)).rejects.toThrow('fetch failed');
		expect(st).toMatchObject({ syncT: T - 1, pullT: 'P0' });
		expect(st.done).toHaveLength(8);
		expect(syncDelay(1)).toBe(120e3); // nach Fehler bald wieder versuchen …
		expect(syncDelay(3)).toBe(480e3);
		expect(syncDelay(20)).toBe(30 * 60e3); // … höchstens alle 30 min
		expect(syncDelay(0)).toBe(30 * 60e3);
		// Netz wieder da: ein Lauf lädt alles hoch
		online = true;
		const n = await syncAll(st, book, post, save);
		expect(n).toBeGreaterThan(1);
		expect(rows.size).toBe(total);
		expect([...trips].sort()).toEqual(Array.from({ length: 9 }, (_, f) => `trip-${f}`));
		expect(st.done).toEqual([]);
		expect(st.syncT).toBe(t - 1);
		expect(st.pullT).toBe(`N${calls}`);
		expect((await book.read(0, Infinity)).length).toBe(total); // lokaler Puffer bleibt als Logbuch der Radar-App
	});
	it('validates edits from the browser', () => {
		expect(cleanEdit({ notes: ' reefed ', sea_state: '3.6', baro_hpa: 1013 }, ENTRY_EDIT)).toEqual({ notes: 'reefed', sea_state: 4, baro_hpa: 1013 });
		expect(cleanEdit({ sea_state: 12 }, ENTRY_EDIT)).toBeNull();
		expect(cleanEdit({ lat: 1 }, ENTRY_EDIT)).toBeNull(); // Position nicht änderbar
		expect(cleanEdit({ notes: '' }, ENTRY_EDIT)).toEqual({ notes: null });
		expect(cleanEdit({ crew: 'Anna, Ben' }, TRIP_EDIT)).toEqual({ crew: 'Anna, Ben' });
		expect(cleanEdit({ total_nm: 5 }, TRIP_EDIT)).toBeNull();
		const e = { t: 5, k: 'h', id: 'i', lat: 1 };
		expect(patchEntry(e, { notes: 'x', sea_state: 2 }, 99)).toEqual({ t: 5, k: 'h', id: 'i', lat: 1, txt: 'x', sea: 2, u: 99 });
	});
	it('syncs edits both ways: newer change wins, deletions follow', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'twoway-'));
		const book = logStore(dir);
		await book.init();
		const T = Date.UTC(2026, 11, 5);
		await book.append({ t: T, k: 'h', trip: 'a', lat: 36, hdg: 90 });
		await book.append({ t: T + 1, k: 'n', txt: 'typo' });
		await book.append({ t: T + 2, k: 'n', txt: 'gone in pro' });
		const [h, n, g] = await book.read(0, Infinity);
		const st = { syncT: T + 10, pullT: 'P', done: [] }, trips = [tripOut({ id: 'a', started_at: T, ended_at: T + 9 })];
		// auf dem Pi: Notiz korrigiert, Fahrt umbenannt
		await book.upsert([patchEntry(n, { notes: 'fixed' }, 1000)]);
		markDirty(st, 'e', n.id, 1000);
		trips[0].name = 'Day sail';
		markDirty(st, 't', 'a', 1000);
		let sent;
		const post = async (b) => {
			sent = b;
			return {
				now: 'N', auto: true, closed: [],
				trips: [{ id: 'a', name: 'Day sail', crew: 'Anna', started_at: trips[0].started_at, ended_at: trips[0].ended_at }],
				entries: [{ ...toRow(h), notes: 'Pro: reefed', sea_state: 4 }], // in der Pro-App ergänzt
				deleted: { entries: [g.id], trips: [] }
			};
		};
		let saved;
		await syncAll(st, book, post, async (r) => (saved = r), async () => trips);
		expect(sent.changed.map((r) => [r.id, r.notes, r.u])).toEqual([[n.id, 'fixed', 1000]]);
		expect(sent.edits).toEqual([expect.objectContaining({ id: 'a', name: 'Day sail', u: 1000 })]);
		expect(st.dirty).toEqual({ e: {}, t: {} });
		expect(saved.trips[0].crew).toBe('Anna');
		const after = await book.read(0, Infinity);
		expect(after.map((e) => e.txt)).toEqual(['Pro: reefed', 'fixed']);
		expect(after[0]).toMatchObject({ sea: 4, hdg: 90 }); // Pi-Felder bleiben
		expect(after[0].src).toBeUndefined(); // eigener Eintrag bleibt eigener (wird nicht als neu gezählt)
		// Fahrt in der Pro-App gelöscht → auch die Einträge auf dem Pi weg, offene Fahrt endet
		st.trip = { id: 'a', started_at: T };
		st.moving = true;
		await syncAll(st, book, async () => ({ now: 'N2', deleted: { entries: [], trips: ['a'] } }), async () => {}, async () => trips);
		expect(st.trip).toBeNull();
		expect((await book.read(0, Infinity)).map((e) => e.txt)).toEqual(['fixed']);
	});
});
