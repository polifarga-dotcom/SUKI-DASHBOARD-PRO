<script lang="ts">
	// Küstenwache: Einstellungen (gelten bordweit, gespeichert auf dem Pi) und Küsten-/Tiefendaten (nur per Knopf aktualisieren)
	import { t, isDe } from '../lib/i18n.svelte';
	import { dec } from '../lib/geo';
	import { coastw, saveCoastCfg, coastData, updateCoastData, type CoastCfg, type CoastData } from '../data/coastwatch.svelte';

	let cfg = $state<CoastCfg | null>(null);
	let data = $state<CoastData | null>(null);
	let msg = $state('');
	// erst übernehmen, wenn der Pi geantwortet hat; danach gilt die eigene Eingabe
	$effect(() => {
		if (!cfg && coastw.s?.cfg) cfg = { ...coastw.s.cfg };
	});
	async function loadData() {
		data = await coastData();
	}
	// nur auf running reagieren (nicht auf jedes neue data-Objekt), sonst lädt der Effekt sich selbst in Schleife neu
	const running = $derived(!!data?.running);
	$effect(() => {
		loadData();
		const iv = setInterval(loadData, running ? 3000 : 30e3);
		return () => clearInterval(iv);
	});
	let timer: ReturnType<typeof setTimeout> | undefined;
	function save() {
		clearTimeout(timer);
		timer = setTimeout(async () => (msg = cfg && (await saveCoastCfg(cfg)) ? '' : t('Pi not reachable.')), 500);
	}
	async function update() {
		if (!confirm(t('Download about 5.6 GB of coastline and depth data now? Only on an unlimited connection – never via Starlink Ocean Mode or mobile data at sea.'))) return;
		msg = (await updateCoastData()) ? '' : t('Update already running or Pi not reachable.');
		loadData();
	}
	const date = (ms?: number) => (ms ? new Date(ms).toLocaleDateString(isDe() ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
	const size = (b?: number) => (b == null ? '' : b > 1e9 ? `${dec(b / 1e9, 1)} GB` : `${Math.round(b / 1e6)} MB`);
	const STEP: Record<string, string> = { ne: 'Natural Earth', 'osm-download': 'OSM coastline: download', 'osm-unzip': 'OSM coastline: unpack', 'osm-build': 'OSM coastline: build index', 'gebco-download': 'GEBCO depth: download', 'gebco-check': 'GEBCO depth: check', done: 'done' };
	const SRC: [keyof CoastData['sources'], string, string][] = [
		['osm', 'OpenStreetMap coastline', 'worldwide, mostly 10–50 m accurate'],
		['gebco', 'GEBCO 2026 depth grid', 'worldwide, ~460 m grid'],
		['ne', 'Natural Earth 1:10M', 'fallback, ~1 km']
	];
</script>

<section>
	<b>{t('Coast watch')}</b>
	<div class="muted small">{t('The Pi checks every 10 s along COG at the current SOG whether land or shallow water is reached within the warning time – inside a corridor of ± safety distance and a fan for current and steering. Warnings appear here, on the Mini Dash and the Cabin Watch. An additional safety net – not a chart: rocks, wrecks and small shoals may be missing.')}</div>
	{#if !cfg}
		<div class="warn small">{t('Pi not reachable.')}</div>
	{:else}
		<label class="chk"><input type="checkbox" bind:checked={cfg.on} onchange={save} /> {t('Warn of land and shallow water ahead')}</label>
		<div class="grid">
			<label>{t('Warning')} <span><input type="number" min="1" max="60" bind:value={cfg.warnMin} onchange={save} /> min</span></label>
			<label>{t('Alarm with sound')} <span><input type="number" min="1" max="30" bind:value={cfg.alarmMin} onchange={save} /> min</span></label>
			<label>{t('Safety distance')} <span><input type="number" min="0.05" max="2" step="0.05" bind:value={cfg.safeNm} onchange={save} /> nm</span></label>
			<label>{t('Shallower than')} <span><input type="number" min="0" max="30" step="0.5" bind:value={cfg.minDepth} onchange={save} /> m</span></label>
			<label>{t('Only above')} <span><input type="number" min="0.5" max="6" step="0.5" bind:value={cfg.minKn} onchange={save} /> kn</span></label>
			<label>{t('Fan')} <span>± <input type="number" min="0" max="30" bind:value={cfg.fanDeg} onchange={save} /> °</span></label>
		</div>
		<label class="chk"><input type="checkbox" bind:checked={cfg.leeOn} onchange={save} /> {t('Lee shore at anchor')}</label>
		{#if cfg.leeOn}
			<div class="grid">
				<label>{t('Wind from')} <span><input type="number" min="5" max="60" bind:value={cfg.leeKn} onchange={save} /> kn</span></label>
				<label>{t('Coast closer than')} <span><input type="number" min="100" max="3000" step="50" bind:value={cfg.leeM} onchange={save} /> m</span></label>
			</div>
		{/if}
		<label class="chk"><input type="checkbox" bind:checked={cfg.anchorCircOn} onchange={save} /> {t('Check the anchor circle against the shore when anchoring')}</label>
		<label class="chk"><input type="checkbox" bind:checked={cfg.driftOn} onchange={save} /> {t('Drift warning (slow, engine off, not anchored)')}</label>
		{#if cfg.driftOn}
			<div class="grid"><label>{t('Warn when land within')} <span><input type="number" min="5" max="120" bind:value={cfg.driftMin} onchange={save} /> min</span></label></div>
		{/if}
		<div class="muted small">{t('Entering a harbour: “Approach” in Instruments → Passage silences the corridor warning for 30 min. Below the minimum speed it is off anyway.')}</div>
	{/if}

	<b class="sub">{t('Coastline and depth data on the Pi')}</b>
	{#if data}
		<table class="small">
			<tbody>
				{#each SRC as [k, name, note] (k)}
					<tr><td>{t(name)}<div class="muted">{t(note)}</div></td><td class="num">{date(data.sources[k]?.at)}</td><td class="num">{size(data.sources[k]?.bytes)}</td></tr>
				{/each}
			</tbody>
		</table>
		<div class="small">{t('In use')}: {data.coast === 'osm' ? 'OpenStreetMap' : data.coast === 'ne' ? 'Natural Earth' : t('none')} · {t('Depth')}: {data.depth ? 'GEBCO' : t('none')}</div>
		{#if data.running}
			<div class="small">{t(STEP[data.step] ?? data.step)} … {data.pct} %</div>
			<progress max="100" value={data.pct}></progress>
		{:else if data.error}
			<div class="warn small">{t('Last update failed: {e}', { e: data.error })}</div>
		{/if}
	{/if}
	<button onclick={update} disabled={data?.running}>{t('Update data (~5.6 GB)')}</button>
	<div class="muted small">{t('Only updated with this button – never automatically, because of Starlink costs offshore. Coastlines change little; once a year is plenty.')}</div>
	{#if msg}<div class="warn small">{msg}</div>{/if}
</section>

<style>
	section { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
	.small { font-size: 12px; }
	.sub { margin-top: 6px; }
	.chk { display: flex; gap: 8px; align-items: center; font-size: 13px; }
	.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 6px 12px; font-size: 13px; }
	.grid label { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
	.grid input { width: 64px; font: inherit; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 3px 6px; min-height: 30px; }
	table { border-collapse: collapse; }
	td { padding: 3px 8px 3px 0; vertical-align: top; }
	progress { width: 100%; }
	button { align-self: flex-start; }
	.warn { color: var(--warn); }
</style>
