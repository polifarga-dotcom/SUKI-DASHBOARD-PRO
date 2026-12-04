<script lang="ts">
	// Polare: Diagramm, Tabelle bearbeiten, skalieren, Import (PredictWind/Tabelle) und Export. Gespeichert wird auf dem Pi.
	import { boat, savePolar, boatName } from '../data/boat.svelte';
	import { parsePolar, toGrid, fromGrid, toPredictWind, toTable, scalePolar, bestAngles, type Grid } from '../lib/polar';
	import { download } from '../chart/anchorExport';
	import { t } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';

	let grid = $state<Grid | null>(null);
	let dirty = $state(false);
	let msg = $state('');
	let hidden = $state<number[]>([]); // ausgeblendete TWS im Diagramm
	let scale = $state(100);
	// Arbeitskopie aus der gespeicherten Polare, solange nichts geändert ist
	$effect(() => {
		const p = boat.polar;
		if (!dirty) grid = p ? toGrid(p) : null;
	});
	const polar = $derived(grid ? fromGrid(grid) : null);

	// ── Diagramm (halbe Polare, 0° oben) ──
	const R = 170, CX = 24, CY = 190;
	const maxV = $derived(polar ? Math.max(2, Math.ceil(Math.max(...polar.rows.flatMap((r) => r.bsp)) / 2) * 2) : 10);
	const xy = (a: number, v: number) => {
		const r = (v / maxV) * R, rad = (a * Math.PI) / 180;
		return [CX + r * Math.sin(rad), CY - r * Math.cos(rad)];
	};
	const color = (j: number, n: number) => `hsl(${(195 + (j * 300) / Math.max(1, n)) % 360} 75% 55%)`;
	const curves = $derived(
		polar
			? polar.rows.map((r, j) => {
					const b = bestAngles(polar, r.tws);
					return {
						tws: r.tws,
						c: color(j, polar.rows.length),
						d: r.twa.map((a, i) => `${i ? 'L' : 'M'}${xy(a, r.bsp[i]).map((x) => x.toFixed(1)).join(' ')}`).join(''),
						up: xy(b.up.twa, b.up.bsp),
						down: xy(b.down.twa, b.down.bsp),
						b
					};
				})
			: []
	);

	// ── Bearbeiten ──
	const touch = () => ((dirty = true), (msg = ''));
	function setNum(e: Event, f: (v: number) => void) {
		const v = Number((e.currentTarget as HTMLInputElement).value.replace(',', '.'));
		if (Number.isFinite(v)) f(v), touch();
	}
	function addTws() {
		if (!grid) return;
		grid.tws.push((grid.tws.at(-1) ?? 0) + 4);
		grid.v.forEach((row) => row.push(row.at(-1) ?? 0));
		touch();
	}
	function addTwa() {
		if (!grid) return;
		grid.twa.push(Math.min(180, (grid.twa.at(-1) ?? 0) + 10));
		grid.v.push([...(grid.v.at(-1) ?? grid.tws.map(() => 0))]);
		touch();
	}
	function delTws(j: number) {
		if (!grid || grid.tws.length < 2) return;
		grid.tws.splice(j, 1);
		grid.v.forEach((row) => row.splice(j, 1));
		touch();
	}
	function delTwa(i: number) {
		if (!grid || grid.twa.length < 3) return;
		grid.twa.splice(i, 1);
		grid.v.splice(i, 1);
		touch();
	}
	function applyScale() {
		if (!polar || !(scale > 10 && scale < 200)) return;
		grid = toGrid(scalePolar(polar, scale / 100));
		scale = 100;
		touch();
	}
	function problem(g: Grid) {
		const uniq = (a: number[]) => new Set(a).size === a.length;
		if (g.tws.length < 1 || g.twa.length < 2) return t('At least one wind speed and two angles are needed.');
		if (!uniq(g.tws) || g.tws.some((x) => !(x > 0 && x <= 80))) return t('Wind speeds must be different and between 0 and 80 kn.');
		if (!uniq(g.twa) || g.twa.some((x) => !(x >= 0 && x <= 180))) return t('Angles must be different and between 0 and 180°.');
		if (g.v.flat().some((x) => !(x >= 0 && x <= 60))) return t('Boat speeds must be between 0 and 60 kn.');
		return '';
	}
	async function save() {
		if (!grid) return;
		const err = problem(grid);
		if (err) return (msg = err);
		dirty = false;
		msg = (await savePolar(toPredictWind(fromGrid(grid)))) ? t('Polar saved.') : t('Saving failed');
	}
	function discard() {
		dirty = false;
		msg = '';
		grid = boat.polar ? toGrid(boat.polar) : null;
	}
	async function pick(e: Event) {
		const input = e.currentTarget as HTMLInputElement, f = input.files?.[0];
		input.value = '';
		if (!f) return;
		const p = parsePolar(await f.text());
		if (!p) return (msg = t('This file is not a polar table.'));
		grid = toGrid(p);
		touch();
		msg = t('Imported “{f}” – check and save.', { f: f.name });
	}
	function newPolar() {
		grid = { tws: [6, 10, 15, 20], twa: [45, 60, 90, 120, 150, 180], v: [45, 60, 90, 120, 150, 180].map(() => [0, 0, 0, 0]) };
		touch();
	}
	const fname = (ext: string) => `${boatName().replace(/[^\w-]+/g, '-')}-polar.${ext}`;
</script>

<section>
	<b>{t('Polar')}</b>
	<div class="muted small">{t('Boat speed per true wind angle and wind speed. Used for laylines, target speed and passage planning. Stored on the Pi for all devices.')}</div>
	<div class="btnrow">
		<label class="filebtn"><Icon name="upload" size={14} /> {t('Import')}<input type="file" accept=".txt,.csv,.pol,text/plain,text/csv" onchange={pick} /></label>
		{#if polar}
			<button class="mini" onclick={() => download(toPredictWind(polar), fname('txt'), 'text/plain')}><Icon name="download" size={14} /> PredictWind (.txt)</button>
			<button class="mini" onclick={() => download(toTable(polar, ';'), fname('csv'), 'text/csv')}><Icon name="download" size={14} /> {t('Table')} (.csv)</button>
			<button class="mini" onclick={() => download(toTable(polar), fname('pol'), 'text/plain')}><Icon name="download" size={14} /> OpenCPN / qtVlm (.pol)</button>
		{:else}
			<button class="mini" onclick={newPolar}><Icon name="plus" size={14} /> {t('New table')}</button>
		{/if}
	</div>
	<div class="muted small">{t('Import reads PredictWind files and tables with a header row “TWA/TWS 6 8 10 …” (OpenCPN, qtVlm, Expedition, Excel with semicolon).')}</div>
	{#if msg}<div class="small msg">{msg}</div>{/if}
	{#if dirty}
		<div class="btnrow save">
			<span class="small">{t('Unsaved changes')}</span>
			<button class="mini primary" onclick={save}><Icon name="save" size={14} /> {t('Save to Pi')}</button>
			<button class="mini" onclick={discard}>{t('Discard')}</button>
		</div>
	{/if}
</section>

{#if polar && grid}
	<section>
		<b>{t('Polar diagram')}</b>
		<div class="chart">
			<svg viewBox="0 0 {CX + R + 30} {CY * 2}" role="img" aria-label={t('Polar diagram')}>
				{#each Array.from({ length: maxV / 2 }, (_, k) => (k + 1) * 2) as v}
					<path d="M{CX} {CY - (v / maxV) * R} A{(v / maxV) * R} {(v / maxV) * R} 0 0 1 {CX} {CY + (v / maxV) * R}" class="ring" />
					<text x={CX + 3} y={CY - (v / maxV) * R + 11} class="lbl">{v}</text>
				{/each}
				{#each [0, 30, 45, 60, 90, 120, 135, 150, 180] as a}
					{@const [x, y] = xy(a, maxV)}
					<line x1={CX} y1={CY} x2={x} y2={y} class="spoke" />
					<text x={xy(a, maxV * 1.07)[0]} y={xy(a, maxV * 1.07)[1] + 4} class="lbl" text-anchor="middle">{a}°</text>
				{/each}
				{#each curves as c}
					{#if !hidden.includes(c.tws)}
						<path d={c.d} fill="none" stroke={c.c} stroke-width="2" />
						<circle cx={c.up[0]} cy={c.up[1]} r="3.5" fill={c.c}><title>{t('Best upwind {a}° · {v} kn', { a: c.b.up.twa, v: c.b.up.bsp.toFixed(1) })}</title></circle>
						<circle cx={c.down[0]} cy={c.down[1]} r="3.5" fill={c.c}><title>{t('Best downwind {a}° · {v} kn', { a: c.b.down.twa, v: c.b.down.bsp.toFixed(1) })}</title></circle>
					{/if}
				{/each}
			</svg>
			<div class="legend">
				{#each curves as c}
					<button class="lg" class:off={hidden.includes(c.tws)} onclick={() => (hidden = hidden.includes(c.tws) ? hidden.filter((x) => x !== c.tws) : [...hidden, c.tws])}>
						<i style="background:{c.c}"></i>
						<span class="num">{c.tws} kn</span>
						<span class="muted small num">↑ {c.b.up.twa}° {c.b.up.bsp.toFixed(1)} · ↓ {c.b.down.twa}° {c.b.down.bsp.toFixed(1)}</span>
					</button>
				{/each}
				<div class="muted small">{t('Dots: best angle for VMG upwind and downwind. Tap a wind speed to hide it.')}</div>
			</div>
		</div>
	</section>
{/if}

{#if grid}
	<section>
		<b>{t('Table (boat speed in kn)')}</b>
		<div class="btnrow">
			<label class="scale">{t('Scale all speeds')} <input type="number" min="50" max="150" step="1" bind:value={scale} /> %</label>
			<button class="mini" onclick={applyScale} disabled={scale === 100}>{t('Apply')}</button>
			<span class="muted small">{t('e.g. 90 % when loaded for a passage')}</span>
		</div>
		<div class="tbl scroll-x">
			<table>
				<thead>
					<tr>
						<th class="corner">TWA \ TWS</th>
						{#each grid.tws as w, j}
							<th><input class="hd num" type="text" inputmode="decimal" value={w} onchange={(e) => setNum(e, (v) => (grid!.tws[j] = v))} /><button class="x" title={t('Remove')} aria-label={t('Remove')} onclick={() => delTws(j)}><Icon name="x" size={11} /></button></th>
						{/each}
						<th><button class="mini" onclick={addTws} title={t('Add wind speed')} aria-label={t('Add wind speed')}><Icon name="plus" size={13} /></button></th>
					</tr>
				</thead>
				<tbody>
					{#each grid.twa as a, i}
						<tr>
							<th><input class="hd num" type="text" inputmode="decimal" value={a} onchange={(e) => setNum(e, (v) => (grid!.twa[i] = v))} /><button class="x" title={t('Remove')} aria-label={t('Remove')} onclick={() => delTwa(i)}><Icon name="x" size={11} /></button></th>
							{#each grid.tws as _, j}
								<td><input class="num" type="text" inputmode="decimal" value={grid.v[i][j]} onchange={(e) => setNum(e, (v) => (grid!.v[i][j] = v))} /></td>
							{/each}
						</tr>
					{/each}
					<tr><th><button class="mini" onclick={addTwa} title={t('Add angle')} aria-label={t('Add angle')}><Icon name="plus" size={13} /></button></th></tr>
				</tbody>
			</table>
		</div>
		<div class="btnrow">
			{#if !dirty}<button class="mini" onclick={() => confirm(t('Remove the polar?')) && savePolar(null)}><Icon name="trash" size={14} /> {t('Remove polar')}</button>{/if}
		</div>
	</section>
{/if}

<style>
	section { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; max-width: 900px; }
	.small { font-size: 12px; }
	.mini { min-height: 28px; padding: 2px 8px; }
	.btnrow { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
	.btnrow.save { background: color-mix(in srgb, var(--warn) 14%, transparent); border-radius: 8px; padding: 6px 8px; }
	.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
	.msg { font-weight: 600; }
	.filebtn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line); border-radius: 8px; padding: 4px 10px; min-height: 28px; cursor: pointer; background: var(--btn); font-size: 13px; }
	.filebtn input { display: none; }
	.chart { display: flex; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
	.chart svg { width: min(100%, 260px); flex: none; }
	.ring, .spoke { fill: none; stroke: var(--line); stroke-width: 1; }
	.lbl { fill: var(--muted); font-size: 9px; }
	.legend { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 200px; }
	.lg { justify-content: flex-start; gap: 8px; min-height: 30px; border: 0; background: transparent; text-align: left; flex-wrap: wrap; }
	.lg.off { opacity: 0.35; }
	.lg i { width: 14px; height: 4px; border-radius: 2px; flex: none; }
	.scale { display: flex; align-items: center; gap: 6px; font-size: 13px; }
	.scale input { width: 64px; }
	.tbl { overflow-x: auto; }
	table { border-collapse: collapse; font-size: 12px; }
	th, td { border: 1px solid var(--line); padding: 1px; text-align: center; white-space: nowrap; }
	th.corner { font-size: 10px; color: var(--muted); padding: 2px 4px; }
	thead th, tbody th { background: color-mix(in srgb, var(--accent) 8%, transparent); }
	input.num { width: 44px; text-align: right; font: inherit; color: var(--text); background: transparent; border: 0; padding: 3px 4px; min-height: 0; }
	input.num:focus { outline: 2px solid var(--accent); background: var(--btn); }
	input.hd { font-weight: 700; width: 38px; }
	.x { min-height: 0; padding: 1px; border: 0; background: transparent; color: var(--muted); vertical-align: middle; }
</style>
