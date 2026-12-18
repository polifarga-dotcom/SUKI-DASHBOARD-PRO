<script lang="ts">
	// Kartenleiste wie in OpenCPN („Piano“): ein farbiger Balken je Offline-Karte (CM93, eigene MBTiles), die den sichtbaren
	// Ausschnitt abdeckt, links kleiner Maßstab → rechts großer. Tippen zeigt nur diese Karte, nochmal Tippen blendet sie aus.
	// Viele Karten: gleich breite Balken in gleichmäßig gefüllten Zeilen (höchstens 3); voller Name als Tooltip.
	// Je Bild eine Leiste: set 0 schaltet die Karten von Bild A, set 1 die von Bild B (Karten-Split).
	import { providers, chartCfg, type ProviderInfo } from '../chart/layers.svelte';
	import { t } from '../lib/i18n.svelte';

	let { set = 0, bbox = null }: { set?: number; bbox?: [number, number, number, number] | null } = $props();

	let el: HTMLDivElement | undefined = $state();
	let h = $state(0);
	let w = $state(0);
	// Offline-Karten und Online-Seekarten (LINZ) mit bekannter Abdeckung
	const offline = (p: ProviderInfo) => p.id === 'cm93' || p.id.startsWith('u_') || !!p.chart;
	const inView = (p: ProviderInfo) => {
		const v = bbox, b = p.bounds;
		if (!v || !b) return true;
		const lon = (w: number, e: number) => b[0] <= e && b[2] >= w;
		return b[1] <= v[3] && b[3] >= v[1] && (b[0] <= b[2] ? lon(v[0], v[2]) : b[0] <= v[2] || b[2] >= v[0]); // W > O: über die Datumsgrenze
	};
	// welche Karten im Ausschnitt wirklich Kacheln/Zellen haben, fragt der Pi (bounds sind oft nur ein grobes Rechteck)
	let avail = $state<string[] | null>(null);
	let lastQ = '';
	$effect(() => {
		const v = bbox;
		if (!v || !providers.list.some(offline)) return;
		const z = Math.max(0, Math.round(Math.log2((360 / Math.max(1e-6, v[2] - v[0])) * (innerWidth / 256))));
		// Karten-IDs mit im Schlüssel: nach Verschieben/Umbenennen (neue ID) neu fragen, auch ohne Kartenbewegung
		const ids = providers.list.filter(offline).map((p) => p.id).join();
		const q = `bbox=${v.map((x) => x.toFixed(3)).join(',')}&z=${z}`;
		if (q + ids === lastQ) return;
		const key = (lastQ = q + ids);
		fetch(`/tiles/api/charts/inview?${q}`, { cache: 'no-store' })
			.then((r) => (r.ok ? r.json() : null))
			.then((j) => key === lastQ && (avail = j?.ids ?? null))
			.catch(() => {});
	});
	const list = $derived(providers.list.filter((p) => offline(p) && (avail ? avail.includes(p.id) : inView(p))).sort((a, b) => a.maxNativeZoom - b.maxNativeZoom || a.name.localeCompare(b.name)));
	// so wenige Zeilen wie möglich (Balken ≥ 72 px, höchstens 3), Karten gleichmäßig verteilt (7 → 3·2·2, nie ein Balken allein)
	// Touch: breitere Balken (Finger), sonst 72 px
	const MIN_W = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches ? 88 : 72;
	const nRows = $derived(Math.min(3, Math.max(1, Math.ceil(list.length / Math.max(1, Math.floor((w + 2) / (MIN_W + 2)))))));
	const rows = $derived.by(() => {
		const base = Math.floor(list.length / nRows), extra = list.length % nRows;
		let i = 0;
		return Array.from({ length: nRows }, (_, r) => list.slice(i, (i += base + (r < extra ? 1 : 0))));
	});
	const isOn = (id: string) => (set === 1 ? chartCfg.b.on.includes(id) : !!chartCfg.layers.find((l) => l.id === id)?.on);
	// Kurzname im Balken: Zoom-Angabe aus SAS.Planet-Namen weg („Canarias-CMap-Z10-17“ → „Canarias-CMap“)
	const short = (n: string) => n.replace(/[-_ .]*z\d+(-z?\d+)?$/i, '') || n;
	// Platz für die Leiste (eine oder mehrere Zeilen): Wetter-Zeitleiste und Quellenangabe rücken nach oben
	$effect(() => el?.parentElement?.style.setProperty('--piano', list.length ? `${h + 4}px` : '0px'));
	$effect(() => () => el?.parentElement?.style.removeProperty('--piano'));

	let tip = $state<{ text: string; x: number } | null>(null);
	let tipTimer = 0;
	function showTip(p: ProviderInfo, e: Event, ms = 0) {
		const k = (e.currentTarget as HTMLElement).getBoundingClientRect(), b = el!.getBoundingClientRect();
		tip = { text: `${p.name}${p.resolution ? ' · ' + t(p.resolution) : ''}`, x: Math.max(Math.min(140, b.width / 2), Math.min(b.width - 140, k.left + k.width / 2 - b.left)) }; // am Rand nicht abschneiden
		clearTimeout(tipTimer);
		if (ms) tipTimer = setTimeout(() => (tip = null), ms);
	}

	function pick(p: ProviderInfo, e: Event) {
		const on = isOn(p.id);
		const isOff = (id: string) => id === 'cm93' || id.startsWith('u_') || !!providers.list.find((x) => x.id === id)?.chart;
		if (set === 1) chartCfg.b.on = [...chartCfg.b.on.filter((id) => !isOff(id)), ...(on ? [] : [p.id])];
		else for (const l of chartCfg.layers) if (isOff(l.id)) l.on = !on && l.id === p.id;
		showTip(p, e, 2500); // auf Touch-Geräten gibt es kein Hover: Name nach dem Tippen kurz zeigen
	}
</script>

<div class="piano" bind:this={el} bind:clientHeight={h} bind:clientWidth={w} hidden={!list.length} onpointerdown={(e) => e.stopPropagation()} onwheel={(e) => e.stopPropagation()} role="toolbar" tabindex="-1" aria-label={t('Offline charts in view')}>
	<!-- seitlich wischbar, wenn selbst 3 Zeilen nicht reichen (Balken werden nie schmaler als MIN_W) -->
	<div class="pscroll" style="--minw:{MIN_W}px">
	{#each rows as row}
	<div class="prow">
	{#each row as p (p.id)}
		<button
			class="key"
			class:cm93={p.id === 'cm93'}
			class:on={isOn(p.id)}
			aria-label="{p.name}{p.resolution ? ' · ' + t(p.resolution) : ''}"
			aria-pressed={isOn(p.id)}
			onpointerenter={(e) => e.pointerType === 'mouse' && showTip(p, e)}
			onpointerleave={(e) => e.pointerType === 'mouse' && (tip = null)}
			onclick={(e) => pick(p, e)}>{short(p.name)}</button
		>
	{/each}
	</div>
	{/each}
	</div>
	{#if tip}<div class="tip" style="left:{tip.x}px" role="tooltip">{tip.text}</div>{/if}
</div>

<style>
	.piano {
		position: absolute;
		left: 50%;
		bottom: 2px;
		transform: translateX(-50%);
		width: min(1100px, calc(100% - 24px));
		display: flex;
		flex-direction: column;
		gap: 2px;
		z-index: 12;
		pointer-events: auto;
	}
	.piano[hidden] { display: none; }
	.prow { display: flex; gap: 2px; }
	.pscroll { display: flex; flex-direction: column; gap: inherit; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; touch-action: pan-x; overscroll-behavior-x: contain; }
	.pscroll::-webkit-scrollbar { display: none; }
	.prow .key { flex: 1 0 0; min-width: var(--minw); }
	@media (pointer: coarse) {
		.piano .key { height: 30px; line-height: 28px; font-size: 11.5px; }
		.piano { gap: 4px; }
		.prow { gap: 4px; }
	}
	.key {
		min-width: 0;
		min-height: 0;
		height: 18px;
		padding: 0 4px;
		border-radius: 3px;
		border: 1px solid transparent;
		font-size: 10px;
		font-weight: 700;
		line-height: 16px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		color: #fff;
		text-shadow: 0 1px 1px #0008;
		background: color-mix(in srgb, #7a5fc9 45%, transparent); /* MBTiles: violett */
		cursor: pointer;
	}
	.key.cm93 { background: color-mix(in srgb, #c0863a 45%, transparent); } /* CM93: braun wie in OpenCPN */
	.key.on { background: #7a5fc9; border-color: #fff; }
	.key.cm93.on { background: #c0863a; }
	/* Nachtmodus: keine festen Violett-/Brauntöne und kein Weiß, sondern das gedämpfte Rot des Themes; CM93 nur an der Schriftfarbe erkennbar */
	:global([data-theme='night']) .key { color: var(--muted); text-shadow: none; background: var(--btn); border-color: var(--line); }
	:global([data-theme='night']) .key.cm93 { background: var(--btn); color: var(--ebl); opacity: 0.8; }
	:global([data-theme='night']) .key.on, :global([data-theme='night']) .key.cm93.on { background: var(--btn-hi); border-color: var(--accent); color: var(--text); opacity: 1; }
	.tip {
		position: absolute;
		bottom: calc(100% + 4px);
		transform: translateX(-50%);
		max-width: min(90vw, 420px);
		padding: 3px 8px;
		border-radius: 4px;
		background: var(--panel, #1d2430);
		border: 1px solid var(--line, #3a4352);
		color: var(--text, #fff);
		font-size: 12px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		pointer-events: none;
	}
</style>
