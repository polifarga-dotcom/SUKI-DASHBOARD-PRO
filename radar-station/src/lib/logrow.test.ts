import { describe, it, expect } from 'vitest';
import { toEntry, matches, sortTrips, type Trip, type LogRow } from './logrow';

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
