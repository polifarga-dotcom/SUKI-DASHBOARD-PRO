<script lang="ts">
	// Eine Instrumenten-Box (Instrumente-Tab und frei auf der Karte, gleiches Aussehen)
	import { BOXES, type Box, type Wind } from '../lib/instruments';
	import { nmUnit } from '../lib/geo';

	let { id, w }: { id: string; w: Wind } = $props();
	const b = $derived(BOXES.find((x) => x.id === id)!);
	// w ist bei jedem Takt ein neues Objekt → Wert und Farbe werden neu gelesen
	const v = $derived(b.value(w));
	const lvl = $derived.by(() => {
		void w; // pro Takt neu lesen (level liest SignalK-Werte direkt)
		return b.level?.();
	});
	const unit = (u: Box['unit']) => {
		const s = typeof u === 'function' ? u() : u;
		return s === 'nm' ? nmUnit() : s;
	};
</script>

<div class="box" class:wide={id === 'pos'} class:ok={lvl === 'ok'} class:warn={lvl === 'warn'} class:alarm={lvl === 'alarm'}>
	<div class="bl">
		<span>{b.label}</span>
		{#if b.calc?.(w)}<span class="calc">calc</span>{/if}
	</div>
	<div class="bv num" class:posv={id === 'pos'}>{v}{#if unit(b.unit)}<span class="bu">{unit(b.unit)}</span>{/if}</div>
</div>

<style>
	.box { background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; padding: 6px 10px 8px; min-height: 70px; height: 100%; box-sizing: border-box; display: flex; flex-direction: column; justify-content: space-between; }
	.bl { display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; font-weight: 800; letter-spacing: 0.8px; color: var(--muted); }
	.calc { font-size: 9.5px; font-weight: 700; color: var(--warn); letter-spacing: 0; border: 1px solid var(--warn); border-radius: 4px; padding: 0 4px; }
	.bv { font-size: 30px; font-weight: 800; line-height: 1.05; text-align: right; color: var(--text); white-space: nowrap; }
	/* Hintergrund nach Grenzwert (Rigg, Motortemperatur): grün unter Warnung, orange Warnung, rot Alarm */
	.box.ok { border-color: color-mix(in srgb, var(--ok) 55%, var(--line)); background: color-mix(in srgb, var(--ok) 12%, var(--panel-2)); }
	.box.warn { border-color: var(--warn); background: color-mix(in srgb, var(--warn) 18%, var(--panel-2)); }
	.box.warn .bv { color: var(--warn); }
	.box.alarm { border-color: var(--alarm); background: color-mix(in srgb, var(--alarm) 18%, var(--panel-2)); }
	.box.alarm .bv { color: var(--alarm); }
	.bv.posv { font-size: 19px; white-space: pre-line; line-height: 1.2; }
	.bu { font-size: 12px; font-weight: 600; color: var(--muted); margin-left: 4px; }
</style>
