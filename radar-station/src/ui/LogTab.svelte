<script lang="ts">
	// Log-Tab: Logbuch (Zeitliste) und Fahrten (Reisen mit Karte/Grafik) gleichrangig. Fahrten brauchen Breite → Vollbild.
	import { t } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';
	import Logbook from './Logbook.svelte';
	import LogTrips from './LogTrips.svelte';

	let trips = $state(false);
</script>

<div class="wrap scroll">
	<section class="subtabs">
		<div class="seg">
			<button class:on={!trips} onclick={() => (trips = false)}><Icon name="list" size={14} /> {t('Logbook')}</button>
			<button class:on={trips} onclick={() => (trips = true)}><Icon name="route" size={14} /> {t('Trips')}</button>
		</div>
	</section>
	<Logbook />
</div>
{#if trips}<LogTrips onclose={() => (trips = false)} />{/if}

<style>
	.subtabs { position: sticky; top: 0; z-index: 2; background: var(--panel); padding: 8px 12px; border-bottom: 1px solid var(--line); }
	.subtabs .seg { display: flex; flex-wrap: nowrap; }
	.subtabs .seg button { white-space: nowrap; flex: 1; justify-content: center; }
	.wrap { height: 100%; }
</style>
