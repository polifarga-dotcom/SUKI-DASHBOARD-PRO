// Internet-Verkehr des Pi nach Dienst und Tailscale-Gerät zählen (rein informativ, blockiert nichts).
// Läuft als root (suki-netacct.service): eigene nftables-Tabelle „inet suki_acct“ nur mit Zählern (policy accept,
// keine Urteile), jede Minute auslesen, Bytes je Tag in DATA/netacct.json. Der chart-proxy zeigt das an.
//   node netacct.mjs <DATA-Verzeichnis>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const TABLE = 'suki_acct';
const WAN = 'eth0';
const TS = 'tailscale0';
const PRIV = '10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 224.0.0.0/3';

const cname = (svc) => svc.replace(/\.service$/, '').replace(/[^a-zA-Z0-9]/g, '_');

/** Regelwerk: Gesamt + je laufendem Dienst (cgroup) für WAN; Tailscale je Gerät (dynamische Sets mit Zählern) */
export function ruleset(services) {
	const ctr = services.flatMap((s) => [`counter u_${cname(s)} {}`, `counter d_${cname(s)} {}`]).join('\n\t');
	const per = (dir) => services.map((s) => `socket cgroupv2 level 2 "system.slice/${s}" counter name ${dir}_${cname(s)}`).join('\n\t\t');
	return `table inet ${TABLE} {
	set priv { type ipv4_addr; flags interval; elements = { ${PRIV} } }
	set ts_up { type ipv4_addr; size 512; flags dynamic; counter; }
	set ts_dn { type ipv4_addr; size 512; flags dynamic; counter; }
	counter wan_up {}
	counter wan_dn {}
	counter fwd_up {}
	counter fwd_dn {}
	${ctr}
	chain acct_out { type filter hook output priority 10; policy accept;
		meta nfproto ipv4 oifname "${TS}" update @ts_up { ip daddr }
		meta nfproto ipv4 oifname "${WAN}" ip daddr != @priv jump acct_wanout
	}
	chain acct_wanout {
		counter name wan_up
		${per('u')}
	}
	chain acct_in { type filter hook input priority 10; policy accept;
		meta nfproto ipv4 iifname "${TS}" update @ts_dn { ip saddr }
		meta nfproto ipv4 iifname "${WAN}" ip saddr != @priv jump acct_wanin
	}
	chain acct_wanin {
		counter name wan_dn
		${per('d')}
	}
	chain acct_fwd { type filter hook forward priority 10; policy accept;
		meta nfproto ipv4 oifname "${TS}" update @ts_up { ip daddr }
		meta nfproto ipv4 iifname "${TS}" update @ts_dn { ip saddr }
		meta nfproto ipv4 oifname "${WAN}" ip daddr != @priv counter name fwd_up
		meta nfproto ipv4 iifname "${WAN}" ip saddr != @priv counter name fwd_dn
	}
}
`;
}

/** nft -j Ausgabe → { key: {up, dn} } (kumulativ seit Laden der Tabelle) */
export function readSnapshot(nftJson, peerName = (ip) => ip) {
	const snap = {};
	const add = (k, dir, b) => ((snap[k] ??= { up: 0, dn: 0 })[dir] += b);
	for (const o of nftJson.nftables ?? []) {
		if (o.counter) {
			const m = o.counter.name.match(/^(u|d)_(.+)$/);
			if (m) add(`svc:${m[2]}`, m[1] === 'u' ? 'up' : 'dn', o.counter.bytes);
			else if (/^(wan|fwd)_(up|dn)$/.test(o.counter.name)) add(o.counter.name.slice(0, 3), o.counter.name.slice(4), o.counter.bytes);
		}
		if (o.set && (o.set.name === 'ts_up' || o.set.name === 'ts_dn'))
			for (const e of o.set.elem ?? []) {
				const v = e.elem ?? e;
				if (v.counter) add(`ts:${peerName(v.val)}`, o.set.name === 'ts_up' ? 'up' : 'dn', v.counter.bytes);
			}
	}
	return snap;
}

/** Zuwachs seit dem letzten Abruf auf den Tag buchen; kleinerer Zähler = Tabelle neu geladen → ab 0 */
export function step(st, snap, day) {
	const d = (st.days[day] ??= {});
	for (const [k, v] of Object.entries(snap)) {
		const last = st.last[k] ?? { up: 0, dn: 0 };
		const du = v.up >= last.up ? v.up - last.up : v.up, dd = v.dn >= last.dn ? v.dn - last.dn : v.dn;
		if (du || dd) {
			const x = (d[k] ??= { up: 0, dn: 0 });
			x.up += du;
			x.dn += dd;
		}
	}
	st.last = snap;
}

// ── DNS-Abfragen aus Pi-hole: wer fragt was (nur Anzahl Abfragen, keine Datenmenge) ──
const SLD = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu']);
/** Hauptdomain zum Bündeln: a.b.icloud.com → icloud.com, x.bbc.co.uk → bbc.co.uk; lokale Namen → null */
export function baseDomain(d) {
	const p = String(d).toLowerCase().replace(/\.$/, '').split('.');
	if (p.length < 2 || /^(arpa|lan|local|localdomain|home|internal|hidden)$/.test(p.at(-1)) || p.at(-2) === 'ts') return null;
	const n = p.at(-1).length === 2 && SLD.has(p.at(-2)) && p.length > 2 ? 3 : 2;
	return p.slice(-n).join('.');
}
/** clients: [{ip,n,name,vendor}], pairs: [{client,domain,n}] → Top-Geräte (je mit Top-Domains) und Top-Domains */
export function dnsSummary(clients, pairs) {
	const dom = {}, per = {};
	for (const r of pairs) {
		const b = baseDomain(r.domain);
		if (!b) continue;
		dom[b] = (dom[b] ?? 0) + r.n;
		const c = (per[r.client] ??= {});
		c[b] = (c[b] ?? 0) + r.n;
	}
	const top = (o, k) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, k).map(([d, n]) => ({ d, n }));
	return {
		clients: clients
			.filter((c) => c.ip !== '0.0.0.0' && c.name !== 'hidden')
			.slice(0, 10)
			.map((c) => ({ ip: c.ip, name: c.name && c.name !== 'localhost' ? c.name : c.ip === '127.0.0.1' || c.ip === '::1' ? 'Pi (self)' : c.vendor || '', n: c.n, top: top(per[c.ip] ?? {}, 4) })),
		domains: top(dom, 15)
	};
}

// ── Dienst ──
if (process.argv[1]?.endsWith('netacct.mjs') && process.argv[2]) {
	const FILE = path.join(process.argv[2], 'netacct.json');
	const sh = (cmd, args, input) => execFileSync(cmd, args, { input, encoding: 'utf8', maxBuffer: 64e6, stdio: ['pipe', 'pipe', 'ignore'] });
	const running = () =>
		sh('systemctl', ['list-units', '--type=service', '--state=running', '--no-legend', '--plain'])
			.split('\n')
			.map((l) => l.split(/\s+/)[0])
			.filter((s) => s.endsWith('.service') && !s.includes('@') && fs.existsSync(`/sys/fs/cgroup/system.slice/${s}`))
			.sort();
	let svcs = [];
	const load = () => {
		svcs = running();
		try {
			sh('nft', ['delete', 'table', 'inet', TABLE]);
		} catch {
			/* noch nicht da */
		}
		sh('nft', ['-f', '-'], ruleset(svcs));
		console.log(`netacct: ${svcs.length} services`);
	};
	const peers = () => {
		try {
			const j = JSON.parse(sh('tailscale', ['status', '--json']));
			const m = {};
			for (const p of Object.values(j.Peer ?? {})) for (const ip of p.TailscaleIPs ?? []) m[ip] = p.HostName;
			// Tailscale-DNS (100.100.100.100), Multicast u. Ä. sind keine Geräte
			return (ip) => m[ip] ?? 'Tailscale (intern)';
		} catch {
			return () => 'Tailscale';
		}
	};
	let st = { last: {}, days: {} };
	try {
		st = { ...st, ...JSON.parse(fs.readFileSync(FILE, 'utf8')), last: {} }; // Tabelle wird neu geladen → Zähler ab 0
	} catch {
		/* erster Start */
	}
	load();
	let n = 0;
	const tick = () => {
		try {
			if (++n % 10 === 0 && running().join() !== svcs.join()) {
				load();
				st.last = {};
			}
			step(st, readSnapshot(JSON.parse(sh('nft', ['-j', 'list', 'table', 'inet', TABLE])), peers()), new Date().toLocaleDateString('sv'));
			const keys = Object.keys(st.days).sort();
			for (const k of keys.slice(0, Math.max(0, keys.length - 120))) delete st.days[k];
			fs.writeFileSync(FILE + '.tmp', JSON.stringify(st));
			fs.renameSync(FILE + '.tmp', FILE);
		} catch (e) {
			console.error('netacct:', e.message);
		}
	};
	// alle 10 min Pi-hole-Statistik für heute / 7 Tage / Monat (Pi-Uhrzeit) → DATA/dnsstats.json
	const DNS = path.join(process.argv[2], 'dnsstats.json');
	const q = (sql) => JSON.parse(sh('pihole-FTL', ['sqlite3', '-json', '-readonly', '/etc/pihole/pihole-FTL.db', sql]) || '[]');
	const dns = () => {
		try {
			const n = new Date(), mid = new Date(n.getFullYear(), n.getMonth(), n.getDate());
			const from = { today: mid, week: new Date(mid - 6 * 864e5), month: new Date(n.getFullYear(), n.getMonth(), 1) };
			const out = { t: Date.now() };
			for (const [k, d] of Object.entries(from)) {
				const ts = Math.floor(d / 1000);
				out[k] = dnsSummary(
					q(`select q.client ip, count(*) n, max(na.name) name, max(nw.macVendor) vendor from queries q left join network_addresses na on na.ip=q.client left join network nw on nw.id=na.network_id where q.timestamp>=${ts} group by q.client order by n desc limit 12`),
					q(`select client, domain, count(*) n from queries where timestamp>=${ts} and domain!='hidden' group by client, domain having n>=2`)
				);
			}
			fs.writeFileSync(DNS + '.tmp', JSON.stringify(out));
			fs.renameSync(DNS + '.tmp', DNS);
		} catch (e) {
			console.error('netacct dns:', e.message);
		}
	};
	setInterval(dns, 600e3);
	setTimeout(dns, 10e3);
	setInterval(tick, 60e3);
	setTimeout(tick, 5e3);
}
