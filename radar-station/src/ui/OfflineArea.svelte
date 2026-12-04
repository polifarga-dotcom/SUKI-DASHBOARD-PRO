<script lang="ts">
	// Offline-Revier: Kacheln des letzten Kartenausschnitts auf den Pi laden; Kachel-Speicher je Anbieter leeren.
	import { onMount } from 'svelte';
	import { providers, provider, prefetchEstimate, prefetchStart, prefetchJobs, prefetchCancel, cacheInfo, cacheClear, type PrefetchJob } from '../chart/layers.svelte';
	import { tools } from '../radar/tools.svelte';
	import { t } from '../lib/i18n.svelte';
	import { dec } from '../lib/geo';

	let pfProvider = $state('eox');
	let pfZmin = $state(10);
	let pfZmax = $state(15);
	let estimate = $state<null | { total: number; estMB: number; limit: number; error?: string }>(null);
	let jobs = $state<PrefetchJob[]>([]);
	let cache = $state<Record<string, { bytes: number; files: number }>>({});
	const prefetchable = $derived(providers.list.filter((p) => p.prefetch && p.mode === 'cache' && (!p.needsKey || p.keySet)));
	const mb = (b: number) => `${dec(b / 1048576, 1)} MB`;
	// Größe des Ausschnitts in sm (Breite × Höhe)
	const area = $derived.by(() => {
		const b = tools.viewBBox;
		if (!b) return null;
		const w = (b[2] - b[0]) * 60 * Math.cos((((b[1] + b[3]) / 2) * Math.PI) / 180);
		return `${dec(w, w < 10 ? 1 : 0)} × ${dec((b[3] - b[1]) * 60, w < 10 ? 1 : 0)} sm`;
	});

	async function refreshJobs() {
		const j = await prefetchJobs();
		if (Array.isArray(j)) jobs = j;
		const c = await cacheInfo();
		if (!c.error) cache = c;
	}
	async function estimateArea() {
		estimate = null;
		if (!tools.viewBBox) return;
		estimate = await prefetchEstimate(pfProvider, tools.viewBBox, pfZmin, pfZmax);
	}
	async function startArea() {
		if (!tools.viewBBox) return;
		const r = await prefetchStart(pfProvider, tools.viewBBox, pfZmin, pfZmax);
		if (r.error) estimate = { total: 0, estMB: 0, limit: 0, error: r.error };
		refreshJobs();
	}
	onMount(() => {
		refreshJobs();
		const iv = setInterval(() => jobs.some((j) => j.state === 'running') && refreshJobs(), 2000);
		return () => clearInterval(iv);
	});
</script>

<section>
	<b>{t('Offline area')}</b>
	<div class="muted small">{t('Every tile you view from these providers is stored on the Pi automatically, also when zooming into other areas (up to 10 GB; tiles not viewed for the longest time are removed first). Providers marked online only (Esri, Google, Mapbox, Stadia, CARTO, MapTiler) must not be stored by their terms.')}</div>
	<div class="muted small">{t('Downloads the visible area to the Pi so it works without internet. Only providers whose terms allow it.')}</div>
	<div class="small">{area ? t('Area: the chart view before Setup was opened, approx. {a}. To change it, close Setup, move or zoom the chart and come back.', { a: area }) : t('No chart view yet – show the chart once, then come back.')}</div>
	<label class="ctl"><span>{t('Provider')}</span>
		<select bind:value={pfProvider} onchange={() => (estimate = null)}>
			{#each prefetchable as p}<option value={p.id}>{p.name}</option>{/each}
		</select>
	</label>
	<div class="two">
		<label class="ctl"><span>{t('Zoom from')}</span><input type="number" min="1" max="20" bind:value={pfZmin} onchange={() => (estimate = null)} /></label>
		<label class="ctl"><span>{t('Zoom to')}</span><input type="number" min="1" max="20" bind:value={pfZmax} onchange={() => (estimate = null)} /></label>
	</div>
	<div class="muted small">{t('Zoom 13 ≈ 3 nm range, 16 ≈ 1/4 nm.')}</div>
	<div class="row">
		<button class="mini" onclick={estimateArea} disabled={!tools.viewBBox}>{t('Estimate')}</button>
		{#if estimate && !estimate.error && estimate.total <= estimate.limit}<button class="mini on" onclick={startArea}>{t('Download {n} tiles', { n: estimate.total })}</button>{/if}
	</div>
	{#if estimate}
		{#if estimate.error}<div class="err small">{t(estimate.error)}</div>
		{:else}<div class="small num">{t('{n} tiles, approx. {m} MB', { n: estimate.total, m: estimate.estMB })}{estimate.total > estimate.limit ? ' – ' + t('too many, zoom in or reduce zoom levels') : ''}</div>{/if}
	{/if}
	{#each jobs as j (j.id)}
		<div class="job small num">
			<span>{provider(j.provider)?.name ?? j.provider} · z{j.zmin}–{j.zmax}</span>
			<progress max={j.total} value={j.done}></progress>
			<span>{j.done}/{j.total}{j.failed ? ` · ${j.failed} ${t('failed')}` : ''}</span>
			{#if j.state === 'running'}<button class="mini" onclick={() => prefetchCancel(j.id).then(refreshJobs)}>{t('Cancel')}</button>{:else}<span class="muted">{t(j.state)}</span>{/if}
		</div>
	{/each}
	<div class="cache small num">
		{#each Object.entries(cache) as [id, c]}
			{#if c.files}
				<div class="row"><span>{provider(id)?.name ?? id}: {mb(c.bytes)} ({c.files})</span><button class="mini" onclick={() => cacheClear(id).then(refreshJobs)}>{t('Clear')}</button></div>
			{/if}
		{/each}
	</div>
</section>

<style>
	section { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
	.small { font-size: 12px; }
	.err { color: var(--alarm); }
	.ctl { display: flex; flex-direction: column; gap: 3px; font-size: 13px; }
	.two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
	.row { display: flex; gap: 6px; align-items: center; justify-content: space-between; }
	input[type='number'] { font: inherit; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 5px 8px; min-height: 32px; width: 100%; }
	.mini { min-height: 28px; padding: 2px 8px; font-size: 12px; }
	.job { display: grid; grid-template-columns: 1fr; gap: 2px; }
	.job progress { width: 100%; accent-color: var(--accent); }
	.cache { display: flex; flex-direction: column; gap: 4px; }
</style>
