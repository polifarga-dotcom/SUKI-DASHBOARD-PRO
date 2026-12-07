<script lang="ts">
	// Fusion-Radio (NMEA 2000) über das SignalK-Plugin signalk-fusion-stereo
	import { onMount } from 'svelte';
	import { fusion, loadFusion, fusionCmd, requestFusionAuth } from '../data/fusion.svelte';
	import { t } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';

	onMount(() => {
		loadFusion();
		const iv = setInterval(loadFusion, 2000);
		return () => clearInterval(iv);
	});
	const r = $derived(fusion.radio);
	const can = $derived(fusion.auth === 'ok');
	const mmss = (s: number | null) => (s == null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);
	// Lautstärke: beim Ziehen nur anzeigen, beim Loslassen senden (ein Befehl statt vieler)
	let drag: Record<string, number> = $state({});
	function setVol(zone: string, v: number) {
		drag[zone] = v;
		fusionCmd('volume', v, zone).then(() => setTimeout(() => delete drag[zone], 1500));
	}
</script>

<div class="wrap">
	{#if !can}
		<section class="auth">
			<b>{t('Control needs approval in SignalK')}</b>
			{#if fusion.auth === 'pending'}
				<p class="muted small">{t('Approve the request "SUKI app – Fusion radio" in the SignalK admin under Security → Access Requests, with read/write permission.')}</p>
			{:else}
				<p class="muted small">{fusion.auth === 'denied' ? t('The request was denied in SignalK.') : t('The app reads the radio without login. To control it, the Pi asks SignalK once for write access.')}</p>
				<button onclick={requestFusionAuth}>{t('Request access')}</button>
			{/if}
		</section>
	{/if}

	{#if !fusion.loaded}
		<p class="muted pad">…</p>
	{:else if !r}
		<p class="muted pad">{t('No data from the Fusion radio. It is switched off or not on NMEA 2000.')}</p>
		{#if can}<button class="power" onclick={() => fusionCmd('power', true)}><Icon name="power" /> {t('Switch on')}</button>{/if}
	{:else}
		<div class="head">
			<span class="pill" class:ok={r.on}>{r.on ? t('On') : t('Off')}</span>
			<button class="power" disabled={!can} onclick={() => fusionCmd('power', !r.on)}><Icon name="power" /> {r.on ? t('Switch off') : t('Switch on')}</button>
		</div>

		{#if r.on}
			{#if r.sources.length}
				<div class="sources">
					{#each r.sources as s (s.id)}
						<button class:on={r.source === s.id} disabled={!can} onclick={() => fusionCmd('source', s.id)}>{s.name}</button>
					{/each}
				</div>
			{/if}

			<section class="now">
				{#if r.track?.name}
					<div class="title">{r.track.name}</div>
					<div class="muted">{[r.track.artist, r.track.album].filter(Boolean).join(' · ')}</div>
					{#if r.track.length}<div class="muted small num">{mmss(r.track.elapsed)} / {mmss(r.track.length)}</div>{/if}
				{:else if r.station || r.freq}
					<div class="title">{r.station || '—'}</div>
					{#if r.freq}<div class="muted num">{r.freq} {r.freq > 200 ? 'kHz' : 'MHz'}</div>{/if}
				{:else}
					<div class="muted">{r.sources.find((s) => s.id === r.source)?.name ?? '—'}</div>
				{/if}
			</section>

			<div class="transport">
				<button disabled={!can} onclick={() => fusionCmd('prev')} aria-label={t('Previous')}><Icon name="prev" size={22} /></button>
				<button disabled={!can} onclick={() => fusionCmd('playPause')} aria-label={t('Play / pause')}><Icon name={r.playing === 'Playing' ? 'pause' : 'play'} size={22} /></button>
				<button disabled={!can} onclick={() => fusionCmd('next')} aria-label={t('Next')}><Icon name="next" size={22} /></button>
				{#if r.zones.length}
					{@const muted = !!r.zones[0].muted}
					<button class:on={muted} disabled={!can} onclick={() => fusionCmd('mute', !muted)} aria-label={muted ? t('Unmute') : t('Mute')}><Icon name={muted ? 'volumeOff' : 'volume'} size={22} /></button>
				{/if}
			</div>

			{#each r.zones as z (z.id)}
				{@const v = drag[z.id] ?? z.vol ?? 0}
				<label class="ctl"><span>{z.name || t('Zone {n}', { n: z.id.slice(4) })} <b class="num">{v}</b></span>
					<input type="range" min="0" max="24" step="1" value={v} disabled={!can} onchange={(e) => setVol(z.id, Number(e.currentTarget.value))} oninput={(e) => (drag[z.id] = Number(e.currentTarget.value))} />
				</label>
			{/each}
		{/if}
		{#if fusion.err}<p class="err small">{t(fusion.err)}</p>{/if}
	{/if}
</div>

<style>
	.wrap { padding: 12px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; height: 100%; box-sizing: border-box; }
	.pad { padding: 4px 0; }
	.small { font-size: 12px; }
	.auth { padding: 10px; border: 1px solid var(--warn); border-radius: 8px; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
	.auth p { margin: 0; }
	.head { display: flex; justify-content: space-between; align-items: center; }
	.power { display: inline-flex; gap: 6px; align-items: center; }
	.sources { display: flex; flex-wrap: wrap; gap: 6px; }
	.sources button { min-height: 34px; padding: 4px 10px; }
	.sources button.on, .transport button.on { color: var(--accent); border-color: var(--accent); }
	.now { padding: 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--panel-2); min-height: 52px; }
	.title { font-size: 17px; font-weight: 700; overflow-wrap: anywhere; }
	.transport { display: flex; gap: 8px; }
	.transport button { flex: 1; min-height: 46px; }
	.err { color: var(--alarm); margin: 0; }
</style>
