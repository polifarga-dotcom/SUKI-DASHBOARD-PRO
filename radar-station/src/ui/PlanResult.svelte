<script lang="ts">
	// Ergebnis von „Route hierhin“: Meldung auf der Karte (letzte Berechnung) bzw. ausklappbar an jeder Auto-Route (route gesetzt)
	import { rt, type Route } from '../chart/routes.svelte';
	import { t } from '../lib/i18n.svelte';
	import { fmtDist } from '../lib/geo';
	import { tools } from '../radar/tools.svelte';
	import { showOnChart } from '../chart/layers.svelte';
	import Icon from './Icon.svelte';
	import type { LatLon } from '../lib/geo';
	// compact: Meldung auf der Karte nach einem Sprung nur mit den Hinweiszeilen, damit die Kartenmitte frei bleibt
	let { compact = false, route }: { compact?: boolean; route?: Route } = $props();
	const plan = $derived(route ? (route.plan ? { ...route.plan, id: route.id } : null) : rt.plan);
	const nPts = $derived(route ? route.pts.length : (rt.list.find((r) => rt.plan && rt.plan !== 'busy' && r.id === rt.plan.id)?.pts.length ?? 0));
	function go(p: LatLon, key: string) {
		rt.planSpot = key;
		tools.cursor = { lat: p.lat, lon: p.lon };
		showOnChart(p.lat, p.lon);
	}
</script>

{#snippet spots(k: string, list: LatLon[] | undefined)}
	{#if plan && plan !== 'busy'}
	{#each (list ?? []) as p, i}<button class="spot" class:on={rt.planSpot === plan.id + k + i} onclick={() => go(p, plan.id + k + i)} title={t('Show this spot on the chart (marked with ×)')}><Icon name="target" size={12} /> {list!.length > 1 ? i + 1 : t('Show')}</button>{/each}
	{/if}
{/snippet}

{#if rt.planErr && !route}
	{@const e = rt.planErr}
	<div class="err"><b>{t('No route found')}:</b> {#if e.leg}{t('leg {k} of {n}', e.leg)} – {/if}{t(e.error, e.p)}</div>
	<div class="muted">{t('Try a smaller minimum depth or clearance, or a destination further out in open water.')}</div>
{:else if plan && plan !== 'busy'}
	{@const p = plan}
	<div>{t('Route calculated: {d}, {n} waypoints, at least {m} m depth and {c} m clearance.', { d: fmtDist(p.lenM), n: nPts, m: p.minDepth, c: p.clearM })}</div>
	{#if !compact}<div class="muted">{t('Depth data: {s}', { s: !p.src.gebco ? 'CM93' : !p.src.cm93 ? t('GEBCO only (coarse, ~450 m)') : `CM93 + GEBCO (${Math.round((p.src.gebco / (p.src.cm93 + p.src.gebco)) * 100)} %)` })}</div>{/if}
	{#if p.warn?.tss}<div class="warn">{t('Crosses a traffic separation scheme ({d}) – cross lanes at right angles, never along or against the traffic flow.', { d: fmtDist(p.warn.tss) })} {@render spots('tss', p.at?.tss)}</div>{/if}
	{#if p.warn?.restricted}<div class="warn">{t('Passes through a restricted, military or dumping area ({d}) – check the chart notes.', { d: fmtDist(p.warn.restricted) })} {@render spots('restricted', p.at?.restricted)}</div>{/if}
	{#if p.warn?.caution}<div class="warn">{t('Passes through a precautionary area ({d}) – watch for crossing ship traffic.', { d: fmtDist(p.warn.caution) })} {@render spots('caution', p.at?.caution)}</div>{/if}
	{#if p.at && p.at.tss.length + p.at.restricted.length + p.at.caution.length > 0}<div><button class="spot" class:on={rt.marks === p.id} aria-pressed={rt.marks === p.id} onclick={() => (rt.marks = rt.marks === p.id ? '' : p.id)} title={t('Mark all these spots on the route line')}><Icon name="flag" size={12} /> {t('Mark all on route')}</button></div>{/if}
	{#if !p.airDraft && !compact}<div class="muted">{t('Bridges and overhead cables not checked – enter the air draft under Setup → Boat.')}</div>{/if}
	{#if (p.snapped.start || p.snapped.end) && !compact}<div class="warn">{t('Start or destination lies in shallow water or too close to land – the first or last leg is not checked.')}</div>{/if}
	{#if !compact}<div class="muted">{t('No tides, no weather – always check the route on the chart.')}</div>{/if}
{/if}

<style>
	.err { color: var(--alarm); }
	.warn { color: var(--warn); }
	.muted { color: var(--muted); }
	.spot { display: inline-flex; align-items: center; gap: 3px; min-height: 0; padding: 1px 6px; margin: 1px 2px; font-size: 0.9em; vertical-align: middle; }
</style>
