<script lang="ts">
	// Aktive Navigation: Ziel, Peilung/Distanz, Kursversatz, VMG, ETA; Wegpunkt vor/zurück, beenden
	import { onMount } from 'svelte';
	import { nav, navNow, navSkip, navStop } from '../chart/nav.svelte';
	import { settings } from '../lib/settings.svelte';
	import { fmtDist, fmtDeg, fmtSpeed, NM } from '../lib/geo';
	import { t, isDe } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';

	let tick = $state(0);
	onMount(() => {
		const iv = setInterval(() => tick++, 1000);
		return () => clearInterval(iv);
	});
	const n = $derived.by(() => {
		tick;
		nav.route;
		nav.leg;
		nav.goto;
		return navNow();
	});
	const eta = (m: number, v: number | null) => {
		if (v == null || v < 0.15) return '—'; // < 0,3 kn Richtung Ziel: keine sinnvolle Ankunftszeit
		const ms = (m / v) * 1000;
		if (ms > 30 * 86400e3) return '—';
		return new Date(Date.now() + ms).toLocaleString(isDe() ? 'de-DE' : 'en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
	};
	let opts = $state(false);
</script>

{#if nav.route || nav.goto}
	<section class="navc">
		<div class="hd">
			<Icon name="route" size={16} />
			<b>{n ? n.name : t('Navigation')}</b>
			{#if n?.route}<span class="muted small">{n.route.name} · {n.idx + 1}/{n.total}</span>{/if}
			<button class="mini right" onclick={navStop}><Icon name="x" size={14} /> {t('Stop')}</button>
		</div>
		{#if n}
			<div class="grid num">
				<span>BTW</span><b>{fmtDeg(n.c.btw)}T</b>
				<span>DTW</span><b>{fmtDist(n.c.dtw)}</b>
				<span>XTE</span><b class:warn={n.c.xte != null && Math.abs(n.c.xte) > settings.navXte}>{n.c.xte == null ? '—' : `${fmtDist(Math.abs(n.c.xte))} ${n.c.xte > 0 ? t('stbd') : t('port')}`}</b>
				<span>VMG</span><b>{fmtSpeed(n.c.vmg)}</b>
				<span>ETA WP</span><b>{eta(n.c.dtw, n.c.vmg)}</b>
				{#if n.route}<span>{t('Remaining')}</span><b>{fmtDist(n.c.remain)}</b><span>ETA {t('end')}</span><b>{eta(n.c.remain, n.c.vmg)}</b>{/if}
			</div>
			{#if n.c.xte != null && Math.abs(n.c.xte) > settings.navXte}<div class="small warn">{t(n.c.xte > 0 ? 'Steer to port back to the line – or restart the navigation from here.' : 'Steer to starboard back to the line – or restart the navigation from here.')}</div>{/if}
		{:else}
			<div class="muted small">{t('Waiting for position …')}</div>
		{/if}
		<div class="btns">
			{#if n?.route}
				<button class="mini" onclick={() => navSkip(-1)} disabled={n.idx <= 1}>◀ {t('Previous WP')}</button>
				<button class="mini" onclick={() => navSkip(1)} disabled={n.last}>{t('Next WP')} ▶</button>
			{/if}
			<button class="mini" class:on={opts} onclick={() => (opts = !opts)} aria-expanded={opts}><Icon name="gear" size={14} /> {t('Limits')}</button>
		</div>
		{#if opts}
			<label class="ctl"><span>{t('Arrival radius')} <b class="num">{fmtDist(settings.navArrive)}</b></span><input type="range" min={0.02 * NM} max={0.5 * NM} step={0.01 * NM} bind:value={settings.navArrive} /></label>
			<label class="ctl"><span>{t('Cross-track alarm')} <b class="num">{fmtDist(settings.navXte)}</b></span><input type="range" min={0.05 * NM} max={2 * NM} step={0.05 * NM} bind:value={settings.navXte} /></label>
			<div class="muted small">{t('Display and alarms only – nothing is sent to the autopilot.')}</div>
		{/if}
	</section>
{/if}

<style>
	.navc { border: 2px solid var(--accent); border-radius: 10px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
	.hd { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.right { margin-left: auto; }
	.grid { display: grid; grid-template-columns: auto 1fr auto 1fr; gap: 3px 10px; font-size: 13px; }
	.grid span { color: var(--muted); }
	.warn { color: var(--warn); }
	.btns { display: flex; gap: 6px; flex-wrap: wrap; }
	.ctl { display: flex; flex-direction: column; gap: 3px; font-size: 13px; }
</style>
