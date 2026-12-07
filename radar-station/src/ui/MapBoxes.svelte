<script lang="ts">
	// Instrumenten-Boxen frei auf der Karte: einzeln verschiebbar (Maus/Finger), Lage je Gerät auf dem Pi
	import { onMount } from 'svelte';
	import { readWind, BOXES, type Wind } from '../lib/instruments';
	import { mapBoxes, saveMapBoxes } from '../data/devprefs.svelte';
	import InstBox from './InstBox.svelte';
	import { t } from '../lib/i18n.svelte';

	let w: Wind = $state(readWind());
	let area: HTMLDivElement;
	let size = $state({ w: 0, h: 0 });
	onMount(() => {
		const iv = setInterval(() => (w = readWind()), 500);
		const ro = new ResizeObserver(() => (size = { w: area.clientWidth, h: area.clientHeight }));
		ro.observe(area);
		return () => (clearInterval(iv), ro.disconnect());
	});
	const shown = $derived(mapBoxes.ids.filter((id) => BOXES.some((b) => b.id === id)));
	const bw = (id: string) => (id === 'pos' ? 200 : 130);
	const BH = 74;
	// linke obere Ecke in px, so begrenzt, dass die Box ganz sichtbar bleibt
	const place = (id: string) => {
		const [x, y] = mapBoxes.pos[id] ?? [0.01, 0.08];
		return [Math.max(0, Math.min(x * size.w, size.w - bw(id))), Math.max(0, Math.min(y * size.h, size.h - BH))];
	};

	let drag: { id: string; dx: number; dy: number } | null = null;
	function down(e: PointerEvent, id: string) {
		e.stopPropagation();
		const [px, py] = place(id);
		const r = area.getBoundingClientRect();
		drag = { id, dx: e.clientX - r.left - px, dy: e.clientY - r.top - py };
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function move(e: PointerEvent) {
		if (!drag || !size.w || !size.h) return;
		const r = area.getBoundingClientRect();
		const x = Math.max(0, Math.min(e.clientX - r.left - drag.dx, size.w - bw(drag.id)));
		const y = Math.max(0, Math.min(e.clientY - r.top - drag.dy, size.h - BH));
		mapBoxes.pos[drag.id] = [x / size.w, y / size.h];
	}
	function up() {
		if (drag) saveMapBoxes();
		drag = null;
	}
</script>

<div class="area" bind:this={area}>
	{#each shown as id (id)}
		{@const [x, y] = place(id)}
		<div
			class="mb"
			style="left:{x}px; top:{y}px; width:{bw(id)}px"
			role="group"
			aria-label={t('Instrument box, drag to move')}
			title={t('Drag to move')}
			onpointerdown={(e) => down(e, id)}
			onpointermove={move}
			onpointerup={up}
			onpointercancel={up}
			onwheel={(e) => e.stopPropagation()}
			ondblclick={(e) => e.stopPropagation()}
			oncontextmenu={(e) => e.stopPropagation()}
		>
			<InstBox {id} {w} />
		</div>
	{/each}
</div>

<style>
	.area { position: absolute; inset: 0; pointer-events: none; z-index: 12; overflow: hidden; }
	.mb { position: absolute; pointer-events: auto; touch-action: none; cursor: grab; user-select: none; box-shadow: 0 3px 12px rgb(0 0 0 / 35%); border-radius: 10px; }
	.mb:active { cursor: grabbing; }
</style>
