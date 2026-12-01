import { describe, it, expect } from 'vitest';
import { ruleset, readSnapshot, step, baseDomain, dnsSummary } from './netacct.mjs';

describe('netacct', () => {
	it('Regelwerk zählt nur, je Dienst ein Zählerpaar', () => {
		const r = ruleset(['chart-proxy.service', 'signalk.service']);
		expect(r).toContain('counter u_chart_proxy {}');
		expect(r).toContain('socket cgroupv2 level 2 "system.slice/signalk.service" counter name d_signalk');
		expect(r).not.toMatch(/\b(drop|reject)\b/);
	});
	const nft = (u, d, ts) => ({
		nftables: [
			{ counter: { name: 'wan_up', bytes: u * 2 } },
			{ counter: { name: 'wan_dn', bytes: d * 2 } },
			{ counter: { name: 'u_chart_proxy', bytes: u } },
			{ counter: { name: 'd_chart_proxy', bytes: d } },
			{ set: { name: 'ts_up', elem: [{ elem: { val: '100.90.36.12', counter: { bytes: ts } } }] } }
		]
	});
	it('liest Zähler und Tailscale-Geräte', () => {
		const s = readSnapshot(nft(100, 50, 7), (ip) => (ip === '100.90.36.12' ? 'MacBook' : ip));
		expect(s).toEqual({ wan: { up: 200, dn: 100 }, 'svc:chart_proxy': { up: 100, dn: 50 }, 'ts:MacBook': { up: 7, dn: 0 } });
	});
	it('bucht Zuwachs je Tag, auch nach Neustart der Tabelle', () => {
		const st = { last: {}, days: {} };
		step(st, readSnapshot(nft(100, 50, 0)), 'd1');
		step(st, readSnapshot(nft(160, 50, 0)), 'd1');
		expect(st.days.d1['svc:chart_proxy']).toEqual({ up: 160, dn: 50 });
		step(st, readSnapshot(nft(30, 10, 0)), 'd2'); // Tabelle neu geladen
		expect(st.days.d2['svc:chart_proxy']).toEqual({ up: 30, dn: 10 });
		expect(st.days.d2.wan).toEqual({ up: 60, dn: 20 });
	});
	it('bündelt DNS-Abfragen nach Hauptdomain und Gerät', () => {
		expect(baseDomain('p01-ckdatabase.icloud.com')).toBe('icloud.com');
		expect(baseDomain('news.bbc.co.uk')).toBe('bbc.co.uk');
		expect(baseDomain('pi.hole.lan')).toBe(null);
		expect(baseDomain('1.0.168.192.in-addr.arpa')).toBe(null);
		const s = dnsSummary(
			[{ ip: '0.0.0.0', n: 9, name: 'hidden' }, { ip: '192.168.0.20', n: 5, name: 'ipad', vendor: 'Apple' }, { ip: '127.0.0.1', n: 1, name: 'localhost' }],
			[{ client: '192.168.0.20', domain: 'a.icloud.com', n: 3 }, { client: '192.168.0.20', domain: 'b.icloud.com', n: 2 }, { client: '127.0.0.1', domain: 'x.lan', n: 4 }]
		);
		expect(s.clients.map((c) => c.name)).toEqual(['ipad', 'Pi (self)']);
		expect(s.clients[0].top).toEqual([{ d: 'icloud.com', n: 5 }]);
		expect(s.domains).toEqual([{ d: 'icloud.com', n: 5 }]);
	});
});
