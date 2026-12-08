import { describe, it, expect } from 'vitest';
import { cleanItem } from './inventory.mjs';

describe('inventory', () => {
	it('prüft und kürzt die Felder', () => {
		expect(cleanItem({ id: 'abcd1234', name: '  Reis ', cat: 'food', qty: '2.5', unit: 'kg', loc: 'Bilge vorn', min: 1, exp: '2027-03-01' })).toEqual({
			id: 'abcd1234', name: 'Reis', cat: 'food', qty: 2.5, unit: 'kg', loc: 'Bilge vorn', min: 1, exp: '2027-03-01'
		});
		expect(cleanItem({ id: 'abcd1234', name: 'X', cat: 'evil', qty: -3, min: '', exp: '1.3.27' })).toEqual({
			id: 'abcd1234', name: 'X', cat: 'other', qty: 0, unit: '', loc: '', min: null, exp: null
		});
	});
	it('ohne Namen oder mit Pfad-ID unbrauchbar', () => {
		expect(cleanItem({ id: 'abcd1234', name: ' ' })).toBeNull();
		expect(cleanItem({ id: '../x', name: 'Reis' })).toBeNull();
		expect(cleanItem(null)).toBeNull();
	});
});
