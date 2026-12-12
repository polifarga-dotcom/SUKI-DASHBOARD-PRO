import { describe, it, expect } from 'vitest';
import { tick, editVisit, emptyLog, editProfile, ackNotice, osmName, pickPlace, AUTO_NAME } from './anchorlog.mjs';

const H = 3600e3;
const st = (act, tg = [], lat = 36.782, lon = 14.547) => ({ anchor: { act, rad: 50, map: { lat, lon, dset: 4 } }, ais: { targets: tg } });
const boat = (m, e = 50, sog = 0) => ({ m, nm: 'B' + m, e, n: 0, sog, ty: 'Sailing', len: 12 });

describe('anchorlog', () => {
	it('Besuch: neuer Platz, Boote nach 6 h, Ende beim Einholen', () => {
		const db = emptyLog(), anchs = [];
		const r = tick(db, st(true, [boat('1'), boat('2', 1200), boat('3', 50, 4)]), anchs, 0);
		expect(r.newAnch?.name).toMatch(/^Anchorage /);
		anchs.push(r.newAnch);
		for (let t = 10 * 60e3; t <= 6 * H; t += 10 * 60e3) tick(db, st(true, [boat('1'), boat('2', 1200), boat('3', 50, 4)]), anchs, t);
		const v = db.visits[0];
		expect(v.boats.map((b) => b.m)).toEqual(['1']); // 2 zu weit weg, 3 fährt
		tick(db, st(false), anchs, 7 * H);
		expect(v.to).toBe(7 * H);
		// gleicher Platz (200 m daneben) → kein neuer Ankerplatz, gleicher anch
		const r2 = tick(db, st(true, [], 36.7838, 14.547), anchs, 30 * H);
		expect(r2.newAnch).toBe(null);
		expect(db.visits[1].anch).toBe(v.anch);
	});
	it('Wiedersehen nach 1 h, einmal je Besuch; weg > 30 min setzt Zähler zurück', () => {
		const db = emptyLog(), anchs = [];
		anchs.push(tick(db, st(true, [boat('7')]), anchs, 0).newAnch);
		for (let t = 0; t <= 6 * H; t += 10 * 60e3) tick(db, st(true, [boat('7')]), anchs, t);
		tick(db, st(false), anchs, 7 * H);
		const far = [40, 10];
		anchs.push(tick(db, st(true, [boat('7')], ...far), anchs, 100 * H).newAnch);
		expect(anchs.length).toBe(2);
		expect(tick(db, st(true, [], ...far), anchs, 100 * H + 40 * 60e3).met).toEqual([]); // 40 min weg → neu zählen
		tick(db, st(true, [boat('7')], ...far), anchs, 101 * H);
		expect(tick(db, st(true, [boat('7')], ...far), anchs, 101.5 * H).met).toEqual([]);
		const met = tick(db, st(true, [boat('7')], ...far), anchs, 102 * H).met;
		expect(met.length).toBe(1);
		expect(met[0].prev[0]).toMatchObject({ anch: anchs[0].id, from: 0 });
		expect(tick(db, st(true, [boat('7')], ...far), anchs, 103 * H).met).toEqual([]);
		editVisit(db, db.visits[1].id, { ackMet: '7' });
		expect(db.visits[1].met[0].acked).toBe(true);
		// gleicher Platz, neuer Besuch → nach Quittung keine neue Meldung
		tick(db, st(false), anchs, 104 * H);
		tick(db, st(true, [boat('7')], ...far), anchs, 110 * H);
		expect(tick(db, st(true, [boat('7')], ...far), anchs, 112 * H).met).toEqual([]);
	});
	it('Freund vor Anker: nach Quittung an diesem Platz nicht mehr, an anderem Platz wieder', () => {
		const db = emptyLog(), anchs = [];
		const fr = { m: '123456789', nm: 'F', e: 3000, n: 0, sog: 0, d: 1.6 };
		editProfile(db, '123456789', { fav: true });
		db.seen['123456789'] = 0;
		anchs.push(tick(db, st(true), anchs, 0).newAnch);
		const f1 = tick(db, st(true, [fr]), anchs, 7 * H).friends;
		expect(f1[0].anch).toBe(anchs[0].id);
		ackNotice(db, f1[0].id);
		expect(db.profiles['123456789'].ackAnch).toEqual([anchs[0].id]);
		expect(tick(db, st(true, [fr]), anchs, 20 * H).friends).toEqual([]); // 13 h weg, gleicher Platz
		tick(db, st(false), anchs, 21 * H);
		anchs.push(tick(db, st(true, [], 40, 10), anchs, 30 * H).newAnch);
		expect(tick(db, st(true, [fr], 40, 10), anchs, 31 * H).friends.length).toBe(1); // anderer Platz
		// alte Quittung ohne Platz wird nachträglich zugeordnet
		const db2 = emptyLog();
		editProfile(db2, '123456789', { fav: true });
		db2.visits.push({ id: 'v1', anch: 'A', from: 0, to: null, boats: [], met: [] });
		db2.notices.push({ id: 'n', kind: 'friend', m: '123456789', nm: 'F', t: 5, acked: true });
		tick(db2, st(true), [], 10);
		expect(db2.profiles['123456789'].ackAnch).toEqual(['A']);
	});
	it('ohne Node-RED nichts ändern; Notizen', () => {
		const db = emptyLog();
		tick(db, st(true), [], 0);
		tick(db, null, [], 1);
		expect(db.visits[0].to).toBe(null);
		expect(editVisit(db, db.visits[0].id, { note: "x".repeat(3000) }).note.length).toBe(2000);
		expect(editVisit(db, 'nope', { note: 'a' })).toBe(null);
	});
	it('Freunde: Meldung beim Auftauchen nach > 6 h, Bedingungen, OSM-Name', () => {
		const db = emptyLog();
		const far = (m) => ({ m, nm: 'F', e: 5000, n: 0, sog: 6, d: 2.7 });
		editProfile(db, '123456789', { fav: true, contact: 'x' });
		db.seen['123456789'] = 0;
		const off = { anchor: { act: false, map: {} }, ais: { targets: [far('123456789')] } };
		expect(tick(db, off, [], 7 * H).friends.length).toBe(1);
		expect(tick(db, off, [], 8 * H).friends.length).toBe(0); // noch da
		expect(tick(db, off, [], 15 * H).friends.length).toBe(1); // 7 h weg gewesen
		expect(ackNotice(db, db.notices[0].id).acked).toBe(true);
		expect(editProfile(db, 'abc', { fav: true })).toBe(null);
		expect(editProfile(db, '123456789', { link: 'https://www.noforeignland.com/boat/x' }).link).toBe('https://www.noforeignland.com/boat/x');
		expect(editProfile(db, '123456789', { link: 'javascript:alert(1)' })).toBe(null);
		expect(db.profiles['123456789'].link).toBe('https://www.noforeignland.com/boat/x');
		const s1 = st(true); s1.wind = { kn: 10, max: 22 }; s1.anchor.dist = 30; s1.anchor.map.alarming = true;
		tick(db, s1, [], 20 * H);
		tick(db, s1, [], 20 * H + 1);
		const v = db.visits[0];
		expect([v.wmax, v.dmax, v.alarms]).toEqual([22, 30, 1]);
		expect(osmName([{ lat: 36.79, lon: 14.547, name: 'Cala A' }, { lat: 36.9, lon: 14.5, name: 'Far' }], { lat: 36.782, lon: 14.547 })).toBe('Cala A');
		expect(osmName([], { lat: 0, lon: 0 })).toBe(null);
	});
	it('Ortsname: Bucht vor Strand vor Ort, Abstandsgrenzen', () => {
		const pos = { lat: 36.78, lon: 14.55 };
		const el = [
			{ tags: { place: 'town', name: 'Marina di Ragusa' }, lat: 36.783, lon: 14.55 },
			{ tags: { natural: 'beach', name: 'Spiaggia' }, lat: 36.785, lon: 14.55 },
			{ tags: { natural: 'bay', name: 'Cala Far' }, center: { lat: 36.9, lon: 14.55 } }
		];
		expect(pickPlace(el, pos)).toBe('Spiaggia'); // Bucht 13 km zu weit
		el.push({ tags: { natural: 'bay', name: 'Baia' }, center: { lat: 36.79, lon: 14.55 } });
		expect(pickPlace(el, pos)).toBe('Baia');
		expect(pickPlace([el[0]], pos)).toBe('Marina di Ragusa');
		expect(pickPlace([], pos)).toBe(null);
		expect(AUTO_NAME.test('Anchorage 2026-12-02')).toBe(true);
		expect(AUTO_NAME.test('Baia')).toBe(false);
	});
});
