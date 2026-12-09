import { describe, it, expect } from 'vitest';
import { itemState, search, placeText, type Item, type InvDoc } from './inventory.svelte';

const base: Item = { id: 'a1b2c3d4', name: 'Reis', cat: null, unit: null, at: null, qty: 2, min: null, exp: null, note: '' };
const now = new Date(2026, 11, 8, 12);

describe('inventory itemState', () => {
	it('Ablaufdatum: abgelaufen, bald, ok', () => {
		expect(itemState({ ...base, exp: '2026-12-07' }, now)).toMatchObject({ expired: true, expSoon: false, flag: true });
		expect(itemState({ ...base, exp: '2026-12-08' }, now)).toMatchObject({ expired: false, expSoon: true });
		expect(itemState({ ...base, exp: '2027-02-01' }, now)).toMatchObject({ expired: false, expSoon: false, flag: false });
	});
	it('Mindestbestand: nur wenn gesetzt', () => {
		expect(itemState({ ...base, min: 3 }, now)).toMatchObject({ low: true, out: false });
		expect(itemState({ ...base, min: 2 }, now).low).toBe(false);
		expect(itemState({ ...base, qty: 0, min: 1 }, now)).toMatchObject({ low: true, out: true });
	});
});

describe('inventory search', () => {
	const d: InvDoc = {
		rooms: [{ id: 'r1', name: 'Werkstatt' }, { id: 'r2', name: 'Technikraum' }],
		boxes: [{ id: 'b1', name: 'Kiste 3', room: 'r1' }],
		units: [],
		cats: [{ id: 'c1', name: 'Ersatzteile', parent: null }, { id: 'c2', name: 'Impeller', parent: 'c1' }],
		items: [
			{ ...base, id: 'i1', name: 'Impeller Jabsco', cat: 'c2', at: 'b1', min: 3 },
			{ ...base, id: 'i2', name: 'Ölfilter', cat: 'c1', at: 'r2', note: 'Yanmar' },
			{ ...base, id: 'i3', name: 'Reis', exp: '2026-12-01' }
		]
	};
	const f = { q: '', room: '', box: '', cat: '', status: '' as const };
	const ids = (x: Item[]) => x.map((a) => a.id);
	it('Volltext über Name, Notiz, Kategorie und Ort', () => {
		expect(ids(search(d, { ...f, q: 'werkstatt jab' }, now))).toEqual(['i1']);
		expect(ids(search(d, { ...f, q: 'yanmar' }, now))).toEqual(['i2']);
		expect(ids(search(d, { ...f, q: 'ersatz' }, now))).toEqual(['i1', 'i2']);
	});
	it('Filter: Raum über Behälter, Hauptkategorie mit Unterkategorien, Status', () => {
		expect(ids(search(d, { ...f, room: 'r1' }, now))).toEqual(['i1']);
		expect(ids(search(d, { ...f, cat: 'c1' }, now))).toEqual(['i1', 'i2']);
		expect(ids(search(d, { ...f, status: 'shop' }, now))).toEqual(['i1']);
		expect(ids(search(d, { ...f, status: 'exp' }, now))).toEqual(['i3']);
		expect(placeText(d, 'b1')).toBe('Werkstatt › Kiste 3');
	});
});
