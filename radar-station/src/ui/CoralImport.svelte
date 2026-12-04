<script lang="ts">
	// Allen-Coral-Atlas-GeoJSON auf den Pi laden bzw. löschen; die Ebene selbst schaltet man unter Ebenen.
	import { onMount } from 'svelte';
	import { coralState, uploadCoral, deleteCoral } from '../chart/coralLayer';
	import { chartCfg } from '../chart/layers.svelte';
	import { t } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';

	let msg = $state('');
	// coralState ist kein $state – nach Änderungen neu zeichnen
	let version = $state(0);
	onMount(() => {
		const iv = setInterval(() => version++, 2000);
		return () => clearInterval(iv);
	});
	async function importCoral(e: Event) {
		const input = e.target as HTMLInputElement;
		const f = input.files?.[0];
		if (!f) return;
		const n = f.name.replace(/\.(geo)?json$/i, '').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 40) || 'reef';
		msg = t('Uploading…');
		const r = await uploadCoral(n, f);
		msg = r.ok ? t('{n} areas imported.', { n: r.features ?? 0 }) : t('Import failed: {e}', { e: r.error ?? '' });
		input.value = '';
		chartCfg.rev++;
	}
	async function removeCoral(n: string) {
		await deleteCoral(n);
		chartCfg.rev++;
		version++;
	}
</script>

<section>
	<b>Allen Coral Atlas</b>
	<div class="muted small">{t('Download Geomorphic and/or Benthic maps as GeoJSON for your area on allencoralatlas.org (free account), then import them here.')}</div>
	<label class="filebtn"><Icon name="plus" size={14} /> {t('Import GeoJSON')}<input type="file" accept=".geojson,.json,application/geo+json" onchange={importCoral} /></label>
	{#if msg}<div class="small">{msg}</div>{/if}
	{#key version}
		{#each coralState.files as f}
			<div class="row small"><span>{f}</span><button class="mini" onclick={() => removeCoral(f)} aria-label={t('Delete')}><Icon name="trash" size={14} /></button></div>
		{/each}
	{/key}
</section>

<style>
	section { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
	.small { font-size: 12px; }
	.row { display: flex; gap: 6px; align-items: center; justify-content: space-between; }
	.mini { min-height: 28px; padding: 2px 8px; font-size: 12px; }
	.filebtn { display: inline-flex; gap: 6px; align-items: center; align-self: flex-start; background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; cursor: pointer; font-size: 13px; }
	.filebtn input { display: none; }
</style>
