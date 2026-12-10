<script lang="ts">
	// SailSteer im Stil der B&G-Nemesis-Anzeigen: schwarzes Feld, dicker lachsfarbener Kompassring (Kurs oben),
	// Wind-Marken am Ring, große TWS in der Mitte, farbige Werte in den Ecken (STW blau, SOG rot, Tiefe gelb, TWA grün).
	import { normPi, D2R } from '../lib/geo';
	import type { Wind } from '../lib/instruments';
	import { t } from '../lib/i18n.svelte';

	let { w, bow = null, twaTxt, twsTxt, stwTxt, sogTxt, dptTxt, calc, destRel = null, layRel = null, upAwa = null }: {
		w: Wind;
		/** Kurs des Bugs (Grad rechtweisend) für die Ringbeschriftung; ohne Kurs relative Grad */
		bow?: number | null;
		twaTxt: string;
		twsTxt: string;
		stwTxt: string;
		sogTxt: string;
		dptTxt: string;
		calc: boolean;
		destRel?: number | null;
		layRel?: number | null;
		upAwa?: number | null;
	} = $props();
	const s0 = $derived(upAwa != null ? Math.max(8, upAwa - 7) : 20);
	const s1 = $derived(upAwa != null ? upAwa + 7 : 60);

	const C = 150;
	const R = 104; // Ringmitte
	const pt = (deg: number, r: number) => [C + r * Math.sin(deg * D2R), C - r * Math.cos(deg * D2R)] as const;
	function arc(a0: number, a1: number, r: number) {
		const [x0, y0] = pt(a0, r);
		const [x1, y1] = pt(a1, r);
		return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 ${a1 > a0 ? 1 : 0} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
	}
	const tri = (deg: number, rTip: number, rBase: number, half: number) => {
		const a = pt(deg, rTip), b = pt(deg - half, rBase), c = pt(deg + half, rBase);
		return `${a[0]},${a[1]} ${b[0]},${b[1]} ${c[0]},${c[1]}`;
	};
	const CARD: Record<number, string> = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
	// Ringbeschriftung: rechtweisende Grad relativ zum Bug (Kurs oben); ohne Kurs Relativgrad
	const marks = $derived(Array.from({ length: 12 }, (_, i) => i * 30).map((b) => ({ txt: bow == null ? String(b) : (CARD[b] ?? String(b).padStart(3, '0')), at: bow == null ? b : b - bow })));
	const ticks = $derived(Array.from({ length: 72 }, (_, i) => i * 5).map((b) => ({ at: bow == null ? b : b - bow, major: b % 30 === 0, mid: b % 10 === 0 })));

	const awaDeg = $derived(w.awa == null ? null : normPi(w.awa) / D2R);
	const twaDeg = $derived(w.twa == null ? null : normPi(w.twa) / D2R);
</script>

<svg viewBox="0 0 300 300" class="nm" role="img" aria-label="SailSteer">
	<rect x="0" y="0" width="300" height="300" rx="8" fill="var(--nm-bg)" />
	<!-- Am-Wind-Sektoren innen am Ring -->
	<path d={arc(-s1, -s0, R - 15)} stroke="var(--nm-port)" stroke-width="5" fill="none" />
	<path d={arc(s0, s1, R - 15)} stroke="var(--nm-stbd)" stroke-width="5" fill="none" />
	<!-- Kompassring -->
	<circle cx={C} cy={C} r={R} fill="none" stroke="var(--nm-ring)" stroke-width="18" />
	{#each ticks as k}
		{#if !k.major}
			{@const [x0, y0] = pt(k.at, R + 9)}
			{@const [x1, y1] = pt(k.at, k.mid ? R + 3 : R + 6)}
			<line x1={x0} y1={y0} x2={x1} y2={y1} stroke="var(--nm-bg)" stroke-width={k.mid ? 1.6 : 1} />
		{/if}
	{/each}
	{#each marks as m}
		{@const [x, y] = pt(m.at, R)}
		<text {x} {y} class="rl" transform="rotate({m.at} {x} {y})" dy="4">{m.txt}</text>
	{/each}
	<!-- Bugmarke oben -->
	<polygon points={tri(0, R + 9, R + 24, 6)} fill="var(--nm-port)" stroke="var(--nm-bg)" stroke-width="1" />
	<!-- Layline (gestrichelt) und Ziel (Raute) -->
	{#if layRel != null}
		{@const [lx, ly] = pt(layRel, R - 10)}
		<line x1={C} y1={C} x2={lx} y2={ly} stroke="var(--nm-ring)" stroke-width="2" stroke-dasharray="5 5" opacity="0.8" />
	{/if}
	{#if destRel != null}
		{@const [dx, dy] = pt(destRel, R + 18)}
		<rect x={dx - 5} y={dy - 5} width="10" height="10" transform="rotate(45 {dx} {dy})" fill="var(--nm-dpt)" />
	{/if}
	<!-- TWA: blaues Dreieck außen am Ring mit „T“ -->
	{#if twaDeg != null}
		{@const [tx, ty] = pt(twaDeg, R + 26)}
		<polygon points={tri(twaDeg, R + 10, R + 22, 6)} fill="var(--nm-true)" />
		<text x={tx} y={ty + 3.5} class="mk" fill="var(--nm-true)">T</text>
	{/if}
	<!-- AWA: Pfeil von außen über den Ring, rot Backbord / grün Steuerbord -->
	{#if awaDeg != null}
		{@const col = awaDeg < 0 ? 'var(--nm-port)' : 'var(--nm-stbd)'}
		<polygon points={tri(awaDeg, R - 14, R + 20, 7)} fill={col} stroke="var(--nm-bg)" stroke-width="1" />
		{@const [ax, ay] = pt(awaDeg, R - 26)}
		<text x={ax} y={ay + 3.5} class="mk" fill={col}>A</text>
	{/if}
	<!-- Mitte: TWS groß, darunter Rumpf -->
	<text x={C} y={C - 30} class="cl c">TWS{calc ? ' ·' : ''}</text>
	<text x={C} y={C + 12} class="big">{twsTxt}</text>
	<text x={C} y={C + 28} class="cl c">kn</text>
	<path d="M150 {C + 36} C157 {C + 44} 158 {C + 56} 156 {C + 66} L144 {C + 66} C142 {C + 56} 143 {C + 44} 150 {C + 36} Z" fill="var(--nm-hull)" />
	<!-- Ecken -->
	<text x="6" y="14" class="cl">STW</text>
	<text x="6" y="38" class="cv" fill="var(--nm-stw)">{stwTxt}</text>
	<text x="294" y="14" class="cl r">DPT m</text>
	<text x="294" y="38" class="cv r" fill="var(--nm-dpt)">{dptTxt}</text>
	<text x="6" y="270" class="cl">SOG</text>
	<text x="6" y="294" class="cv" fill="var(--nm-sog)">{sogTxt}</text>
	<text x="294" y="270" class="cl r">TWA{calc ? ' ·' : ''}</text>
	<text x="294" y="294" class="cv r" fill="var(--nm-stbd)">{twaTxt}</text>
	{#if calc}<text x={C} y="12" class="calc">{t('true wind calculated')}</text>{/if}
</svg>

<style>
	.nm {
		width: 100%;
		max-width: 340px;
		display: block;
		margin: 0 auto;
		--nm-bg: #000;
		--nm-ring: #f2b49a;
		--nm-port: #e8352a;
		--nm-stbd: #5ccf4a;
		--nm-true: #2f7ff0;
		--nm-stw: #5aa6e0;
		--nm-sog: #ef5a45;
		--nm-dpt: #f2c14e;
		--nm-hull: #3a2e28;
		--nm-text: #f2b49a;
		--nm-muted: #8a8f96;
	}
	:global([data-theme='night']) .nm {
		--nm-ring: #6e1e12;
		--nm-port: #a8321f;
		--nm-stbd: #8a2a18;
		--nm-true: #c04a2a;
		--nm-stw: #d0402c;
		--nm-sog: #d0402c;
		--nm-dpt: #d0402c;
		--nm-hull: #1a0402;
		--nm-text: #d0402c;
		--nm-muted: #7a2416;
	}
	text { font-family: ui-sans-serif, -apple-system, system-ui, sans-serif; font-variant-numeric: tabular-nums; }
	.rl { fill: var(--nm-bg); font-size: 11px; font-weight: 800; text-anchor: middle; }
	.mk { font-size: 10px; font-weight: 800; text-anchor: middle; }
	.big { fill: var(--nm-text); font-size: 44px; font-weight: 700; text-anchor: middle; }
	.cl { fill: var(--nm-muted); font-size: 10.5px; font-weight: 700; letter-spacing: 0.4px; }
	.c { text-anchor: middle; }
	.cv { font-size: 24px; font-weight: 700; }
	.r { text-anchor: end; }
	.calc { fill: #f5a623; font-size: 9.5px; text-anchor: middle; font-weight: 600; }
</style>
