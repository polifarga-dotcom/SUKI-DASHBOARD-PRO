<script lang="ts">
	// Eigene Karten (MBTiles) auf dem Pi hochladen und den Ordner charts/ verwalten. Jede Karte erscheint oben als Ebene.
	import { onMount } from 'svelte';
	import { charts, loadCharts, mkdir, rename, remove, uploadCharts } from '../chart/charts.svelte';
	import { t } from '../lib/i18n.svelte';
	import { provider, showChart } from '../chart/layers.svelte';
	import Icon from './Icon.svelte';

	let target = ''; // Zielordner des nächsten Uploads
	let input: HTMLInputElement;
	let msg = $state('');
	// aufgeklappte Ordner; alles andere zu (nur oberste Ebene sichtbar)
	let openDirs = $state<string[]>([]);
	const parents = (p: string) => p.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'));
	const shown = $derived(charts.tree.filter((it) => parents(it.path).every((d) => openDirs.includes(d))));
	const isOpen = (p: string) => openDirs.includes(p);
	const toggle = (p: string) => (openDirs = isOpen(p) ? openDirs.filter((x) => x !== p && !x.startsWith(p + '/')) : [...openDirs, p]);
	const reveal = (p: string) => p && (openDirs = [...new Set([...openDirs, ...parents(p + '/x')])]);
	const nCharts = (p: string) => charts.tree.filter((x) => x.chart && x.path.startsWith(p + '/')).length;
	onMount(loadCharts);

	const depth = (p: string) => p.split('/').length - 1;
	const base = (p: string) => p.split('/').pop()!;
	// Ordnergröße = Summe aller Dateien darunter
	const dirSize = (p: string) => charts.tree.reduce((s, x) => (!x.dir && (!p || x.path.startsWith(p + '/')) ? s + x.size : s), 0);
	// knapp: unter 15 GB oder unter 10 % frei (große Karten-ZIPs brauchen beim Entpacken doppelt Platz)
	const low = $derived(charts.ok && charts.free > 0 && (charts.free < 15e9 || (charts.total > 0 && charts.free / charts.total < 0.1)));
	const mb = (b: number) => (b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.max(0.1, b / 1e6).toFixed(1) + ' MB');

	function pick(folder: string) {
		target = folder;
		reveal(folder);
		input.value = '';
		input.click();
	}
	async function upload() {
		const files = [...(input.files ?? [])];
		if (!files.length) return;
		msg = await uploadCharts(target, files);
	}
	async function newFolder(parent: string) {
		const n = prompt(t('New folder name'))?.trim();
		if (n && !(await mkdir((parent ? parent + '/' : '') + n))) msg = charts.error;
		else reveal(parent);
	}
	// nur den Namen ändern (Verschieben hat einen eigenen Knopf); Endung .mbtiles bleibt erhalten.
	// busy + Existenzprüfung: Safari löst den Knopf nach Enter im Dialog manchmal ein zweites Mal aus (alter Pfad → Fehler)
	let busy = false;
	async function ren(p: string, dir: boolean) {
		if (busy) return;
		(document.activeElement as HTMLElement | null)?.blur();
		const ext = dir ? '' : (/\.mbtiles$/i.exec(p)?.[0] ?? '');
		const old = base(p).slice(0, base(p).length - ext.length);
		const n = prompt(t('New name'), old)?.trim().replace(/\.mbtiles$/i, '');
		if (!n || n === old || !charts.tree.some((x) => x.path === p)) return;
		busy = true;
		msg = (await rename(p, (dirOf(p) ? dirOf(p) + '/' : '') + n + ext)) ? '' : charts.error;
		busy = false;
	}
	// Verschieben: Zielordner per Auswahlliste (alle Ordner außer dem eigenen, Unterordnern und dem jetzigen Ort)
	let moving = $state<string | null>(null);
	const dirOf = (p: string) => p.split('/').slice(0, -1).join('/');
	const targets = (p: string) => ['', ...charts.tree.filter((x) => x.dir && !x.cm93).map((x) => x.path)].filter((f) => f !== dirOf(p) && f !== p && !f.startsWith(p + '/'));
	async function move(p: string, dest: string) {
		moving = null;
		if (!(await rename(p, (dest ? dest + '/' : '') + base(p)))) msg = charts.error;
		else reveal(dest);
	}
	async function del(p: string, dir: boolean) {
		const n = dir ? charts.tree.filter((x) => x.chart && x.path.startsWith(p + '/')).length : 0;
		const q = dir ? t('Delete folder “{f}” with {n} chart(s) on the Pi? This cannot be undone.', { f: p, n }) : t('Delete chart “{f}” on the Pi? This cannot be undone.', { f: p });
		if (confirm(q) && !(await remove(p))) msg = charts.error;
	}
</script>

<section>
	<div class="title"><b>{t('Own charts')}</b>{#if charts.ok}<span class="small num" class:muted={!low} class:err={low}>{t('{s} free on the Pi', { s: mb(charts.free) })}{#if charts.total} · {t('{s} used', { s: mb(dirSize('')) })}{/if}</span>{/if}</div>
	{#if low}<div class="small err">{t('Little space left on the Pi. Delete charts you no longer need before uploading more – a ZIP needs about twice its size while it is unpacked.')}</div>{/if}
	<div class="muted small">{t('Raster MBTiles (png/jpg/webp) are stored on the Pi in the folder “charts” and appear above as layers. KAP/BSB charts, GeoTIFF and ZIP files with them are converted to MBTiles on the Pi. Vector MBTiles are not supported.')}</div>
	<input type="file" accept=".mbtiles,.kap,.tif,.tiff,.zip" multiple hidden bind:this={input} onchange={upload} />
	<div class="btns">
		<button disabled={!!charts.upload} onclick={() => pick('')}><Icon name="upload" size={14} /> {t('Upload charts')}</button>
		<button onclick={() => newFolder('')}><Icon name="folder" size={14} /> {t('New folder')}</button>
	</div>
	{#if charts.upload}
		<div class="small">{t('Uploading {f} …', { f: charts.upload.name })} <span class="num">{Math.round(charts.upload.pct * 100)} %</span></div>
		<progress value={charts.upload.pct}></progress>
	{/if}
	{#each charts.jobs as j (j.id)}
		<div class="small" class:err={j.state === 'error'}>
			{#if j.state === 'queued'}{t('Waiting to convert {f}', { f: j.name })}{:else if j.state === 'converting'}{t('Converting {f} on the Pi …', { f: j.name })}{:else if j.state === 'done'}{t('Converted {f}', { f: j.name })}{:else}{t('Conversion of {f} failed', { f: j.name })}{/if}
			{#if j.msg}<span class="muted"> · {j.msg}</span>{/if}
		</div>
	{/each}
	{#if msg}<div class="small err">{msg}</div>{/if}
	{#if !charts.ok}<div class="muted small">{t('Chart server not reachable')}</div>{:else if !charts.tree.length}<div class="muted small">{t('No own charts yet.')}</div>{/if}
	{#each shown as it (it.path)}
		<div class="item" style="padding-left:{depth(it.path) * 16}px">
			<div class="row">
				{#if it.dir && !it.cm93}
					<button class="nm plain" onclick={() => toggle(it.path)} aria-expanded={isOpen(it.path)}>
						<span class="chev" class:open={isOpen(it.path)}><Icon name="chevronRight" size={14} /></span><Icon name="folder" size={14} /> {base(it.path)}
						<span class="muted small num">({nCharts(it.path)} · {mb(dirSize(it.path))})</span>
					</button>
				{:else}
					<span class="nm">{#if it.dir}<Icon name="folder" size={14} />{:else}<Icon name="map" size={14} />{/if} {base(it.path)}</span>
				{/if}
				<span class="acts">
					{#if it.dir && !it.cm93}
						<button class="mini" disabled={!!charts.upload} onclick={() => pick(it.path)} aria-label={t('Upload charts')} title={t('Upload charts')}><Icon name="upload" size={14} /></button>
						<button class="mini" onclick={() => newFolder(it.path)} aria-label={t('New folder')} title={t('New folder')}><Icon name="plus" size={14} /></button>
					{/if}
					{#if it.chart && !it.chart.error && provider(it.chart.id)?.center}<button class="mini" onclick={() => showChart(provider(it.chart!.id)!)} aria-label={t('Show on map')} title={t('Show on map')}><Icon name="pin" size={14} /></button>{/if}
					<button class="mini" onclick={() => (moving = moving === it.path ? null : it.path)} aria-expanded={moving === it.path}>{t('Move')}</button>
					<button class="mini" onclick={() => ren(it.path, it.dir)}>{t('Rename')}</button>
					<button class="mini" onclick={() => del(it.path, it.dir)} aria-label={t('Delete')} title={t('Delete')}><Icon name="trash" size={14} /></button>
				</span>
			</div>
			{#if moving === it.path}
				<select aria-label={t('Move to …')} onchange={(e) => move(it.path, e.currentTarget.value.slice(1))}>
					<option value="" disabled selected>{t('Move to …')}</option>
					{#each targets(it.path) as f}<option value={'/' + f}>{f || t('Main folder')}</option>{/each}
				</select>
			{/if}
			{#if it.cm93}<div class="muted small">{t('CM93 vector charts – shown above as layer “CM93 vector charts”.')}</div>{/if}
			{#if !it.dir}
				<div class="muted small num">
					{mb(it.size)}{#if it.chart && !it.chart.error} · {it.chart.name} · {it.chart.format} · z{it.chart.minzoom}–{it.chart.maxzoom}{/if}
				</div>
				{#if it.chart?.error}<div class="small err">{it.chart.error}</div>{/if}
			{/if}
		</div>
	{/each}
</section>

<style>
	section { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
	.title { display: flex; justify-content: space-between; align-items: center; }
	.btns { display: flex; gap: 6px; flex-wrap: wrap; }
	.item { display: flex; flex-direction: column; gap: 2px; }
	.row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; }
	.nm { flex: 1 1 160px; min-width: 0; display: inline-flex; justify-content: flex-start; gap: 6px; align-items: center; font-size: 13px; font-weight: 600; word-break: break-all; }
	.acts { margin-left: auto; }
	select { align-self: flex-start; max-width: 100%; }
	.plain { background: transparent; border: 0; padding: 0; min-height: 28px; cursor: pointer; color: inherit; text-align: left; }
	.chev { display: inline-flex; transition: transform 0.15s; }
	.chev.open { transform: rotate(90deg); }
	.acts { display: flex; gap: 4px; flex-shrink: 0; }
	.mini { min-height: 28px; padding: 2px 8px; font-size: 12px; }
	progress { width: 100%; accent-color: var(--accent); }
	.small { font-size: 12px; }
	.muted { color: var(--muted); }
	.err { color: var(--alarm); }
</style>
