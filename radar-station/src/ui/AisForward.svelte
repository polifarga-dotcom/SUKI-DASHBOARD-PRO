<script lang="ts">
	// AIS-Weiterleitung an MarineTraffic, VesselFinder, AISHub, MyShipTracking: Aus / nur eigene Position / alles
	import { t } from '../lib/i18n.svelte';

	type Mode = 'off' | 'own' | 'all';
	const API = '/tiles/api/aisfwd';
	let mode = $state<Mode | null>(null);
	let err = $state('');
	$effect(() => {
		fetch(API).then((r) => (r.ok ? r.json() : null)).then((j) => (j ? (mode = j.mode) : (err = t('Pi not reachable.')))).catch(() => (err = t('Pi not reachable.')));
	});
	async function set(m: Mode) {
		const r = await fetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: m }) }).catch(() => null);
		if (!r?.ok) return (err = t('Pi not reachable.'));
		err = '';
		mode = m;
	}
	const INFO: Record<Mode, string> = {
		off: 'Nothing is sent to the AIS services.',
		own: 'Only our own position (every 1 min underway, 3 min when slow) and ship data every 6 min – about 0.6 MB per day.',
		all: 'Own position plus all ships received by our AIS radio (Vesper/Cortex) – about 2–20 MB per day depending on traffic, more in busy shipping lanes.'
	};
</script>

<section>
	<b>{t('AIS forwarding')}</b>
	<div class="muted small">{t('Sends AIS to MarineTraffic, VesselFinder, AISHub and MyShipTracking over the internet. Internet AIS from PredictWind is never forwarded. Takes effect within 30 s.')}</div>
	<div class="seg">
		<button class:on={mode === 'off'} disabled={!mode} onclick={() => set('off')}>{t('Off')}</button>
		<button class:on={mode === 'own'} disabled={!mode} onclick={() => set('own')}>{t('Own position only')}</button>
		<button class:on={mode === 'all'} disabled={!mode} onclick={() => set('all')}>{t('Everything')}</button>
	</div>
	{#if mode}<div class="small">{t(INFO[mode])}</div>{/if}
	{#if err}<div class="warn small">{err}</div>{/if}
</section>

<style>
	section { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
	.small { font-size: 12px; }
	.seg { align-self: flex-start; }
	.warn { color: var(--warn); }
</style>
