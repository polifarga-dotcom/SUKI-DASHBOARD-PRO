<script lang="ts">
	// SailSteer nach dem Aufbau der Garmin-GNX-Windanzeige: Skala mit großen Zahlen, Rumpf von der Mitte zum Bug,
	// dünner AWA-Zeiger, oranges TWA-Dreieck, kleiner Wert in der Nabe, großer Wert im Kasten darunter,
	// vier Eckwerte mit Trennlinien – Farben und Schrift wie die übrige App.
	import { normPi, D2R } from '../lib/geo';
	import type { Wind } from '../lib/instruments';
	import { t } from '../lib/i18n.svelte';

	type Val = { label: string; v: string; u: string };
	let { w, corners, center, hub, calc, destRel = null, lays = null, xte = null, upAwa = null }: {
		w: Wind;
		/** oben links, oben rechts, unten links, unten rechts */
		corners: Val[];
		/** großer Wert im Kasten unter der Mitte */
		center: Val;
		/** kleiner Wert in der Nabe */
		hub: Val;
		calc: boolean;
		destRel?: number | null;
		lays?: { stbd: number | null; port: number | null } | null;
		xte?: { txt: string; warn: boolean } | null;
		upAwa?: number | null;
	} = $props();
	const s0 = $derived(upAwa != null ? Math.max(8, upAwa - 7) : 20);
	const s1 = $derived(upAwa != null ? upAwa + 7 : 60);

	const C = 150;
	const R = 120; // Innenkante der Lünette
	const pt = (deg: number, r: number) => [C + r * Math.sin(deg * D2R), C - r * Math.cos(deg * D2R)] as const;
	function arc(a0: number, a1: number, r: number) {
		const [x0, y0] = pt(a0, r);
		const [x1, y1] = pt(a1, r);
		return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 ${a1 > a0 ? 1 : 0} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
	}
	const ticks = Array.from({ length: 36 }, (_, i) => i * 10);
	const labels = [30, 60, 90, 120, -30, -60, -90, -120]; // 150 läge unter dem Kasten

	const awaDeg = $derived(w.awa == null ? null : normPi(w.awa) / D2R);
	const twaDeg = $derived(w.twa == null ? null : normPi(w.twa) / D2R);
	const HUB = 26;
	const needle = $derived.by(() => {
		if (awaDeg == null) return '';
		const tip = pt(awaDeg, R - 12), l = pt(awaDeg - 4, HUB), r = pt(awaDeg + 4, HUB);
		return `${l[0]},${l[1]} ${tip[0]},${tip[1]} ${r[0]},${r[1]}`;
	});
	const twaTri = $derived.by(() => {
		if (twaDeg == null) return '';
		const a = pt(twaDeg, R - 22), b = pt(twaDeg - 5, R - 2), c = pt(twaDeg + 5, R - 2);
		return `${a[0]},${a[1]} ${b[0]},${b[1]} ${c[0]},${c[1]}`;
	});
	// Ecken: oben Wert über Linie und Name, unten Name über Linie und Wert
	const POS = [
		{ x: 4, top: true, r: false },
		{ x: 296, top: true, r: true },
		{ x: 4, top: false, r: false },
		{ x: 296, top: false, r: true }
	];
</script>

<svg viewBox="0 0 300 300" class="gm" role="img" aria-label="SailSteer">
	<defs>
		<linearGradient id="gmbezel" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="var(--muted)" />
			<stop offset="50%" stop-color="var(--line)" />
			<stop offset="100%" stop-color="var(--muted)" />
		</linearGradient>
		<linearGradient id="gmhull" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="var(--accent)" stop-opacity="0.55" />
			<stop offset="100%" stop-color="var(--accent)" stop-opacity="0.08" />
		</linearGradient>
	</defs>
	<!-- Zifferblatt mit Lünette -->
	<circle cx={C} cy={C} r={R} fill="var(--panel-2)" />
	<circle cx={C} cy={C} r={R + 4} fill="none" stroke="url(#gmbezel)" stroke-width="8" />
	<!-- Am-Wind-Sektoren am Rand -->
	<path d={arc(-s1, -s0, R - 5)} stroke="var(--alarm)" stroke-width="9" fill="none" />
	<path d={arc(s0, s1, R - 5)} stroke="var(--ok)" stroke-width="9" fill="none" />
	<!-- Skala -->
	{#each ticks as d}
		{@const major = d % 30 === 0}
		{@const [x0, y0] = pt(d, R - 11)}
		{@const [x1, y1] = pt(d, major ? R - 22 : R - 17)}
		<line x1={x0} y1={y0} x2={x1} y2={y1} stroke="var(--text)" stroke-width={major ? 2.4 : 1.2} opacity={major ? 0.9 : 0.55} />
	{/each}
	{#each labels as d}
		{@const [x, y] = pt(d, R - 38)}
		<text {x} y={y + 7} class="lbl">{Math.abs(d)}</text>
	{/each}
	<!-- Rumpf: schmal von der Nabe bis zum Bug -->
	<path d="M150 {C - R + 14} C160 {C - 70} 165 {C - 40} 164 {C - 10} L136 {C - 10} C135 {C - 40} 140 {C - 70} 150 {C - R + 14} Z" fill="url(#gmhull)" />
	<!-- Laylines beider Bugs (gestrichelt) und Ziel als Punkt -->
	{#each [[lays?.stbd, 'var(--ok)'], [lays?.port, 'var(--alarm)']] as [a, col]}
		{#if a != null}
			{@const [lx, ly] = pt(a as number, R - 8)}
			<line x1={C} y1={C} x2={lx} y2={ly} stroke={col as string} stroke-width="2" stroke-dasharray="6 5" />
		{/if}
	{/each}
	{#if destRel != null}
		{@const [dx, dy] = pt(destRel, R - 5)}
		<circle cx={dx} cy={dy} r="7" fill="var(--warn)" stroke="var(--panel)" stroke-width="1.5" />
	{/if}
	<!-- TWA: oranges Dreieck am Rand, AWA: dünner Zeiger -->
	{#if twaTri}<polygon points={twaTri} fill="var(--warn)" stroke="var(--panel)" stroke-width="1" />{/if}
	{#if needle}<polygon points={needle} fill="var(--accent)" />{/if}
	<!-- Nabe mit kleinem Wert -->
	<circle cx={C} cy={C} r={HUB} fill="var(--panel)" stroke="var(--line)" stroke-width="1.5" />
	<text x={C} y={C + 4} class="hv">{hub.v}<tspan class="hu">{hub.u ? ` ${hub.u}` : ''}</tspan></text>
	<text x={C} y={C + 16} class="hl">{hub.label}</text>
	<!-- großer Wert im Kasten -->
	<rect x={C - 56} y={C + 36} width="112" height="38" rx="5" fill="var(--btn)" stroke="var(--line)" />
	<text x={C} y={C + 65} class="big">{center.v}<tspan class="bu">{center.u ? ` ${center.u}` : ''}</tspan></text>
	<text x={C} y={C + 88} class="hl">{center.label}</text>
	{#if xte}<text x={C} y={C + 104} class="xte" class:xw={xte.warn}>XTE {xte.txt}</text>{/if}
	<!-- Ecken -->
	{#each corners.slice(0, 4) as k, i}
		{@const p = POS[i]}
		{@const x2 = p.r ? p.x - 92 : p.x + 92}
		{#if p.top}
			<text x={p.x} y="26" class="cv" class:r={p.r}>{k.v}</text>
			<line x1={p.x} y1="34" x2={x2} y2="34" stroke="var(--line)" stroke-width="1.5" />
			<text x={p.x} y="48" class="cl" class:r={p.r}>{k.label}{k.u ? ` ${k.u}` : ''}</text>
		{:else}
			<text x={p.x} y="260" class="cl" class:r={p.r}>{k.label}{k.u ? ` ${k.u}` : ''}</text>
			<line x1={p.x} y1="267" x2={x2} y2="267" stroke="var(--line)" stroke-width="1.5" />
			<text x={p.x} y="292" class="cv" class:r={p.r}>{k.v}</text>
		{/if}
	{/each}
	{#if calc}<text x={C} y="298" class="calc">{t('true wind calculated')}</text>{/if}
</svg>

<style>
	.gm { width: 100%; max-width: 340px; display: block; margin: 0 auto; }
	text { font-family: inherit; font-variant-numeric: tabular-nums; }
	.lbl { fill: var(--text); font-size: 19px; font-weight: 800; text-anchor: middle; }
	.hv { fill: var(--text); font-size: 13px; font-weight: 800; text-anchor: middle; }
	.hu { fill: var(--muted); font-size: 8px; }
	.hl { fill: var(--muted); font-size: 9.5px; font-weight: 800; letter-spacing: 0.6px; text-anchor: middle; }
	.big { fill: var(--text); font-size: 28px; font-weight: 800; text-anchor: middle; }
	.bu { fill: var(--muted); font-size: 12px; }
	.cl { fill: var(--muted); font-size: 11px; font-weight: 800; letter-spacing: 0.8px; }
	.cv { fill: var(--text); font-size: 22px; font-weight: 800; }
	.r { text-anchor: end; }
	.xte { fill: var(--text); font-size: 11px; font-weight: 700; text-anchor: middle; }
	.xte.xw { fill: var(--warn); }
	.calc { fill: var(--warn); font-size: 9px; text-anchor: middle; font-weight: 600; }
</style>
