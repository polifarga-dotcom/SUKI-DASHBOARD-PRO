<script lang="ts">
	// Flagge des Flaggenstaats aus der MMSI (SVG aus public/flags); nichts bei unbekannter MID oder SART/MOB/EPIRB
	import { countryOf, flagOf } from '../lib/ais';
	import { t } from '../lib/i18n.svelte';

	let { mmsi }: { mmsi: string | null | undefined } = $props();
	const iso = $derived(flagOf(mmsi));
</script>

{#if iso}<img class="flag" src="{import.meta.env.BASE_URL}flags/{iso}.svg" alt="" title={countryOf(mmsi, t)} width="18" height="12" />{/if}

<style>
	.flag { flex: none; width: 18px; height: 12px; border-radius: 2px; box-shadow: 0 0 0 1px var(--line); vertical-align: middle; margin-right: 6px; }
</style>
