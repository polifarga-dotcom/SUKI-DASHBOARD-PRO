<script lang="ts">
	// SailSteer nach dem Aufbau der B&G-Nemesis-Anzeige (dicker Kompassring mit Kurs oben, Windmarken am Ring,
	// TWS groß in der Mitte, vier frei wählbare Werte in den Ecken) – Farben und Schrift wie die übrige App.
	import { normPi, D2R } from '../lib/geo';
	import type { Wind } from '../lib/instruments';
	import { t } from '../lib/i18n.svelte';

	type Corner = { label: string; v: string; u: string };
	let { w, bow = null, center, corners, calc, destRel = null, lays = null, xte = null, upAwa = null }: {
		w: Wind;
		/** Kurs des Bugs (Grad rechtweisend) für die Ringbeschriftung; ohne Kurs relative Grad */
		bow?: number | null;
		/** großer Wert in der Mitte (frei wählbar) */
		center: Corner;
		/** oben links, oben rechts, unten links, unten rechts */
		corners: Corner[];
		calc: boolean;
		destRel?: number | null;
		/** Laylines beider Bugs (Grad relativ zum Bug): stbd = Wind von Steuerbord, port = von Backbord */
		lays?: { stbd: number | null; port: number | null } | null;
		/** Kursversatz zur Routenlinie (nur bei Route) */
		xte?: { txt: string; warn: boolean } | null;
		upAwa?: number | null;
	} = $props();
	const s0 = $derived(upAwa != null ? Math.max(8, upAwa - 7) : 20);
	const s1 = $derived(upAwa != null ? upAwa + 7 : 60);

	const C = 150;
	const R = 118; // Ringmitte: Außenkante 128, Marken außen bis 146 (Feld 150)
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
	const marks = $derived(Array.from({ length: 12 }, (_, i) => i * 30).map((b) => ({ txt: bow == null ? String(b) : (CARD[b] ?? String(b).padStart(3, '0')), at: bow == null ? b : b - bow, card: bow != null && b in CARD })));
	const ticks = $derived(Array.from({ length: 36 }, (_, i) => i * 10).filter((b) => b % 30).map((b) => (bow == null ? b : b - bow)));

	const awaDeg = $derived(w.awa == null ? null : normPi(w.awa) / D2R);
	const twaDeg = $derived(w.twa == null ? null : normPi(w.twa) / D2R);
	const POS = [
		{ x: 4, y: 14, r: false },
		{ x: 296, y: 14, r: true },
		{ x: 4, y: 270, r: false },
		{ x: 296, y: 270, r: true }
	];
</script>

<svg viewBox="0 0 300 300" class="nm" role="img" aria-label="SailSteer">
	<!-- Kompassring -->
	<circle cx={C} cy={C} r={R} fill="none" stroke="var(--btn-hi)" stroke-width="20" />
	<circle cx={C} cy={C} r={R - 10} fill="var(--panel-2)" stroke="var(--line)" />
	<!-- Am-Wind-Sektoren innen am Ring -->
	<path d={arc(-s1, -s0, R - 14)} stroke="var(--alarm)" stroke-width="5" fill="none" opacity="0.85" />
	<path d={arc(s0, s1, R - 14)} stroke="var(--ok)" stroke-width="5" fill="none" opacity="0.85" />
	{#each ticks as at}
		{@const [x0, y0] = pt(at, R + 9)}
		{@const [x1, y1] = pt(at, R + 4)}
		<line x1={x0} y1={y0} x2={x1} y2={y1} stroke="var(--muted)" stroke-width="1.2" />
	{/each}
	{#each marks as m}
		{@const [x, y] = pt(m.at, R)}
		<text {x} {y} class="rl" class:card={m.card} transform="rotate({m.at} {x} {y})" dy="4">{m.txt}</text>
	{/each}
	<!-- Bugmarke oben -->
	<polygon points={tri(0, R + 9, R + 24, 6)} fill="var(--accent)" />
	<!-- Laylines beider Bugs (gestrichelt, grün Steuerbord-Bug / rot Backbord-Bug) und Ziel als Punkt -->
	{#each [[lays?.stbd, 'var(--ok)'], [lays?.port, 'var(--alarm)']] as [a, col]}
		{#if a != null}
			{@const [lx, ly] = pt(a as number, R - 12)}
			<line x1={C} y1={C} x2={lx} y2={ly} stroke={col as string} stroke-width="2" stroke-dasharray="5 5" />
		{/if}
	{/each}
	{#if destRel != null}
		{@const [dx, dy] = pt(destRel, R + 18)}
		<circle cx={dx} cy={dy} r="6" fill="var(--warn)" stroke="var(--panel)" stroke-width="1.5" />
	{/if}
	{#if xte}<text x={C} y={C + 84} class="xte" class:xw={xte.warn}>XTE {xte.txt}</text>{/if}
	<!-- TWA: Dreieck außen am Ring mit „T“ -->
	{#if twaDeg != null}
		{@const [tx, ty] = pt(twaDeg, R + 28)}
		<polygon points={tri(twaDeg, R + 10, R + 22, 6)} fill="var(--accent)" />
		<text x={tx} y={ty + 3.5} class="mk" fill="var(--accent)">T</text>
	{/if}
	<!-- AWA: Pfeil über den Ring, rot Backbord / grün Steuerbord -->
	{#if awaDeg != null}
		{@const col = awaDeg < 0 ? 'var(--alarm)' : 'var(--ok)'}
		<polygon points={tri(awaDeg, R - 16, R + 20, 7)} fill={col} stroke="var(--panel)" stroke-width="1" />
		{@const [ax, ay] = pt(awaDeg, R - 28)}
		<text x={ax} y={ay + 3.5} class="mk" fill={col}>A</text>
	{/if}
	<!-- Mitte: TWS groß, darunter Rumpf -->
	<text x={C} y={C - 28} class="cl c">{center.label}</text>
	<text x={C} y={C + 14} class="big">{center.v}</text>
	<text x={C} y={C + 30} class="cl c">{center.u.toUpperCase()}</text>
	<path d="M150 {C + 38} C157 {C + 46} 158 {C + 58} 156 {C + 68} L144 {C + 68} C142 {C + 58} 143 {C + 46} 150 {C + 38} Z" fill="var(--btn-hi)" stroke="var(--muted)" stroke-width="1" />
	<!-- Ecken: frei wählbare Werte -->
	{#each corners.slice(0, 4) as k, i}
		{@const p = POS[i]}
		<text x={p.x} y={p.y} class="cl" class:r={p.r}>{k.label}{k.u ? ` ${k.u}` : ''}</text>
		<text x={p.x} y={p.y + 24} class="cv" class:r={p.r}>{k.v}</text>
	{/each}
	{#if calc}<text x={C} y="296" class="calc">{t('true wind calculated')}</text>{/if}
</svg>

<style>
	.nm { width: 100%; max-width: 340px; display: block; margin: 0 auto; }
	text { font-family: inherit; font-variant-numeric: tabular-nums; }
	.rl { fill: var(--muted); font-size: 10.5px; font-weight: 700; text-anchor: middle; }
	.rl.card { fill: var(--text); font-weight: 800; }
	.mk { font-size: 10px; font-weight: 800; text-anchor: middle; }
	.big { fill: var(--text); font-size: 48px; font-weight: 800; text-anchor: middle; }
	.cl { fill: var(--muted); font-size: 11px; font-weight: 800; letter-spacing: 0.8px; }
	.c { text-anchor: middle; }
	.cv { fill: var(--text); font-size: 22px; font-weight: 800; }
	.r { text-anchor: end; }
	.xte { fill: var(--text); font-size: 11.5px; font-weight: 700; text-anchor: middle; }
	.xte.xw { fill: var(--warn); }
	.calc { fill: var(--warn); font-size: 9.5px; text-anchor: middle; font-weight: 600; }
</style>
