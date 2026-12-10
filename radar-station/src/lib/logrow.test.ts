import { describe, it, expect } from 'vitest';
import { toEntry, matches, sortTrips, type Trip, type LogRow, type Entry } from './logrow';

describe('logrow', () => {
	it('maps rows and searches all words', () => {
		const e = toEntry({ id: 'a', logged_at: '2026-12-09T10:00:00Z', kind: 'n', notes: 'Reefed main', author: 'Anna', engine_on: false } as LogRow);
		expect(e).toMatchObject({ id: 'a', t: Date.UTC(2026, 11, 9, 10), k: 'n', txt: 'Reefed main', by: 'Anna', on: false });
		expect(matches('reef anna', e.txt, e.by)).toBe(true);
		expect(matches('reef ben', e.txt, e.by)).toBe(false);
		expect(matches('', null)).toBe(true);
	});
	it('sorts trips, open trip first', () => {
		const tr = (id: string, s: string, nm: number, end: string | null = s): Trip => ({ id, started_at: s, ended_at: end, total_nm: nm } as Trip);
		const list = [tr('a', '2026-01-01T00:00:00Z', 5), tr('o', '2026-01-03T00:00:00Z', 1, null), tr('b', '2026-01-02T00:00:00Z', 50)];
		expect(sortTrips(list, 'date', false).map((x) => x.id)).toEqual(['o', 'b', 'a']);
		expect(sortTrips(list, 'nm', true).map((x) => x.id)).toEqual(['o', 'a', 'b']);
	});
});

import { tripGpx } from './logrow';
describe('tripGpx', () => {
	it('writes the track and events as valid GPX', () => {
		const trip = { id: 'x', name: 'A & B', from_port: null, to_port: null, skipper: 'Ma', crew: null, notes: null, started_at: '2026-06-24T06:12:00Z', ended_at: null, total_nm: 14.69, sail_nm: 0, motor_nm: 0, sail_time_s: 0, motor_time_s: 0, avg_sog_kn: null, max_sog_kn: null, engine_hours: null } as Trip;
		const e = (t: number, k: Entry['k'], lat: number | null, txt: string | null = null) => ({ id: String(t), t, k, lat, lon: lat == null ? null : 14, txt, by: null }) as unknown as Entry;
		const g = tripGpx(trip, [e(2e12, 'p', 36.2), e(1e12, 'h', 36.1), e(3e12, 'e', 36.3, 'Departed <x>'), e(4e12, 'p', null)]);
		expect(g).toContain('<name>A &amp; B</name>');
		expect(g.match(/<trkpt /g)).toHaveLength(2);
		expect(g.indexOf('lat="36.100000"')).toBeLessThan(g.indexOf('lat="36.200000"')); // zeitlich sortiert
		expect(g).toContain('<wpt lat="36.300000" lon="14.000000"><time>');
		expect(g).toContain('Departed &lt;x&gt;');
		for (const tag of ['gpx', 'trk', 'trkseg', 'wpt', 'trkpt']) expect(g.split(new RegExp(`<${tag}[ >]`)).length).toBe(g.split(`</${tag}>`).length); // Tags geschlossen
	});
});
