<script lang="ts">
	// Steuer-Fadenkreuz: roter Punkt = Zielkurs (bester TWA aus der Polare bzw. Peilung zum aktiven Wegpunkt),
	// Punkt im Fadenkreuz halten; blaue Linie = Fahrt/Sollfahrt vom unteren Rand (0) bis zum Horizont (Soll erreicht).
	// big: oberste Ebene über dem ganzen Bild, Deckkraft 100 % = deckt alles ab (Klicks gehen trotzdem an die Karte), sonst Box im Instrumente-Tab.
	import { onMount } from 'svelte';
	import { own } from '../data/signalk.svelte';
	import { boat } from '../data/boat.svelte';
	import { settings } from '../lib/settings.svelte';
	import { steerTarget } from '../lib/steercross';
	import { D2R, KN, gcBearing } from '../lib/geo';
	import { readWind, type Wind } from '../lib/instruments';
	import { navNow } from '../chart/nav.svelte';
	import { t } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';

	let { big = false }: { big?: boolean } = $props();

	let w: Wind = $state(readWind());
	let brg: number | null = $state(null);
	let tick = $state(0);
	onMount(() => {
		const iv = setInterval(() => {
			w = readWind();
			tick++; // own ist nicht reaktiv: Kurs/Fahrt im gleichen Takt neu lesen
			const n = navNow();
			brg = n && own.pos ? gcBearing(own.pos, n.to) : null;
		}, 500);
		return () => clearInterval(iv);
	});
	const sk = $derived.by(() => {
		tick;
		return { bow: own.hdg ?? own.cog, stw: own.stw, sog: own.sog };
	});
	const bow = $derived(sk.bow);
	const speed = $derived(sk.stw ?? sk.sog);
	const r = $derived(
		bow == null || (w.twa == null && brg == null) ? null : steerTarget({ hdg: bow, twa: w.twa, tws: w.tws, speed, polar: boat.polar, brg, fallback: { up: settings.tackTwa, down: settings.gybeTwa } })
	);
	// ±40° Abweichung = ±45 % der Breite, darüber am Rand
	const dotX = $derived(r?.off == null ? null : 50 + Math.max(-1, Math.min(1, r.off / D2R / 40)) * 45);
	const lineY = $derived(r?.ratio == null ? null : 100 - r.ratio * 50);
	const MODES = { up: 'Upwind', down: 'Downwind', reach: 'Reaching', wpt: 'Waypoint' } as const;
	const kn = (v: number | null) => (v == null ? '—' : v.toFixed(1));
	// Größen wie im Vorbild: Kreis und Punkt gleich groß, Radius ≈ 10 % der Breite bzw. 15 % der Höhe
	let cw = $state(300), ch = $state(170);
	const R0 = $derived(Math.max(16, Math.min(cw * 0.1, ch * 0.15)));
	const SW = $derived(Math.max(3, R0 * 0.09));
</script>

<div class="sc" class:big style:opacity={big ? settings.steerCrossOpacity : null} style:--r0="{R0}px">
	<div class="pic" bind:clientWidth={cw} bind:clientHeight={ch}>
	<svg role="img" aria-label={t('Steering crosshair')}>
		<rect width="100%" height="50%" fill="var(--panel-2)" />
		<rect y="50%" width="100%" height="50%" fill="color-mix(in srgb, var(--accent) 25%, var(--panel-2))" />
		<line x1="0" x2="100%" y1="50%" y2="50%" stroke="var(--hud-strong)" stroke-opacity="0.6" />
		{#if lineY != null}<line x1="0" x2="100%" y1="{lineY}%" y2="{lineY}%" stroke="var(--accent)" stroke-width={SW * 1.3} />{/if}
		{#if dotX != null}<circle cx="{dotX}%" cy="50%" r={R0} fill="var(--alarm)" stroke="#000" stroke-width={SW * 0.5} />{/if}
		<svg x="50%" y="50%" overflow="visible">
			<!-- dunkle Kontur unter dem weißen Kreuz, wie im Vorbild -->
			{#each [{ c: '#000', w: SW * 1.8 }, { c: 'var(--hud-strong)', w: SW }] as g}
				<g stroke={g.c} stroke-width={g.w} fill="none" stroke-linecap="round">
					<circle r={R0} />
					<path d="M0 {-R0 * 1.8}V{-R0}M0 {R0}V{R0 * 1.8}M{-R0 * 1.8} 0H{-R0}M{R0} 0H{R0 * 1.8}" />
				</g>
			{/each}
		</svg>
	</svg>
	</div>
	<div class="txt">
		{#if r}
			<div class="info">
				<span>
					{#if r.mode === 'wpt'}<Icon name="flag" size={13} />{/if}
					{t(MODES[r.mode])}{r.targetTwa != null ? ` · TWA ${r.targetTwa}°` : ''}{r.off != null && r.mode !== 'reach' ? ` · ${Math.round(r.off / D2R)}°` : ''}
				</span>
				<span class="num">{sk.stw != null ? 'STW' : 'SOG'} {kn(speed == null ? null : speed / KN)} / {kn(r.targetBsp)} kn</span>
			</div>
			{#if sk.stw == null && sk.sog != null}<div class="muted small">{t('No STW – speed from SOG')}</div>{/if}
			{#if !boat.polar}<div class="muted small">{t('No polar – no target speed')}</div>{/if}
		{:else}
			<div class="muted small">{t('No heading or wind data')}</div>
		{/if}
	</div>
</div>

<style>
	.sc { padding: 6px 10px 2px; }
	svg { display: block; width: 100%; aspect-ratio: 300 / 170; border-radius: 10px; }
	.info { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; padding-top: 4px; }
	.info span { display: inline-flex; gap: 4px; align-items: center; }
	.small { font-size: 12px; }
	/* Ebene: ganzes Bild, Klicks gehen an Karte/Radar durch */
	.big { position: absolute; inset: 0; padding: 0; pointer-events: none; z-index: 29; } /* über Karte, Radar, Karten-Boxen und Leisten; Alarme, Seitenleiste und Menüs bleiben darüber */
	.big .pic, .big svg { height: 100%; aspect-ratio: auto; border-radius: 0; }
	.big .txt { position: absolute; top: calc(50% + 2 * var(--r0)); left: 50%; transform: translateX(-50%); padding: 4px 10px; border-radius: 8px; background: color-mix(in srgb, var(--panel) 80%, transparent); }
	.big .info { gap: 16px; font-size: 15px; padding: 0; }
	.big .small { text-align: center; }
</style>
