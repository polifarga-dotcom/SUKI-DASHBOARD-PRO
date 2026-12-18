<script lang="ts">
	// Ergebnis von „Route hierhin“ (Seitenleiste Routen und Meldung auf der Karte)
	import { rt } from '../chart/routes.svelte';
	import { t } from '../lib/i18n.svelte';
	import { fmtDist } from '../lib/geo';
</script>

{#if rt.planErr}
	{@const e = rt.planErr}
	<div class="err"><b>{t('No route found')}:</b> {#if e.leg}{t('leg {k} of {n}', e.leg)} – {/if}{t(e.error, e.p)}</div>
	<div class="muted">{t('Try a smaller minimum depth or clearance, or a destination further out in open water.')}</div>
{:else if rt.plan && rt.plan !== 'busy'}
	{@const p = rt.plan}
	<div>{t('Route calculated: {d}, {n} waypoints, at least {m} m depth and {c} m clearance.', { d: fmtDist(p.lenM), n: p.n, m: p.minDepth, c: p.clearM })}</div>
	<div class="muted">{t('Depth data: {s}', { s: !p.src.gebco ? 'CM93' : !p.src.cm93 ? t('GEBCO only (coarse, ~450 m)') : `CM93 + GEBCO (${Math.round((p.src.gebco / (p.src.cm93 + p.src.gebco)) * 100)} %)` })}</div>
	{#if p.snapped.start || p.snapped.end}<div class="warn">{t('Start or destination lies in shallow water or too close to land – the first or last leg is not checked.')}</div>{/if}
	<div class="muted">{t('No tides, no weather – always check the route on the chart.')}</div>
{/if}

<style>
	.err { color: var(--alarm); }
	.warn { color: var(--warn); }
	.muted { color: var(--muted); }
</style>
