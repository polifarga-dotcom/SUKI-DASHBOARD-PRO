<script lang="ts">
	// Starlink: Online-Status und Datenverbrauch je Tag/Monat (Pi zählt aus dem Verlauf der Antenne) – nur Anzeige
	import { t, isDe } from '../lib/i18n.svelte';
	import { dec } from '../lib/geo';
	import { slUsage } from '../data/starlink.svelte';
	import Icon from './Icon.svelte';

	let { onclose }: { onclose: () => void } = $props();

	const u = $derived(slUsage.u);
	const day = (d: Date) => d.toLocaleDateString('sv');
	const sum = (keys: string[]) => keys.reduce((a, k) => ({ dl: a.dl + (u?.days[k]?.dl ?? 0), ul: a.ul + (u?.days[k]?.ul ?? 0) }), { dl: 0, ul: 0 });
	const keys = $derived(Object.keys(u?.days ?? {}).sort());
	const ago = (n: number) => day(new Date(Date.now() - n * 864e5));
	const rows = $derived.by(() => {
		const today = day(new Date()), month = today.slice(0, 7), lastMonth = day(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1)).slice(0, 7);
		return [
			['Today', sum([today])],
			['Yesterday', sum([ago(1)])],
			['Last 7 days', sum(keys.filter((k) => k > ago(7)))],
			['This month', sum(keys.filter((k) => k.startsWith(month)))],
			['Last month', sum(keys.filter((k) => k.startsWith(lastMonth)))]
		] as [string, { dl: number; ul: number }][];
	});
	const vol = (b: number) => (b >= 1e9 ? `${dec(b / 1e9, 2)} GB` : b >= 1e7 ? `${Math.round(b / 1e6)} MB` : `${dec(b / 1e6, 1)} MB`);

	// ── Wer verbraucht? Pi-Dienste und Tailscale-Geräte (suki-netacct), Rest = andere Bordgeräte ──
	let period = $state<'today' | 'week' | 'month'>('today');
	const SVC: Record<string, string> = {
		chart_proxy: 'Charts, weather, coast data',
		signalk: 'SignalK (AIS forwarding, plugins)',
		nodered: 'Node-RED (weather, alerts)',
		tailscaled: 'Remote access (Tailscale)',
		pihole_FTL: 'DNS (Pi-hole)',
		mayara: 'Radar server',
		cortex_bridge: 'Cortex bridge',
		nginx: 'Web server'
	};
	type Row = { label: string; up: number; dn: number; sub?: boolean };
	const who = $derived.by(() => {
		const acct = u?.acct ?? {};
		const today = day(new Date());
		const pick = (k: string) => (period === 'today' ? k === today : period === 'week' ? k > ago(7) : k.startsWith(today.slice(0, 7)));
		const days = Object.keys(acct).filter(pick);
		if (!days.length) return null;
		const tot: Record<string, { up: number; dn: number }> = {};
		for (const d of days) for (const [k, v] of Object.entries(acct[d])) ((tot[k] ??= { up: 0, dn: 0 }).up += v.up), (tot[k].dn += v.dn);
		const z = { up: 0, dn: 0 };
		const wan = tot.wan ?? z, fwd = tot.fwd ?? z;
		const svcs = Object.entries(tot).filter(([k]) => k.startsWith('svc:'));
		const peers = Object.entries(tot).filter(([k]) => k.startsWith('ts:')).sort((a, b) => b[1].up + b[1].dn - (a[1].up + a[1].dn));
		const rows: Row[] = [];
		for (const [k, v] of svcs.sort((a, b) => b[1].up + b[1].dn - (a[1].up + a[1].dn))) {
			if (v.up + v.dn < 50e3) continue;
			const n = k.slice(4);
			rows.push({ label: SVC[n] ? t(SVC[n]) : n, up: v.up, dn: v.dn });
			if (n === 'tailscaled') for (const [pk, pv] of peers) if (pv.up + pv.dn >= 50e3) rows.push({ label: pk.slice(3), up: pv.up, dn: pv.dn, sub: true });
		}
		const sv = svcs.reduce((a, [, v]) => ({ up: a.up + v.up, dn: a.dn + v.dn }), { up: 0, dn: 0 });
		const rest = { up: Math.max(0, wan.up - sv.up), dn: Math.max(0, wan.dn - sv.dn) };
		if (rest.up + rest.dn >= 50e3) rows.push({ label: t('Pi, other (updates, SSH …)'), ...rest });
		if (fwd.up + fwd.dn >= 50e3) rows.push({ label: t('Routed via Pi (exit node)'), ...fwd });
		// Antenne zählt alles an Bord: was nicht vom Pi kommt, sind die anderen Geräte
		const dish = days.reduce((a, k) => ({ dl: a.dl + (u?.dishAcct?.[k]?.dl ?? 0), ul: a.ul + (u?.dishAcct?.[k]?.ul ?? 0) }), { dl: 0, ul: 0 });
		const other = { up: Math.max(0, dish.ul - wan.up - fwd.up), dn: Math.max(0, dish.dl - wan.dn - fwd.dn) };
		rows.push({ label: t('Other devices on board'), ...other });
		return { rows, since: days[0] };
	});
	const dns = $derived(u?.dns?.[period]);
	const cnt = (n: number) => n.toLocaleString(isDe() ? 'de-DE' : 'en-GB');
	const rate = (bps?: number | null) => (bps == null ? '–' : bps >= 1e6 ? `${dec(bps / 1e6, 1)} Mbit/s` : `${Math.round(bps / 1e3)} kbit/s`);
	const since = $derived(keys[0] ? new Date(keys[0]).toLocaleDateString(isDe() ? 'de-DE' : 'en-GB') : '');
</script>

<section>
	<div class="hd"><b>{t('Starlink data usage')}</b><button class="x" onclick={onclose} aria-label={t('Close')}><Icon name="x" size={16} /></button></div>
	{#if !u}
		<div class="warn small">{t('Pi not reachable.')}</div>
	{:else}
		<div class="st">
			<span class="dot" class:ok={u.online} class:warn={u.reachable && !u.online}></span>
			<b>{u.online ? t('Online') : u.reachable ? t('Offline') : t('Dish not reachable')}</b>
			{#if u.online}<span class="muted small">{Math.round(u.latencyMs ?? 0)} ms · ↓ {rate(u.dlBps)} · ↑ {rate(u.ulBps)}</span>{/if}
		</div>
		<table class="small">
			<thead><tr><th></th><th class="num">↓ {t('Download')}</th><th class="num">↑ {t('Upload')}</th><th class="num">{t('Total')}</th></tr></thead>
			<tbody>
				{#each rows as [label, v] (label)}
					<tr><td>{t(label)}</td><td class="num">{vol(v.dl)}</td><td class="num">{vol(v.ul)}</td><td class="num"><b>{vol(v.dl + v.ul)}</b></td></tr>
				{/each}
			</tbody>
		</table>
		<div class="whohd">
			<b class="small">{t('Who uses it?')}</b>
			<div class="seg small">
				<button class:on={period === 'today'} onclick={() => (period = 'today')}>{t('Today')}</button>
				<button class:on={period === 'week'} onclick={() => (period = 'week')}>{t('7 days')}</button>
				<button class:on={period === 'month'} onclick={() => (period = 'month')}>{t('Month')}</button>
			</div>
		</div>
		{#if who}
			<table class="small">
				<thead><tr><th></th><th class="num">↓</th><th class="num">↑</th><th class="num">{t('Total')}</th></tr></thead>
				<tbody>
					{#each who.rows as r (r.label)}
						<tr class:sub={r.sub}><td>{r.sub ? '↳ ' : ''}{r.label}</td><td class="num">{vol(r.dn)}</td><td class="num">{vol(r.up)}</td><td class="num"><b>{vol(r.up + r.dn)}</b></td></tr>
					{/each}
				</tbody>
			</table>
		{:else}
			<div class="muted small">{t('No breakdown yet for this period.')}</div>
		{/if}
		{#if dns && (dns.clients.length || dns.domains.length)}
			<b class="small">{t('DNS lookups (Pi-hole)')}</b>
			<table class="small">
				<thead><tr><th>{t('Device')}</th><th class="num">{t('Lookups')}</th></tr></thead>
				<tbody>
					{#each dns.clients as c (c.ip)}
						<tr><td title={c.ip}>{c.name ? `${c.name} · ${c.ip}` : c.ip}</td><td class="num">{cnt(c.n)}</td></tr>
						{#if c.top.length}<tr class="sub"><td colspan="2">{c.top.map((x) => x.d).join(', ')}</td></tr>{/if}
					{/each}
				</tbody>
			</table>
			<table class="small">
				<thead><tr><th>{t('Domain')}</th><th class="num">{t('Lookups')}</th></tr></thead>
				<tbody>{#each dns.domains as d (d.d)}<tr><td>{d.d}</td><td class="num">{cnt(d.n)}</td></tr>{/each}</tbody>
			</table>
			<div class="muted small">{t('Number of lookups, not data volume – shows who talks to which service. Kept 60 days.')}</div>
		{/if}
		<div class="muted small">{t('Counted by the Pi from the dish’s own traffic history, as long as the Pi runs – all devices on board together. Information only, triggers nothing. Starlink’s billing may differ slightly.')}{#if since}{' ' + t('Counting since {d}.', { d: since })}{/if}</div>
	{/if}
</section>

<style>
	section { max-height: calc(100vh - 140px); overflow-y: auto; padding: 10px 12px 12px; background: color-mix(in srgb, var(--panel) 94%, transparent); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35); display: flex; flex-direction: column; gap: 8px; }
	.hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
	.x { min-height: 32px; width: 32px; padding: 0; display: grid; place-items: center; }
	.small { font-size: 12px; }
	.st { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.dot { width: 10px; height: 10px; border-radius: 50%; background: var(--alarm, #e5484d); }
	.dot.ok { background: var(--ok); }
	.dot.warn { background: var(--warn); }
	table { border-collapse: collapse; }
	th { font-weight: 600; color: var(--muted); text-align: left; }
	td, th { padding: 3px 12px 3px 0; }
	.num { text-align: right; font-variant-numeric: tabular-nums; }
	.warn { color: var(--warn); }
	.whohd { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 4px; }
	.seg button { min-height: 28px; padding: 2px 8px; }
	tr.sub td:first-child { color: var(--muted); padding-left: 10px; }
	tr.sub td[colspan] { max-width: 320px; white-space: normal; padding-bottom: 6px; }
	td:first-child { max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
