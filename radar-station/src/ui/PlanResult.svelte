<script lang="ts">
	// Ergebnis von „Route hierhin“ (Seitenleiste Routen und Meldung auf der Karte)
	import { rt } from '../chart/routes.svelte';
	import { t } from '../lib/i18n.svelte';
	import { fmtDist } from '../lib/geo';
	import { tools } from '../radar/tools.svelte';
	import { showOnChart } from '../chart/layers.svelte';
	import Icon from './Icon.svelte';
	import type { LatLon } from '../lib/geo';
	function go(p: LatLon) {
		tools.cursor = { lat: p.lat, lon: p.lon };
		showOnChart(p.lat, p.lon);
		rt.planShow = false; // Meldung liegt sonst genau über der Kartenmitte; Knöpfe bleiben in der Seitenleiste
	}
</script>

{#snippet spots(list: LatLon[] | undefined)}
	{#each (list ?? []) as p, i}<button class="spot" onclick={() => go(p)} title={t('Show this spot on the chart (marked with ×)')}><Icon name="target" size={12} /> {list!.length > 1 ? i + 1 : t('Show')}</button>{/each}
{/snippet}

{#if rt.planErr}
	{@const e = rt.planErr}
	<div class="err"><b>{t('No route found')}:</b> {#if e.leg}{t('leg {k} of {n}', e.leg)} – {/if}{t(e.error, e.p)}</div>
	<div class="muted">{t('Try a smaller minimum depth or clearance, or a destination further out in open water.')}</div>
{:else if rt.plan && rt.plan !== 'busy'}
	{@const p = rt.plan}
	<div>{t('Route calculated: {d}, {n} waypoints, at least {m} m depth and {c} m clearance.', { d: fmtDist(p.lenM), n: p.n, m: p.minDepth, c: p.clearM })}</div>
	<div class="muted">{t('Depth data: {s}', { s: !p.src.gebco ? 'CM93' : !p.src.cm93 ? t('GEBCO only (coarse, ~450 m)') : `CM93 + GEBCO (${Math.round((p.src.gebco / (p.src.cm93 + p.src.gebco)) * 100)} %)` })}</div>
	{#if p.warn?.tss}<div class="warn">{t('Crosses a traffic separation scheme ({d}) – cross lanes at right angles, never along or against the traffic flow.', { d: fmtDist(p.warn.tss) })} {@render spots(p.at?.tss)}</div>{/if}
	{#if p.warn?.restricted}<div class="warn">{t('Passes through a restricted, military or dumping area ({d}) – check the chart notes.', { d: fmtDist(p.warn.restricted) })} {@render spots(p.at?.restricted)}</div>{/if}
	{#if p.warn?.caution}<div class="warn">{t('Passes through a precautionary area ({d}) – watch for crossing ship traffic.', { d: fmtDist(p.warn.caution) })} {@render spots(p.at?.caution)}</div>{/if}
	{#if !p.airDraft}<div class="muted">{t('Bridges and overhead cables not checked – set the air draft under Routes.')}</div>{/if}
	{#if p.snapped.start || p.snapped.end}<div class="warn">{t('Start or destination lies in shallow water or too close to land – the first or last leg is not checked.')}</div>{/if}
	<div class="muted">{t('No tides, no weather – always check the route on the chart.')}</div>
{/if}

<style>
	.err { color: var(--alarm); }
	.warn { color: var(--warn); }
	.muted { color: var(--muted); }
	.spot { display: inline-flex; align-items: center; gap: 3px; min-height: 0; padding: 1px 6px; margin: 1px 2px; font-size: 0.9em; vertical-align: middle; }
</style>
