<script lang="ts">
	// SailSteer nach dem Aufbau der B&G-Zeus-Plotteransicht: grauer Außenring mit A/T-Windmarken, heller Kompassring
	// mit Kurs oben im Kasten, Rumpfumriss, großer Pfeil in der Mitte = Strömung (wohin, relativ zum Bug; nur mit echten Stromdaten), Laylines als
	// Keile mit gestrichelter Mitte, Ziel als Punkt – Farben und Schrift wie die übrige App.
	import { normPi, D2R } from '../lib/geo';
	import type { Wind } from '../lib/instruments';
	import { t } from '../lib/i18n.svelte';

	type Val = { label: string; v: string; u: string };
	let { w, bow = null, cur = null, corners, center, calc, destRel = null, lays = null, xte = null, upAwa = null }: {
		w: Wind;
		/** Kurs des Bugs (Grad rechtweisend) für Kompassring und Kursanzeige */
		bow?: number | null;
		/** Strömung: wohin relativ zum Bug (Grad) und Text (Drift); null = keine Stromdaten → kein Pfeil */
		cur?: { rel: number; txt: string } | null;
		corners: Val[];
		/** Wert im Pfeil */
		center: Val;
		calc: boolean;
		destRel?: number | null;
		lays?: { stbd: number | null; port: number | null } | null;
		xte?: { txt: string; warn: boolean } | null;
		upAwa?: number | null;
	} = $props();
	const s1 = $derived(upAwa != null ? upAwa + 7 : 60);

	const C = 150;
	const RO = 134; // Außenring (Mitte)
	const RC = 110; // Kompassring (Mitte)
	const pt = (deg: number, r: number) => [C + r * Math.sin(deg * D2R), C - r * Math.cos(deg * D2R)] as const;
	function arc(a0: number, a1: number, r: number) {
		const [x0, y0] = pt(a0, r);
		const [x1, y1] = pt(a1, r);
		return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 ${a1 > a0 ? 1 : 0} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
	}
	const wedge = (a: number, half: number, r: number) => {
		const [x0, y0] = pt(a - half, r), [x1, y1] = pt(a + half, r);
		return `M${C} ${C} L${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)} Z`;
	};
	const tri = (deg: number, rTip: number, rBase: number, half: number) => {
		const a = pt(deg, rTip), b = pt(deg - half, rBase), c = pt(deg + half, rBase);
		return `${a[0]},${a[1]} ${b[0]},${b[1]} ${c[0]},${c[1]}`;
	};
	const CARD: Record<number, string> = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
	const marks = $derived(Array.from({ length: 12 }, (_, i) => i * 30).map((b) => ({ txt: bow == null ? String(b) : (CARD[b] ?? String(b).padStart(3, '0')), at: bow == null ? b : b - bow })));
	const outer = Array.from({ length: 24 }, (_, i) => i * 15);

	const awaDeg = $derived(w.awa == null ? null : normPi(w.awa) / D2R);
	const twaDeg = $derived(w.twa == null ? null : normPi(w.twa) / D2R);
	const hdgTxt = $derived(bow == null ? '—' : String(Math.round(((bow % 360) + 360) % 360) % 360).padStart(3, '0'));
	const POS = [
		{ x: 4, y: 14, r: false },
		{ x: 296, y: 14, r: true },
		{ x: 4, y: 270, r: false },
		{ x: 296, y: 270, r: true }
	];
</script>

<svg viewBox="0 0 300 300" class="zs" role="img" aria-label="SailSteer">
	<!-- Außenring mit Teilung -->
	<circle cx={C} cy={C} r={RO} fill="none" stroke="var(--btn-hi)" stroke-width="15" />
	{#each outer as d}
		{@const major = d % 45 === 0}
		{@const [x0, y0] = pt(d, RO - (major ? 4 : 1.5))}
		{@const [x1, y1] = pt(d, RO + (major ? 4 : 1.5))}
		<line x1={x0} y1={y0} x2={x1} y2={y1} stroke="var(--text)" stroke-width={major ? 2.5 : 3} stroke-linecap="round" opacity={major ? 0.85 : 0.4} />
	{/each}
	<!-- Am-Wind-Band oben: rot Backbord, grün Steuerbord, nach außen kräftiger -->
	<path d={arc(-s1, -s1 / 2, RO)} stroke="var(--alarm)" stroke-width="15" fill="none" />
	<path d={arc(-s1 / 2, 0, RO)} stroke="var(--alarm)" stroke-width="15" fill="none" opacity="0.45" />
	<path d={arc(0, s1 / 2, RO)} stroke="var(--ok)" stroke-width="15" fill="none" opacity="0.45" />
	<path d={arc(s1 / 2, s1, RO)} stroke="var(--ok)" stroke-width="15" fill="none" />
	<!-- Innenfläche und heller Kompassring (Kurs oben) -->
	<circle cx={C} cy={C} r={RC - 9} fill="var(--panel-2)" />
	<circle cx={C} cy={C} r={RC} class="cring" fill="none" stroke="var(--text)" stroke-width="17" />
	{#each marks as m}
		{@const [x, y] = pt(m.at, RC)}
		<text {x} {y} class="rl" transform="rotate({m.at} {x} {y})" dy="4">{m.txt}</text>
	{/each}
	{#each Array.from({ length: 36 }, (_, i) => i * 10).filter((b) => b % 30) as b}
		{@const [x, y] = pt(bow == null ? b : b - bow, RC)}
		<circle cx={x} cy={y} r="1.6" fill="var(--panel)" />
	{/each}
	<!-- Rumpfumriss -->
	<path d="M138 {C + 92} C132 {C + 20} 134 {C - 40} 150 {C - 92} M162 {C + 92} C168 {C + 20} 166 {C - 40} 150 {C - 92}" fill="none" stroke="var(--muted)" stroke-width="3" opacity="0.6" />
	<!-- Laylines als Keile mit gestrichelter Mitte -->
	{#each [[lays?.stbd, 'var(--ok)'], [lays?.port, 'var(--alarm)']] as [a, col]}
		{#if a != null}
			{@const [lx, ly] = pt(a as number, RC - 10)}
			<path d={wedge(a as number, 6, RC - 10)} fill={col as string} opacity="0.35" />
			<line x1={C} y1={C} x2={lx} y2={ly} stroke={col as string} stroke-width="2" stroke-dasharray="6 5" />
		{/if}
	{/each}
	<!-- Pfeil in der Mitte: Kurs über Grund relativ zum Bug, mit frei wählbarem Wert -->
	{#if cur}
	<g transform="rotate({cur.rel} {C} {C})">
		<defs>
			<linearGradient id="zsarrow" x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stop-color="var(--accent)" />
				<stop offset="100%" stop-color="var(--accent)" stop-opacity="0" />
			</linearGradient>
		</defs>
		<path d="M150 {C - 56} L174 {C - 14} L160 {C - 14} L160 {C + 46} L140 {C + 46} L140 {C - 14} L126 {C - 14} Z" fill="url(#zsarrow)" />
	</g>
	{/if}
	<text x={C} y={C + 8} class="big">{center.v}</text>
	<text x={C} y={C + 22} class="cu">{center.label}{center.u ? ` ${center.u}` : ''}</text>
	{#if cur}<text x={C} y={C + 38} class="cur">{cur.txt}</text>{/if}
	{#if xte}<text x={C} y={C + 74} class="xte" class:xw={xte.warn}>XTE {xte.txt}</text>{/if}
	<!-- Ziel als Punkt am Kompassring -->
	{#if destRel != null}
		{@const [dx, dy] = pt(destRel, RC - 14)}
		<circle cx={dx} cy={dy} r="7" fill="var(--warn)" stroke="var(--panel)" stroke-width="1.5" />
	{/if}
	<!-- Windmarken am Außenring: A heller, T dunkler -->
	{#if twaDeg != null}
		{@const [tx, ty] = pt(twaDeg, RO + 3)}
		<polygon points={tri(twaDeg, RO - 12, RO + 13, 9)} fill="color-mix(in srgb, var(--accent) 60%, #000)" />
		<text x={tx} y={ty + 4} class="mk">T</text>
	{/if}
	{#if awaDeg != null}
		{@const [ax, ay] = pt(awaDeg, RO + 3)}
		<polygon points={tri(awaDeg, RO - 12, RO + 13, 9)} fill="var(--accent)" />
		<text x={ax} y={ay + 4} class="mk">A</text>
	{/if}
	<!-- Kurs oben im Kasten mit Strichmarken -->
	<polygon points="{C - 6},{C - RO - 6} {C + 6},{C - RO - 6} {C},{C - RO + 4}" fill="var(--warn)" />
	<rect x={C - 24} y={C - RC - 12} width="48" height="24" rx="5" fill="var(--panel)" stroke="var(--line)" />
	<text x={C} y={C - RC + 6} class="hdg">{hdgTxt}</text>
	<!-- Ecken -->
	{#each corners.slice(0, 4) as k, i}
		{@const p = POS[i]}
		<text x={p.x} y={p.y} class="cl" class:r={p.r}>{k.label}{k.u ? ` ${k.u}` : ''}</text>
		<text x={p.x} y={p.y + 22} class="cv" class:r={p.r}>{k.v}</text>
	{/each}
	{#if calc}<text x={C} y="298" class="calc">{t('true wind calculated')}</text>{/if}
</svg>

<style>
	.zs { width: 100%; max-width: 340px; display: block; margin: 0 auto; }
	text { font-family: inherit; font-variant-numeric: tabular-nums; }
	.rl { fill: var(--panel); font-size: 10.5px; font-weight: 800; text-anchor: middle; }
	.cring { opacity: 0.88; }
	/* Nacht: heller Ring würde blenden */
	:global([data-theme='night']) .cring { opacity: 0.4; }
	.mk { fill: var(--panel); font-size: 10px; font-weight: 800; text-anchor: middle; }
	.hdg { fill: var(--text); font-size: 17px; font-weight: 800; text-anchor: middle; }
	.big { fill: var(--text); font-size: 26px; font-weight: 800; text-anchor: middle; paint-order: stroke; stroke: var(--panel-2); stroke-width: 3px; }
	.cu { fill: var(--muted); font-size: 9.5px; font-weight: 800; letter-spacing: 0.6px; text-anchor: middle; }
	.cl { fill: var(--muted); font-size: 11px; font-weight: 800; letter-spacing: 0.8px; }
	.cv { fill: var(--text); font-size: 20px; font-weight: 800; }
	.r { text-anchor: end; }
	.cur { fill: var(--accent); font-size: 10.5px; font-weight: 800; text-anchor: middle; paint-order: stroke; stroke: var(--panel-2); stroke-width: 3px; }
	.xte { fill: var(--text); font-size: 11px; font-weight: 700; text-anchor: middle; }
	.xte.xw { fill: var(--warn); }
	.calc { fill: var(--warn); font-size: 9px; text-anchor: middle; font-weight: 600; }
</style>
