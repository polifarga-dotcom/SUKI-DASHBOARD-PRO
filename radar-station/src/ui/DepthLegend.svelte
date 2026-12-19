<script lang="ts">
	// Legenden der eingeschalteten Tiefenebenen, unten links auf der Karte, auf-/zuklappbar
	import { chartCfg, provider } from '../chart/layers.svelte';
	import { DEPTH_LEGENDS } from '../chart/depthLegend';
	import { settings } from '../lib/settings.svelte';
	import { t } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';

	const list = $derived(chartCfg.layers.filter((l) => l.on && DEPTH_LEGENDS[l.id] && provider(l.id)).map((l) => ({ id: l.id, name: provider(l.id)!.name, ...DEPTH_LEGENDS[l.id] })));
</script>

{#if list.length}
	<div class="leg">
		<button class="head plain" onclick={() => (settings.depthLegend = !settings.depthLegend)} aria-expanded={settings.depthLegend}>
			<span class="chev" class:open={settings.depthLegend}><Icon name="chevronRight" size={12} /></span>
			{t('Depth legend')}
		</button>
		{#if settings.depthLegend}
			{#each list as l (l.id)}
				<div class="item">
					<b>{l.name}</b>
					{#if l.swatches}<div class="sw">{#each l.swatches as [c, txt]}<span><i style="background:{c}"></i>{t(txt)}</span>{/each}</div>{/if}
					{#if l.img}<img src="/tiles/api/legend/{l.id}" alt={t('Legend of {n}', { n: l.name })} />{/if}
					{#if l.note}<div class="note">{t(l.note)}</div>{/if}
				</div>
			{/each}
		{/if}
	</div>
{/if}

<style>
	.leg { max-width: 260px; max-height: 45vh; overflow-y: auto; background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px 6px; margin-top: 4px; font-size: 12px; color: var(--text); text-align: left; }
	.head { display: flex; gap: 4px; align-items: center; font-weight: 600; padding: 2px 0; background: none; border: 0; color: inherit; }
	.chev { display: inline-flex; transition: transform 0.15s; }
	.chev.open { transform: rotate(90deg); }
	.item { margin-top: 6px; }
	.sw { display: flex; flex-wrap: wrap; gap: 2px 8px; margin-top: 2px; }
	.sw span { white-space: nowrap; }
	.sw i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; border: 1px solid #555; margin-right: 3px; vertical-align: -1px; }
	img { display: block; max-width: 100%; max-height: 160px; margin-top: 2px; background: #fff; border-radius: 3px; }
	.note { color: var(--muted); margin-top: 2px; }
</style>
