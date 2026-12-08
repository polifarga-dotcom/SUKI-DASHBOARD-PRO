import { describe, it, expect } from 'vitest';
import { shellyStore, parseInfo } from './shelly.mjs';

const json = (j) => ({ ok: true, json: async () => j });
function lan() {
	const dev = { '10.0.0.5': { name: 'Shelly Water Pump', id: 'shellyplus1-a', gen: 2, app: 'Plus1', auth_en: false } };
	const on = { 'shellyplus1-a': false };
	const calls = [];
	const f = async (url) => {
		calls.push(url);
		const u = new URL(url), d = dev[u.hostname];
		if (!d) throw new Error('timeout');
		if (u.pathname === '/shelly') return json(d);
		if (u.pathname === '/rpc/Switch.GetStatus') return json({ id: 0, output: on[d.id] });
		if (u.pathname === '/rpc/Switch.Set') return (on[d.id] = u.searchParams.get('on') === 'true'), json({ was_on: false });
	};
	return { f, calls, dev };
}

describe('shelly', () => {
	it('findet Geräte, liest und schaltet nur bekannte', async () => {
		const { f, calls } = lan();
		let saved = null;
		const s = shellyStore('10.0.0.', { load: async () => [], save: async (d) => void (saved = d) }, f);
		const l = await s.list();
		expect(l.devices).toEqual([{ id: 'shellyplus1-a', name: 'Water Pump', model: 'Plus1', on: false, w: null, ok: true, t: expect.any(Number) }]);
		expect(saved?.[0].ip).toBe('10.0.0.5');
		expect(await s.set('shellyplus1-a', true)).toBe(true);
		expect((await s.list()).devices[0].on).toBe(true);
		expect(await s.set('shellyplus1-x', true)).toBeNull();
		expect(await s.set('shellyplus1-a', 'yes')).toBeNull();
		expect(calls.filter((c) => c.includes('Switch.Set'))).toHaveLength(1);
	});
	it('Gen1 und passwortgeschützte Geräte werden ignoriert', () => {
		expect(parseInfo('1.2.3.4', { id: 'x', gen: 1 })).toBeNull();
		expect(parseInfo('1.2.3.4', { id: 'x', gen: 2, auth_en: true })).toBeNull();
	});
});
