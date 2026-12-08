import { describe, it, expect } from 'vitest';
import { itemState, type Item } from './inventory.svelte';

const base: Item = { id: 'a1b2c3d4', name: 'Reis', cat: 'food', qty: 2, unit: 'kg', loc: '', min: null, exp: null };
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
		expect(itemState({ ...base, qty: 0 }, now)).toMatchObject({ low: false, out: false, flag: false });
		expect(itemState({ ...base, qty: 0, min: 1 }, now)).toMatchObject({ low: true, out: true });
	});
});
