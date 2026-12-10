<script lang="ts">
	// SailSteer nach dem Aufbau der Raymarine-Axiom-Segelansicht: dunkler, geteilter Ring mit Skala 0–180,
	// Ziel-TWA-Sektoren als Blöcke (am Wind rot/grün, vor dem Wind orange), T- und A-Fähnchen, Bugbogen,
	// großer Wert in der Mitte und Abweichungsbalken (TWA zum Ziel-TWA, ±40°) – Farben und Schrift wie die übrige App.
	import { normPi, D2R } from '../lib/geo';
	import type { Wind } from '../lib/instruments';
	import { t } from '../lib/i18n.svelte';

	type Val = { label: string; v: string; u: string };
	let { w, corners, center, calc, target, destRel = null, lays = null, xte = null }: {
		w: Wind;
		corners: Val[];
		center: Val;
		calc: boolean;
		/** Ziel-TWA am Wind und vor dem Wind (Grad, aus der Polare oder Wende-/Halsenwinkel) */
		target: { up: number; down: number };
		destRel?: number | null;
		lays?: { stbd: number | null; port: number | null } | null;
		xte?: { txt: string; warn: boolean } | null;
	} = $props();

	const C = 150;
	const R = 118; // Ringmitte
	const pt = (deg: number, r: number) => [C + r * Math.sin(deg * D2R), C - r * Math.cos(deg * D2R)] as const;
	function arc(a0: number, a1: number, r: number) {
		const [x0, y0] = pt(a0, r);
		const [x1, y1] = pt(a1, r);
		return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 ${a1 > a0 ? 1 : 0} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
	}
	const flag = (deg: number) => {
		const a = pt(deg, R - 34), b = pt(deg - 6, R - 6), c = pt(deg + 6, R - 6);
		return `${a[0]},${a[1]} ${b[0]},${b[1]} ${c[0]},${c[1]}`;
	};
	const labels = [0, 30, 60, 90, 120, 150, 180, -30, -60, -90, -120, -150];

	const awaDeg = $derived(w.awa == null ? null : normPi(w.awa) / D2R);
	const twaDeg = $derived(w.twa == null ? null : normPi(w.twa) / D2R);
	// Abweichung vom Ziel-TWA: + = tiefer (weiter vom Wind) als Ziel, − = höher
	const dev = $derived.by(() => {
		if (twaDeg == null) return null;
		const a = Math.abs(twaDeg);
		return a < 90 ? a - target.up : target.down - a;
	});
	const BW = 120; // Balkenbreite (±40°)
	const devX = $derived(dev == null ? null : C + (Math.max(-40, Math.min(40, dev)) / 40) * (BW / 2));
	const POS = [
		{ x: 4, y: 14, r: false },
		{ x: 296, y: 14, r: true },
		{ x: 4, y: 258, r: false },
		{ x: 296, y: 258, r: true }
	];
</script>

<svg viewBox="0 0 300 300" class="rm" role="img" aria-label="SailSteer">
	<defs>
		<radialGradient id="rmdisc" cx="50%" cy="40%" r="60%">
			<stop offset="0%" stop-color="var(--btn-hi)" />
			<stop offset="100%" stop-color="var(--panel)" />
		</radialGradient>
	</defs>
	<!-- Ring, an 0/90/180/270 geteilt -->
	<circle cx={C} cy={C} r={R} fill="none" stroke="var(--btn)" stroke-width="26" />
	<circle cx={C} cy={C} r={R + 13} fill="none" stroke="var(--line)" stroke-width="2" />
	{#each [0, 90, 180, 270] as d}
		{@const [x0, y0] = pt(d, R - 13)}
		{@const [x1, y1] = pt(d, R + 14)}
		<line x1={x0} y1={y0} x2={x1} y2={y1} stroke="var(--muted)" stroke-width="2" />
	{/each}
	<!-- Ziel-Sektoren: am Wind ±6° um den Ziel-TWA (rot/grün), vor dem Wind orange -->
	<path d={arc(-target.up - 6, -target.up + 6, R + 4)} stroke="var(--alarm)" stroke-width="16" fill="none" />
	<path d={arc(target.up - 6, target.up + 6, R + 4)} stroke="var(--ok)" stroke-width="16" fill="none" />
	<path d={arc(-target.down - 6, -target.down + 6, R + 4)} stroke="var(--warn)" stroke-width="16" fill="none" />
	<path d={arc(target.down - 6, target.down + 6, R + 4)} stroke="var(--warn)" stroke-width="16" fill="none" />
	{#each labels as d}
		{@const [x, y] = pt(d, R - 4)}
		<text {x} {y} class="rl" transform="rotate({d} {x} {y})" dy="4">{Math.abs(d)}</text>
	{/each}
	<!-- Innenscheibe mit Bugbogen -->
	<circle cx={C} cy={C} r={R - 16} fill="url(#rmdisc)" stroke="var(--line)" />
	<path d="M130 {C - 48} C134 {C - 74} 144 {C - 88} 150 {C - 94} C156 {C - 88} 166 {C - 74} 170 {C - 48}" fill="none" stroke="var(--muted)" stroke-width="2.5" />
	<!-- Laylines und Ziel -->
	{#each [[lays?.stbd, 'var(--ok)'], [lays?.port, 'var(--alarm)']] as [a, col]}
		{#if a != null}
			{@const [lx, ly] = pt(a as number, R - 18)}
			<line x1={C} y1={C} x2={lx} y2={ly} stroke={col as string} stroke-width="2" stroke-dasharray="6 5" />
		{/if}
	{/each}
	{#if destRel != null}
		{@const [dx, dy] = pt(destRel, R - 22)}
		<circle cx={dx} cy={dy} r="7" fill="var(--warn)" stroke="var(--panel)" stroke-width="1.5" />
	{/if}
	<!-- Fähnchen: T gelb, A orange -->
	{#if twaDeg != null}
		{@const [tx, ty] = pt(twaDeg, R - 12)}
		<polygon points={flag(twaDeg)} fill="var(--ebl)" stroke="var(--panel)" />
		<text x={tx} y={ty + 3.5} class="mk">T</text>
	{/if}
	{#if awaDeg != null}
		{@const [ax, ay] = pt(awaDeg, R - 12)}
		<polygon points={flag(awaDeg)} fill="var(--warn)" stroke="var(--panel)" />
		<text x={ax} y={ay + 3.5} class="mk">A</text>
	{/if}
	<!-- Mitte -->
	<text x={C} y={C - 22} class="cl c">{center.label}</text>
	<text x={C} y={C + 18} class="big">{center.v}</text>
	<text x={C} y={C + 36} class="cl c">{center.u}</text>
	{#if xte}<text x={C} y={C + 60} class="xte" class:xw={xte.warn}>XTE {xte.txt}</text>{/if}
	<!-- Abweichung vom Ziel-TWA: Mitte = auf Ziel, rechts = tiefer, links = höher -->
	<g aria-label={t('Deviation from target TWA')}>
		<rect x={C - BW / 2} y="278" width={BW} height="6" rx="2" fill="var(--btn)" stroke="var(--line)" />
		{#each [-30, -20, -10, 10, 20, 30] as d}
			<line x1={C + (d / 40) * (BW / 2)} y1="278" x2={C + (d / 40) * (BW / 2)} y2="284" stroke="var(--line)" />
		{/each}
		<line x1={C} y1="275" x2={C} y2="287" stroke="var(--muted)" stroke-width="1.5" />
		{#if devX != null}<rect x={devX - 2.5} y="274" width="5" height="14" rx="1.5" fill={Math.abs(dev!) > 10 ? 'var(--alarm)' : 'var(--ok)'} />{/if}
		<text x={C} y="298" class="bl c">{dev == null ? '' : `${dev > 0 ? '+' : ''}${Math.round(dev)}° ${t('to target TWA')}`}</text>
	</g>
	<!-- Ecken -->
	{#each corners.slice(0, 4) as k, i}
		{@const p = POS[i]}
		<text x={p.x} y={p.y} class="cl" class:r={p.r}>{k.label}{k.u ? ` ${k.u}` : ''}</text>
		<text x={p.x} y={p.y + 22} class="cv" class:r={p.r}>{k.v}</text>
	{/each}
	{#if calc}<text x={C} y={C + 76} class="calc">{t('true wind calculated')}</text>{/if}
</svg>

<style>
	.rm { width: 100%; max-width: 340px; display: block; margin: 0 auto; }
	text { font-family: inherit; font-variant-numeric: tabular-nums; }
	.rl { fill: var(--muted); font-size: 10px; font-weight: 700; text-anchor: middle; }
	.mk { fill: #111; font-size: 9.5px; font-weight: 900; text-anchor: middle; }
	.big { fill: var(--text); font-size: 46px; font-weight: 600; text-anchor: middle; }
	.cl { fill: var(--muted); font-size: 11px; font-weight: 800; letter-spacing: 0.8px; }
	.c { text-anchor: middle; }
	.cv { fill: var(--text); font-size: 20px; font-weight: 800; }
	.r { text-anchor: end; }
	.bl { fill: var(--muted); font-size: 9px; font-weight: 700; }
	.xte { fill: var(--text); font-size: 11px; font-weight: 700; text-anchor: middle; }
	.xte.xw { fill: var(--warn); }
	.calc { fill: var(--warn); font-size: 9px; text-anchor: middle; font-weight: 600; }
</style>
