<script lang="ts">
	// Gezeiten: Kurve der nächsten 24 h mit Hoch-/Niedrigwasser, Jetzt-Linie und steigend/fallend
	import { tide, tideAt } from '../data/tide.svelte';
	import { dec } from '../lib/geo';
	import { t, isDe } from '../lib/i18n.svelte';
	import { showTz } from '../watch/watch.svelte';
	import { settings } from '../lib/settings.svelte';
	import Icon from './Icon.svelte';

	let now = $state(Date.now());
	$effect(() => {
		const iv = setInterval(() => (now = Date.now()), 60e3);
		return () => clearInterval(iv);
	});
	const W = 300, H = 90, SPAN = 24 * 3600e3;
	const t0 = $derived(now - 2 * 3600e3);
	const pts = $derived((tide.d?.pts ?? []).filter((p) => p.t >= t0 - 3600e3 && p.t <= t0 + SPAN + 3600e3));
	const lo = $derived(Math.min(...pts.map((p) => p.h)));
	const hi = $derived(Math.max(...pts.map((p) => p.h)));
	const x = (tm: number) => ((tm - t0) / SPAN) * W;
	const y = (h: number) => H - 14 - ((h - lo) / Math.max(0.05, hi - lo)) * (H - 28);
	const path = $derived(pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.h).toFixed(1)}`).join(' '));
	const ext = $derived((tide.d?.ext ?? []).filter((e) => e.t > t0 && e.t < t0 + SPAN));
	const next = $derived((tide.d?.ext ?? []).filter((e) => e.t > now).slice(0, 4));
	const cur = $derived(tide.d ? tideAt(tide.d.pts, now) : null);
	const rising = $derived(next[0]?.hi ?? null);
	const hm = (ms: number) => new Date(ms).toLocaleTimeString(isDe() ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: showTz() });
	const wd = (ms: number) => new Date(ms).toLocaleDateString(isDe() ? 'de-DE' : 'en-GB', { weekday: 'short', timeZone: showTz() });
	const today = $derived(wd(now));
	const m = (h: number) => `${dec(h, 2)} m`;
</script>

<!-- Box wie Mond: Kopf mit Wasserstand und Pfeil, Kurve zum Ausklappen (Zustand je Gerät) -->
<details class="card" open={!settings.cardClosed.includes('tide')} ontoggle={(e) => (settings.cardClosed = e.currentTarget.open ? settings.cardClosed.filter((x) => x !== 'tide') : [...new Set([...settings.cardClosed, 'tide'])])}>
	<summary class="ph">
		<b>{t('Tides')}</b>
		{#if cur != null}<span class="num small">{m(cur)} · {rising ? t('rising') : t('falling')}</span>{/if}
		<span class="chev"><Icon name="chevronRight" size={14} /></span>
	</summary>
	{#if !tide.d}
		<div class="muted small">{tide.err ? t('No tide data: {e}', { e: tide.err }) : t('loading…')}</div>
	{:else}
		<svg viewBox="0 0 {W} {H}" class="curve" role="img" aria-label={t('Tide curve, next 24 h')}>
			<path d="{path} L{W} {H} L0 {H} Z" fill="var(--accent)" opacity="0.15" />
			<path d={path} fill="none" stroke="var(--accent)" stroke-width="2" />
			{#each ext as e (e.t)}
				<circle cx={x(e.t)} cy={y(e.h)} r="3" fill="var(--text)" />
				<text x={Math.min(W - 18, Math.max(18, x(e.t)))} y={e.hi ? y(e.h) - 6 : y(e.h) + 13} class="el">{hm(e.t)}</text>
			{/each}
			<line x1={x(now)} x2={x(now)} y1="0" y2={H} stroke="var(--warn)" stroke-width="1.5" />
		</svg>
		<div class="ext">
			{#each next as e (e.t)}
				<div><b>{e.hi ? t('HW') : t('LW')}</b> <span class="num">{wd(e.t) !== today ? wd(e.t) + ' ' : ''}{hm(e.t)}</span> <span class="muted num">{m(e.h)}</span></div>
			{/each}
		</div>
		<div class="muted small">{t('Tidal range next days {r} m. Model sea level (tide + surge, about 8 km grid) – near the coast and in harbours times and heights can differ; use official tables for tight passages.', { r: dec(tide.d.range, 2) })}</div>
	{/if}
</details>

<style>
	.card { margin: 0 10px 12px; padding: 8px 10px; background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; display: flex; flex-direction: column; gap: 6px; }
	.card:not([open]) { gap: 0; }
	.ph { display: flex; align-items: center; gap: 8px; cursor: pointer; list-style: none; min-height: 24px; }
	.ph::-webkit-details-marker { display: none; }
	.ph b { flex: 1; }
	.chev { display: grid; color: var(--muted); transition: transform 0.15s; }
	details[open] .chev { transform: rotate(90deg); }
	.small { font-size: 12px; }
	.curve { width: 100%; height: auto; }
	.el { font-size: 10px; fill: var(--muted); text-anchor: middle; }
	.ext { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 10px; font-size: 13px; }
</style>
