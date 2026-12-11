<script lang="ts">
	// Statistik eines Tanks (Wasser, Diesel), der Hauptbatterie oder des Solarertrags: Zeiträume, Datumsfilter, seit Reset, Jahressummen, 30-Tage-Balken
	import { onMount } from 'svelte';
	import { usage, loadUsage, resetUsage, deleteUsageYear } from '../data/usage.svelte';
	import { PERIODS, periodDays, rangeDays, sumTank, sumBat, sumSolar, dayKey, addDays } from '../lib/usage';
	import { t, dateFmt } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';

	let { k, kind, title, onclose }: { k: string; kind: 'water' | 'fuel' | 'battery' | 'solar'; title: string; onclose: () => void } = $props();

	onMount(() => {
		loadUsage();
		const iv = setInterval(loadUsage, 60e3);
		return () => clearInterval(iv);
	});

	const u = $derived(usage.data);
	const today = $derived(u ? dayKey(Date.now(), u.tz) : '');
	// Spalten je Tankart
	const L = $derived(kind === 'water' ? ['Used', 'Produced / filled', 'Watermaker / filling'] : ['Consumed', 'Refuelled', 'Refuelling']);
	const tank = (keys: string[]) => {
		const s = sumTank(u!, k, keys);
		return { one: s.used, two: s.added, n: s.n };
	};
	// weitere Batterie (Motor …): k = 'bat:<Name>', ohne Solarspalte
	const bn = $derived(k.startsWith('bat:') ? k.slice(4) : undefined);
	const l1 = (v: number) => (v < 0.05 ? '0' : v < 10 ? v.toFixed(1) : Math.round(v).toString());
	const kwh = (wh: number) => (wh / 1000).toFixed(2);
	const trip = $derived(u?.trip[k] ?? null);
	const last30 = $derived(u ? Array.from({ length: 30 }, (_, i) => addDays(today, i - 29)) : []);
	const bars = $derived(
		u
			? last30.map((d) =>
					kind === 'battery' ? { d, one: ((bn ? u.days[d]?.bx?.[bn] : u.days[d]?.b)?.cout ?? 0) / 1000, two: ((bn ? u.days[d]?.bx?.[bn] : u.days[d]?.b)?.cin ?? 0) / 1000 } : kind === 'solar' ? { d, one: 0, two: u.days[d]?.s?.y ?? 0 } : { d, ...tank([d]) }
				)
			: []
	);
	const top = $derived(Math.max(1e-9, ...bars.map((b) => Math.max(b.one, b.two))));
	const events = $derived((u?.ev ?? []).filter((e) => e.k === k).slice(-10).reverse());
	const dt = (ms: number) => new Date(ms).toLocaleString(undefined, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
	// eigener Zeitraum (Datumsfilter), voreingestellt auf die letzten 7 Tage
	let from = $state(''), to = $state('');
	const first = $derived(u ? (Object.keys(u.days).sort()[0] ?? today) : '');
	$effect(() => {
		if (today && !from) (from = addDays(today, -6)), (to = today);
	});
	const custom = $derived(from && to ? rangeDays(from, to) : []);
	const mppt = $derived(kind === 'solar' && u ? sumSolar(u, custom) : null);
	const years = $derived(u ? Object.keys(u.years ?? {}).filter((y) => u.years[y][k]).sort().reverse() : []);
	function delYear(y: string) {
		if (confirm(t('Delete the yearly total {y} for {n}? This cannot be undone.', { y, n: title }))) deleteUsageYear(y, k);
	}
	function reset() {
		if (confirm(t('Reset the counter “since reset” for {n}? The daily history stays.', { n: title }))) resetUsage(k);
	}
</script>

<div class="ov">
	<header>
		<b><Icon name={kind === 'battery' ? 'battery' : kind === 'solar' ? 'sun' : 'drop'} size={17} /> {title} – {t('Statistics')}</b>
		<button class="close" onclick={onclose} aria-label={t('Close')}><Icon name="x" /></button>
	</header>
	<div class="body">
		{#if !u}<p class="muted">{usage.err ? t(usage.err) : '…'}</p>
		{:else}
			{#snippet batCells(o: Record<string, number | null>)}
				<td class="num">{kwh(o.cout ?? 0)} kWh<small>{Math.round(o.aout ?? 0)} Ah</small></td><td class="num">{kwh(o.cin ?? 0)} kWh<small>{Math.round(o.ain ?? 0)} Ah</small></td>{#if !bn}<td class="num">{kwh(o.pv ?? 0)} kWh</td>{/if}<td class="num">{o.smin != null ? `${o.smin} %` : ''}</td>
			{/snippet}
			{#snippet solCells(kwh: number, peak: number | null, avg: string)}
				<td class="num">{kwh.toFixed(2)} kWh</td><td class="num">{peak ? `${peak} W` : ''}</td><td class="num">{avg}</td>
			{/snippet}
			{#snippet tankCells(one: number, two: number, avg: string)}
				<td class="num">{l1(one)} l</td><td class="num">{l1(two)} l</td><td class="num">{avg}</td>
			{/snippet}
			{#snippet row(label: string, days: string[])}
				{#if kind === 'battery'}{@render batCells(sumBat(u!, days, bn))}
				{:else if kind === 'solar'}{@const s = sumSolar(u!, days)}{@render solCells(s.kwh, s.peak, days.length > 1 && s.n ? `${(s.kwh / s.n).toFixed(2)} kWh` : '')}
				{:else}{@const s = tank(days)}{@render tankCells(s.one, s.two, days.length > 1 && s.n ? `${l1(s.one / s.n)} l` : '')}{/if}
			{/snippet}
			<table>
				<thead><tr><th></th>{#if kind === 'battery'}<th>{t('Discharged')}</th><th>{t('Charged')}</th>{#if !bn}<th>{t('Solar')}</th>{/if}<th>{t('Min SOC')}</th>{:else if kind === 'solar'}<th>{t('Yield')}</th><th>{t('Peak')}</th><th>{t('Ø per day')}</th>{:else}<th>{t(L[0])}</th><th>{t(L[1])}</th><th>{t('Ø per day')}</th>{/if}</tr></thead>
				<tbody>
					{#each PERIODS as p}<tr><td>{t(p)}</td>{@render row(p, periodDays(p, today))}</tr>{/each}
					<tr class="cust">
						<td><label class="dates"><input type="date" bind:value={from} min={first} max={to || today} aria-label={t('From')} /><input type="date" bind:value={to} min={from || first} max={today} aria-label={t('To')} /></label></td>
						{@render row('', custom)}
					</tr>
					{#if trip}
						<tr class="trip"><td>{t('Since reset')}<small>{dateFmt(trip.since)}</small><button class="mini" onclick={reset}>{t('Reset counter')}</button></td>
							{#if kind === 'battery'}{@render batCells({ ...trip, smin: null })}{:else if kind === 'solar'}{@render solCells(trip.y, null, '')}{:else}{@render tankCells(trip.u, trip.a, '')}{/if}
						</tr>
					{/if}
					<tr class="sec"><td colspan="5">{t('Yearly totals')}</td></tr>
					{#each years as y}
						{@const v = u.years[y][k]}
						<tr class="yr"><td>{y} <button class="mini del" onclick={() => delYear(y)} title={t('Delete')} aria-label="{t('Delete')} {y}"><Icon name="trash" size={14} /></button></td>
							{#if kind === 'battery'}{@render batCells({ ...v, smin: null })}{:else if kind === 'solar'}{@render solCells(v.y, v.peak, '')}{:else}{@render tankCells(v.u, v.a, '')}{/if}
						</tr>
					{:else}<tr><td colspan="5" class="muted small">{t('No yearly totals yet.')}</td></tr>{/each}
				</tbody>
			</table>

			<h4>{t('Last 30 days')}</h4>
			<div class="bars" role="img" aria-label={t('Last 30 days')}>
				{#each bars as b}
					<div class="b" title="{b.d}: {kind === 'battery' ? `−${b.one.toFixed(2)} / +${b.two.toFixed(2)} kWh` : kind === 'solar' ? `${b.two.toFixed(2)} kWh` : `${l1(b.one)} / ${l1(b.two)} l`}">
						<i class="one" style="height:{(b.one / top) * 100}%"></i><i class="two" style="height:{(b.two / top) * 100}%"></i>
					</div>
				{/each}
			</div>
			{#if kind === 'solar'}
				<div class="legend small"><span><i class="two"></i>{t('Yield')}</span></div>
				<h4>{t('Per charger (date filter)')}</h4>
				{#each Object.entries(mppt?.m ?? {}).sort(([a], [b]) => a.localeCompare(b)) as [n, v]}
					<div class="ev"><span>{n}</span><span class="num">{v.toFixed(2)} kWh <span class="muted">· {mppt?.kwh ? Math.round((v / mppt.kwh) * 100) : 0} %</span></span></div>
				{:else}<p class="muted small">{t('No data in this range.')}</p>{/each}
			{:else}
				<div class="legend small"><span><i class="one"></i>{kind === 'battery' ? t('Discharged') : t(L[0])}</span><span><i class="two"></i>{kind === 'battery' ? t('Charged') : t(L[1])}</span></div>
			{/if}

			{#if kind === 'water' || kind === 'fuel'}
				<h4>{t(L[2])}</h4>
				{#each events as e}
					{@const h = (e.t1 - e.t0) / 3600e3}
					<div class="ev"><span>{dt(e.t0)}{#if e.open} <span class="muted">({t('running')})</span>{/if}</span><span class="num">{l1(e.l)} l{#if h >= 1 / 6} · {(e.l / h).toFixed(0)} l/h{/if}</span></div>
				{:else}<p class="muted small">{t('None detected yet.')}</p>{/each}
			{/if}
			{@const since = dateFmt(Date.parse(Object.keys(u.days).sort()[0] ?? today))}
			<p class="muted small">{kind === 'solar' ? t('Yield from the daily counters of the solar chargers (Cerbo GX), recorded on the Pi since {d}.', { d: since }) : kind === 'battery' ? t('Recorded on the Pi every 10 s since {d}.', { d: since }) : t('Recorded on the Pi every 10 s since {d}. Tank levels are smoothed over 5 min; rising levels count as filling, falling as consumption.', { d: since })}</p>
		{/if}
	</div>
</div>

<style>
	.ov { position: absolute; inset: 0; z-index: 45; background: var(--panel); display: flex; flex-direction: column; }
	header { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid var(--line); }
	header b { display: flex; align-items: center; gap: 8px; font-size: 15px; }
	.body { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 12px 20px; display: flex; flex-direction: column; gap: 8px; max-width: 720px; }
	.body > :global(*) { flex-shrink: 0; } /* langer Inhalt scrollt, Balken nicht zusammendrücken */
	table { border-collapse: collapse; width: 100%; font-size: 14px; }
	th { text-align: right; font-weight: 600; font-size: 12px; color: var(--muted, #8aa); padding: 4px 6px; }
	td { padding: 6px; border-top: 1px solid var(--line); text-align: right; vertical-align: top; }
	td:first-child { text-align: left; }
	td small { display: block; font-size: 11px; color: var(--muted, #8aa); }
	tr.trip td, tr.yr td { border-top: 2px solid var(--line); font-weight: 600; }
	tr.yr td { border-top-width: 1px; }
	tr.sec td { text-align: left; padding-top: 14px; font-size: 13px; text-transform: uppercase; color: var(--muted, #8aa); border-top: 0; }
	tr.trip .mini { display: block; margin-top: 6px; font-weight: 400; }
	.dates { display: flex; flex-direction: column; gap: 3px; }
	.dates input { min-height: 30px; font-size: 13px; padding: 2px 4px; max-width: 150px; }
	.del { min-height: 24px; padding: 1px 5px; margin-left: 6px; vertical-align: middle; }
	h4 { margin: 10px 0 0; font-size: 13px; text-transform: uppercase; color: var(--muted, #8aa); }
	.bars { display: flex; align-items: flex-end; gap: 2px; height: 90px; border-bottom: 1px solid var(--line); }
	.b { flex: 1; height: 100%; display: flex; align-items: flex-end; gap: 1px; }
	.b i { flex: 1; display: block; min-height: 0; }
	.one { background: var(--warn); }
	.two { background: var(--ok); }
	.legend { display: flex; gap: 14px; }
	.legend i { display: inline-block; width: 10px; height: 10px; margin-right: 5px; border-radius: 2px; }
	.ev { display: flex; justify-content: space-between; font-size: 14px; padding: 4px 0; border-top: 1px solid var(--line); }
	.mini { align-self: flex-start; min-height: 30px; padding: 2px 10px; }
	.small { font-size: 12px; }
</style>
