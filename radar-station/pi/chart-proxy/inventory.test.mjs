import { describe, it, expect } from 'vitest';
import { emptyInv, loadInv, cleanEntry, upsert, remove, reorder } from './inventory.mjs';

describe('inventory', () => {
	it('übernimmt die alte Artikelliste', () => {
		const d = loadInv([{ id: '80mq89cv', name: 'Nudeln', cat: 'food', qty: 1500, unit: 'g', loc: 'Bilge', min: 500, exp: null }, { id: 'abcd1234', name: 'Bolzen', cat: 'spares', qty: 3, unit: 'Beutel', loc: '' }]);
		expect(d.items[0]).toEqual({ id: '80mq89cv', name: 'Nudeln', cat: 'c-food', unit: 'u-gr', at: null, qty: 1500, min: 500, exp: null, note: 'Bilge' });
		expect(d.units.find((u) => u.id === d.items[1].unit)?.name).toBe('Beutel');
		expect(loadInv(null)).toEqual(emptyInv());
	});

	it('prüft Verweise und Kategorie-Ebenen', () => {
		const d = emptyInv();
		expect(cleanEntry('boxes', { id: 'box1', name: 'Kiste', room: 'nope' }, d)).toBe('unknown room');
		upsert(d, 'rooms', cleanEntry('rooms', { id: 'room1', name: ' Werkstatt ' }, d));
		upsert(d, 'boxes', cleanEntry('boxes', { id: 'box1', name: 'Kiste 3', room: 'room1' }, d));
		expect(d.rooms[0].name).toBe('Werkstatt');
		const sub = cleanEntry('cats', { id: 'c-pasta', name: 'Nudeln', parent: 'c-food' }, d);
		upsert(d, 'cats', sub);
		expect(cleanEntry('cats', { id: 'c-xyz', name: 'X', parent: 'c-pasta' }, d)).toBe('bad parent');
		expect(cleanEntry('cats', { id: 'c-food', name: 'Lebensmittel', parent: 'c-other' }, d)).toBe('category has subcategories');
		const it = cleanEntry('items', { id: 'item1', name: 'Spaghetti', cat: 'c-pasta', unit: 'u-gr', at: 'box1', qty: '500', exp: '2027-01-01' }, d);
		expect(it).toMatchObject({ cat: 'c-pasta', unit: 'u-gr', at: 'box1', qty: 500 });
		expect(cleanEntry('items', { id: 'item2', name: 'X', cat: 'evil', at: '../x' }, d)).toMatchObject({ cat: null, at: null });
		expect(cleanEntry('items', { id: '../x', name: 'X' }, d)).toBe('bad id');
		upsert(d, 'items', it);
		expect(remove(d, 'boxes', 'box1')).toBe('in use');
		expect(remove(d, 'rooms', 'room1')).toBe('in use');
		expect(remove(d, 'cats', 'c-food')).toBe('in use');
		expect(remove(d, 'items', 'item1')).toBeNull();
		expect(remove(d, 'boxes', 'box1')).toBeNull();
		expect(remove(d, 'rooms', 'room1')).toBeNull();
	});

	it('sortiert nach übergebener Reihenfolge', () => {
		const d = emptyInv();
		d.rooms = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
		expect(reorder(d, 'rooms', ['c', 'a'])).toBeNull();
		expect(d.rooms.map((r) => r.id)).toEqual(['c', 'a', 'b']);
		expect(reorder(d, 'rooms', 'x')).toBe('bad order');
	});
});
