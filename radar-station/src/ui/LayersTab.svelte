<script lang="ts">
	// Ebenen der Kartenunterlage: Basis, Satellitenbilder, Tiefen, Coral Atlas, Seezeichen; Deckkraft, Reihenfolge,
	// Ausrichtung, Anbieter-Optionen, Presets, Offline-Revier.
	import { onMount } from 'svelte';
	import { settings } from '../lib/settings.svelte';
	import {
		chartCfg,
		providers,
		provider,
		usable,
		moveLayer,
		setOf,
		topLayer,
		showChart,
		savePreset,
		applyPreset,
		deletePreset,
		putOptions
	} from '../chart/layers.svelte';
	import { CORAL_CLASSES, coralState } from '../chart/coralLayer';
	import { tools } from '../radar/tools.svelte';
	import { t } from '../lib/i18n.svelte';
	import { fmtRange } from '../lib/geo';
	import Icon from './Icon.svelte';
	import { wx, fields, wxModel, wxId, isWx, wxAbout, wxRunText, wxRegion, wxErrorText, loadUsage, wxKm } from '../chart/weather.svelte';
	import { SCALES, UNIT, EXTRAS, type WxKind, type WxExtra } from '../chart/wxField';
	import { nr } from '../data/nodered.svelte';
	import { anch, ANCH_COLOR } from '../chart/anchorages.svelte';
	import { coast } from '../chart/coast.svelte';
	import { ROUTE_COLORS } from '../../pi/chart-proxy/routes.mjs';
	import { pwDelete } from '../chart/pw.svelte';
	import PwSync from './PwSync.svelte';
	import MoonCard from './MoonCard.svelte';
	import { charts, loadCharts } from '../chart/charts.svelte';

	let open = $state<string | null>(null);
	// zuletzt gewählter Wetter-Unterreiter (Downloads zuerst)
	let lastWx = $state<'grib' | 'wx'>(settings.layerSub === 'wx' ? 'wx' : 'grib');
	let presetName = $state('');
	let savedPreset = $state(''); // kurz Haken anzeigen nach dem Überschreiben
	function overwrite(name: string) {
		savePreset(name);
		savedPreset = name;
		setTimeout(() => savedPreset === name && (savedPreset = ''), 1500);
	}
	let coralVersion = $state(0);

	const KIND: Record<string, string> = { satellite: 'Satellite', depth: 'Depth', overlay: 'Overlay', base: 'Map' };
	const name = (id: string) => (id === 'coral' ? 'Allen Coral Atlas' : id === 'anch' ? t('Anchorages (OSM + own)') : id === 'ancalarm' ? t('Anchor alarm (position + radius)') : id === 'coast' ? t('Coastline (outline only)') : (provider(id)?.name ?? id));
	const kind = (id: string) => (id === 'coral' ? 'Reef' : id === 'anch' || id === 'ancalarm' ? 'Anchorage' : id === 'coast' ? 'Overlay' : own(id) ? 'Own chart' : KIND[provider(id)?.kind ?? ''] ?? '');
	const pct = (v: number) => `${Math.round(v * 100)} %`;
	// Anzeige oben → unten (oberste Ebene zuerst)
	const allLayers = $derived([...chartCfg.layers].reverse().filter((l) => !isWx(l.id)));
	// lokal = Daten liegen auf dem Pi bzw. kommen von Bord (eigene Karten, CM93, Offline-Tiefe/Küste, Coral-Import, Ankeralarm)
	const isLocal = (id: string) => id === 'coral' || id === 'ancalarm' || provider(id)?.mode === 'local';
	const own = (id: string) => id.startsWith('u_');
	// oberster Ordner jeder eigenen Karte ('' = Hauptordner)
	// CM93 liegt als Ordner (z. B. World/CM93) im Kartenordner → unter dessen Ordner einsortieren
	const folderOf = $derived(
		new Map(
			charts.tree.flatMap((x) =>
				x.chart ? [[x.chart.id, x.path.includes('/') ? x.path.split('/')[0] : '']] : /(^|\/)cm93$/i.test(x.path) ? [['cm93', x.path.includes('/') ? x.path.split('/')[0] : '']] : []
			)
		)
	);
	const inFolder = (id: string) => own(id) || folderOf.has(id);
	const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
	// Typ-Gruppen der Liste
	const GROUPS = [
		['chart', 'Marine charts'],
		['sat', 'Satellite'],
		['depth', 'Depth'],
		['aids', 'Overlays & anchoring'],
		['other', 'Other']
	] as const;
	type Group = (typeof GROUPS)[number][0];
	const groupOf = (id: string): Group => {
		const k = provider(id)?.kind;
		if (own(id) || id === 'cm93' || id === 'noaa_ncds' || provider(id)?.chart) return 'chart';
		if (k === 'satellite') return 'sat';
		if (k === 'depth') return 'depth';
		if (k === 'overlay' || ['coral', 'anch', 'ancalarm', 'coast'].includes(id)) return 'aids';
		return 'other';
	};
	const shown = $derived(
		allLayers.filter((l) => (settings.layerShow === 'all' || isLocal(l.id) === (settings.layerShow === 'local')) && (!settings.layerFavOnly || settings.wxFavs.includes(l.id)))
	);
	const nLocal = $derived(allLayers.filter((l) => isLocal(l.id)).length);
	// OpenSeaMap ist keine Ebene in chartCfg.layers, gehört aber zu den Seekarten (online)
	const withSea = $derived(settings.layerShow !== 'local' && (!settings.layerFavOnly || settings.wxFavs.includes('seamark')));
	// eigene Karten ans Ende der Seekarten, nach Ordner und Name
	const grouped = $derived(
		GROUPS.map(([g, label]) => ({
			g,
			label,
			items: shown
				.filter((l) => groupOf(l.id) === g)
				.sort((a, b) => +inFolder(a.id) - +inFolder(b.id) || (inFolder(a.id) && inFolder(b.id) ? cmp(folderOf.get(a.id) ?? '', folderOf.get(b.id) ?? '') || cmp(name(a.id), name(b.id)) : 0))
		})).filter((x) => x.items.length || (x.g === 'chart' && withSea))
	);
	const isClosed = (g: string) => settings.layerClosed.includes(g);
	const toggleGroup = (g: string) => (settings.layerClosed = isClosed(g) ? settings.layerClosed.filter((x) => x !== g) : [...settings.layerClosed, g]);
	const nFolders = $derived(new Set(folderOf.values()).size);
	// Ordner-Zwischenüberschrift, wenn sich der Ordner gegenüber der vorigen eigenen Karte ändert
	const folderHead = (items: { id: string }[], i: number) => {
		const id = items[i].id;
		if (!inFolder(id) || nFolders < 2) return null;
		const f = folderOf.get(id) ?? '';
		return i > 0 && inFolder(items[i - 1].id) && (folderOf.get(items[i - 1].id) ?? '') === f ? null : f || t('Main folder');
	};
	// Split / Wischvergleich: welches Bild die Liste bearbeitet (B: eigene Grundkarte und Häkchen, sonst wie A)
	let editB = $state(false);
	const ed = $derived(settings.chartSplit !== 'off' && editB ? 1 : 0);
	const isOn = (l: { id: string; on: boolean }) => (ed ? chartCfg.b.on.includes(l.id) : l.on);
	function setOn(l: { id: string; on: boolean }, v: boolean) {
		if (!ed) l.on = v;
		else chartCfg.b.on = v ? [...new Set([...chartCfg.b.on, l.id])] : chartCfg.b.on.filter((x) => x !== l.id);
	}
	const seaOn = () => setOf(ed).seamarks;
	const setSea = (v: boolean) => (ed ? (chartCfg.b.seamarks = v) : (chartCfg.seamarks = v));
	const favCount = (ls: { id: string }[]) => ls.filter((l) => settings.wxFavs.includes(l.id)).length;
	const wxAll = $derived([...chartCfg.layers].reverse().filter((l) => isWx(l.id) && wxModel(l.id)));
	const wxShown = $derived(settings.wxActiveOnly ? wxAll.filter((l) => l.on) : settings.wxFavOnly ? wxAll.filter((l) => settings.wxFavs.includes(l.id)) : wxAll);
	const wxApi = $derived(wxShown.filter((l) => !wxModel(l.id)!.grib));
	const wxGrib = $derived(wxShown.filter((l) => wxModel(l.id)!.grib));
	const apiAll = $derived(wxAll.filter((l) => !wxModel(l.id)!.grib));
	const gribAll = $derived(wxAll.filter((l) => wxModel(l.id)!.grib));
	async function deleteGrib(id: string, name: string) {
		if (confirm(t('Delete the GRIB files of “{n}” on the Pi?', { n: name }))) await pwDelete(wxId(id));
	}
	const toggleFav = (id: string, on: boolean) => (settings.wxFavs = on ? [...settings.wxFavs, id] : settings.wxFavs.filter((x) => x !== id));
	const WX_KIND: Record<WxKind, string> = { wind: 'Wind', wave: 'Waves', current: 'Current' };
	const EXTRA_LABEL: Record<WxExtra | 'gust', string> = { gust: 'Gusts', rain: 'Rain', cloud: 'Clouds', cape: 'CAPE', temp: 'Temperature' };
	/** Zusatzwerte, die das geladene Feld dieses Modells hat (Regen, Wolken, CAPE, Temperatur) */
	const extrasOf = (id: string): (WxExtra | 'gust')[] => {
		wx.version;
		const f = fields.get(wxId(id));
		if (!f) return [];
		const gust = f.kind === 'wind' && f.p?.some((v) => v != null) ? (['gust'] as const) : [];
		return [...gust, ...EXTRAS.filter((k) => f.x?.[k])];
	};
	/** angezeigte Farbfläche: gewählter Zusatzwert, falls vorhanden, sonst Wind/Welle/Strömung */
	const fillKey = (l: { id: string; fill?: WxExtra | 'gust' }, kind: WxKind): WxKind | WxExtra => (l.fill && l.fill !== 'gust' && extrasOf(l.id).includes(l.fill) ? l.fill : kind);
	const scaleCss = (k: WxKind | WxExtra) => {
		const st = SCALES[k];
		return `linear-gradient(90deg, ${st.map(([, c], i) => `rgb(${c.join(',')}) ${(i / (st.length - 1)) * 100}%`).join(', ')})`;
	};
	const ago = (ms: number) => {
		const m = Math.round((Date.now() - ms) / 60000);
		return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`;
	};
	const bases = $derived(providers.list.filter((p) => p.kind === 'base' || (p.kind === 'satellite' && p.mode !== 'direct')));

	function startAlign(id: string) {
		tools.align = { layer: id, first: null };
		tools.tapMode = 'align';
	}

	onMount(() => {
		if (!charts.tree.length) loadCharts();
		loadUsage();
		const iv = setInterval(() => coralVersion++, 2000);
		return () => clearInterval(iv);
	});

	const coralLegend = $derived.by(() => {
		coralVersion;
		return CORAL_CLASSES.filter(([c]) => coralState.classes.has(c));
	});
	const omU = $derived(wx.usage);
</script>

{#snippet star(id: string)}
	<button class="fav plain" class:faved={settings.wxFavs.includes(id)} title={t('Favourite')} aria-label={t('Favourite')} aria-pressed={settings.wxFavs.includes(id)} onclick={() => toggleFav(id, !settings.wxFavs.includes(id))}>
		<Icon name="star" size={18} />
	</button>
{/snippet}

{#snippet wxRow(l: (typeof wxAll)[number])}
	{@const m = wxModel(l.id)!}
	{@const st = wx.status[wxId(l.id)]}
	<div class="layer" class:off={!l.on}>
		<div class="lrow">
			<input type="checkbox" bind:checked={l.on} aria-label={m.name} />
			{@render star(l.id)}
			<button class="lname plain" title={wxAbout(m)} onclick={() => (open = open === l.id ? null : l.id)}>
				{m.name} <span class="badge">{t(WX_KIND[m.kind])}</span>{#if wxKm(m)}<span class="resv">{wxKm(m)}</span>{/if}
				{#if l.on && st?.loading}<span class="muted small">{t('loading…')}</span>{/if}
				{#if l.on && wxErrorText(l.id, true)}<span class="err small">{wxErrorText(l.id, true)}</span>{/if}
			</button>
			<span class="num pctv">{pct(l.opacity)}</span>
			<button class="mini" onclick={() => moveLayer(l.id, 1)} aria-label={t('Move up')}>▲</button>
			<button class="mini" onclick={() => moveLayer(l.id, -1)} aria-label={t('Move down')}>▼</button>
			<button class="chevbtn plain" onclick={() => (open = open === l.id ? null : l.id)} aria-label={t('Details')} aria-expanded={open === l.id}><span class="chev" class:open={open === l.id}><Icon name="chevronRight" size={14} /></span></button>
		</div>
		{#if wxRegion(m)}<div class="muted small">{wxRegion(m)}</div>{/if}
		{#if l.on && wxRunText(l.id)}<div class="muted small num">{wxRunText(l.id)}</div>{/if}
		{#if l.on}<input type="range" min="0" max="1" step="0.05" bind:value={l.opacity} aria-label={t('Opacity')} />{/if}
		{#if l.on && extrasOf(l.id).length}
			<div class="seg fillsel" role="radiogroup" aria-label={t('Colour fill')}>
				<button class:on={!l.fill} onclick={() => (l.fill = undefined)}>{t(WX_KIND[m.kind])}</button>
				{#each extrasOf(l.id) as k}<button class:on={l.fill === k} onclick={() => (l.fill = k)}>{t(EXTRA_LABEL[k])}</button>{/each}
			</div>
			{@const fk = fillKey(l, m.kind)}
			<div class="wxscale" style="background:{scaleCss(fk)}"></div>
			<div class="wxaxis small num">{#each SCALES[fk] as [v]}<span>{v}</span>{/each}<span>{UNIT[fk]}</span></div>
		{/if}
		{#if open === l.id}
			<div class="details">
				<div class="muted small">{t(m.info)}</div>
				{#if wxAbout(m)}<div class="small">{wxAbout(m)}</div>{/if}
				<label class="ctl">
					<span>{t('Display')}</span>
					<select value={l.mode ?? 'static'} onchange={(e) => (l.mode = (e.target as HTMLSelectElement).value as 'static' | 'animated' | 'both')}>
						<option value="static">{t(m.kind === 'wind' ? 'Static (barbs)' : 'Static (arrows)')}</option>
						<option value="animated">{t('Animated (streamlines)')}</option>
						<option value="both">{t('Both')}</option>
					</select>
				</label>
				{#if m.kind === 'wind'}<label class="chk"><input type="checkbox" bind:checked={l.isobars} /> {t('Isobars (air pressure, 2 hPa)')}</label>{/if}
				{#if !(l.on && extrasOf(l.id).length)}
					<div class="wxscale" style="background:{scaleCss(m.kind)}"></div>
					<div class="wxaxis small num">{#each SCALES[m.kind] as [v]}<span>{v}</span>{/each}<span>{UNIT[m.kind]}</span></div>
				{/if}
				{#if l.fill === 'cape'}<div class="muted small">{t('CAPE: energy available for thunderstorms. Below 100 J/kg nothing is drawn; from about 1000 J/kg thunderstorms and squalls are likely if something triggers them.')}</div>{/if}
				{#if l.fill === 'rain'}<div class="muted small">{t('Rain: precipitation rate in mm per hour; below 0.1 mm/h nothing is drawn.')}</div>{/if}
				<div class="muted small">{t(m.kind === 'wind' ? 'Wind barbs: half = 5 kn, full = 10 kn, flag = 50 kn; the staff points to where the wind comes from.' : m.kind === 'wave' ? 'Arrows: direction the waves travel; colour = significant wave height.' : 'Arrows: direction the current flows; length and colour = speed.')}</div>
				{#if st?.fetched}<div class="muted small">{t('Model data from {t} ago', { t: ago(st.fetched) })}</div>{/if}
				{#if wxErrorText(l.id)}<div class="err small">{wxErrorText(l.id)}</div>{/if}
				{#if m.grib}<button class="mini del" onclick={() => deleteGrib(l.id, m.name)}><Icon name="trash" size={14} /> {t('Delete GRIB files')}</button>{/if}
			</div>
		{/if}
	</div>
{/snippet}

{#snippet layerRow(l: (typeof allLayers)[number], arrows: boolean)}
	{@const p = provider(l.id)}
	{@const ok = usable(l.id)}
	<div class="layer" class:off={!isOn(l)}>
		<div class="lrow">
			<input type="checkbox" checked={isOn(l)} onchange={(e) => setOn(l, e.currentTarget.checked)} disabled={!ok} aria-label={name(l.id)} />
			{@render star(l.id)}
			<button class="lname two plain" onclick={() => (open = open === l.id ? null : l.id)} aria-expanded={open === l.id}>
				<span class="nm" title={name(l.id)}>{name(l.id)}</span>
				<span class="lmeta">
					{#if !ok}<span class="warn">{t('key missing')}</span>{/if}
					{#if p?.status && !p.status.ok}<span class="err">{t('error')}</span>{/if}
					{#if p?.resolution}<span class="resv">{t(p.resolution)}</span>{/if}
					<span class="badge">{t(kind(l.id))}</span>
					<span class="src" class:loc={isLocal(l.id)} title={t(isLocal(l.id) ? 'Offline on the Pi / on board' : 'From the internet')}><Icon name={isLocal(l.id) ? 'save' : 'cloud'} size={12} /></span>
					{#if isOn(l)}<span class="num">{pct(l.opacity)}</span>{/if}
				</span>
			</button>
			{#if arrows}
				<button class="mini" onclick={() => moveLayer(l.id, 1)} aria-label={t('Move up')}>▲</button>
				<button class="mini" onclick={() => moveLayer(l.id, -1)} aria-label={t('Move down')}>▼</button>
			{/if}
			<button class="chevbtn plain" onclick={() => (open = open === l.id ? null : l.id)} aria-label={t('Details')} aria-expanded={open === l.id}><span class="chev" class:open={open === l.id}><Icon name="chevronRight" size={14} /></span></button>
		</div>
		{#if open === l.id}
			<div class="details">
				{#if isOn(l)}<label class="ctl"><span>{t('Opacity')} <b class="num">{pct(l.opacity)}</b></span><input type="range" min="0" max="1" step="0.05" bind:value={l.opacity} /></label>{/if}
				{#if p?.info}<div class="muted small">{t(p.info)}</div>{/if}
				{#if p?.center}<button class="mini del" onclick={() => showChart(p)}><Icon name="pin" size={14} /> {t('Show on map')}</button>{/if}
				{#if p}
					<div class="muted small">{t(p.mode === 'cache' ? 'Stored on the Pi, works offline' : p.mode === 'live' ? 'Live only (provider terms)' : 'Loaded directly by the browser (provider terms)')}</div>
					{#each Object.entries(p.options) as [k, d]}
						<label class="ctl">
							<span>{t(k)}</span>
							{#if d.type === 'select'}
								<select value={String(p.values[k])} onchange={(e) => putOptions(p.id, { [k]: (e.target as HTMLSelectElement).value })}>
									{#each d.values ?? [] as v}<option value={v}>{v}</option>{/each}
								</select>
							{:else}
								<input type={d.type === 'number' ? 'number' : 'text'} min={d.min} max={d.max} value={p.values[k]} onchange={(e) => putOptions(p.id, { [k]: (e.target as HTMLInputElement).value })} />
							{/if}
						</label>
					{/each}
					{#if p.status && !p.status.ok}<div class="err small">{t(p.status.err ?? '')}</div>{/if}
				{/if}
				{#if l.id === 'anch'}
					<div class="legend">
						<span><i style="background:{ANCH_COLOR.anchorage}"></i>{t('Anchorage')}</span>
						<span><i style="background:{ANCH_COLOR.mooring}"></i>{t('Mooring buoy')}</span>
						<span><i style="background:{ANCH_COLOR.marina}"></i>{t('Marina')}</span>
						<span><i style="background:{ANCH_COLOR.own}"></i>{t('My anchorages')} ({anch.own.length})</span>
					</div>
					<div class="muted small">{t('From OpenStreetMap: often official anchorage areas, cruising anchorages only where someone mapped them. Tap a symbol for details; long-press / right-click the chart → “Save anchorage here” for your own.')}</div>
					<div class="muted small">{anch.tooWide ? t('Zoom in to load anchorages (area too large).') : anch.loading ? t('loading…') : t('{n} OSM entries loaded', { n: anch.count })}</div>
					{#if anch.error}<div class="err small">{t('OpenStreetMap server busy or offline – retrying in 2 min.')} ({anch.error})</div>{/if}
				{/if}
				{#if l.id === 'ancalarm'}
					<div class="muted small">{nr.anchor?.act ? t('Anchor alarm active: radius {r} m.', { r: nr.anchor.rad ?? '—' }) : t('No anchor alarm active – nothing is shown.')}</div>
				{/if}
				{#if l.id === 'coast_offline'}
					<div class="ccol">
						<button class="cdot" style:background={settings.coastOfflineColor} onclick={() => (settings.coastOfflineColor = ROUTE_COLORS[(ROUTE_COLORS.indexOf(settings.coastOfflineColor) + 1) % ROUTE_COLORS.length])} title={t('Change colour')} aria-label={t('Change colour')}></button>
						<span class="small">{t('Line colour – the same by day and night, not dimmed or inverted with the chart')}</span>
					</div>
				{/if}
				{#if l.id === 'coast'}
					<div class="ccol">
						<button class="cdot" style:background={settings.coastColor} onclick={() => (settings.coastColor = ROUTE_COLORS[(ROUTE_COLORS.indexOf(settings.coastColor) + 1) % ROUTE_COLORS.length])} title={t('Change colour')} aria-label={t('Change colour')}></button>
						<span class="small">{t('Line colour – the same by day and night, not dimmed or inverted with the chart')}</span>
					</div>
					<div class="muted small">{t('Coastline with dark edge, always drawn above the weather. Far out: Natural Earth (about 1 km accurate); zoomed in: OpenStreetMap coastline (harbour accurate), stored on the Pi.')}</div>
					<div class="muted small">{!coast.ne ? t('loading…') : coast.tooWide ? t('Overview: Natural Earth') : coast.loading ? t('loading…') : t('{n} OSM coastline pieces loaded', { n: coast.count })}</div>
					{#if coast.error}<div class="err small">{t('OpenStreetMap server busy or offline – retrying in 2 min.')} ({coast.error})</div>{/if}
				{/if}
				{#if l.id === 'coral'}
					<div class="legend">
						{#each coralLegend as [c, col]}<span><i style="background:{col}"></i>{t(c)}</span>{:else}<span class="muted small">{t('No reef data imported yet.')}</span>{/each}
					</div>
				{/if}
				<div class="offs">
					<span class="small">{t('Offset')}</span>
					<label class="small">{t('N')} <input type="number" step="1" bind:value={l.dy} /></label>
					<label class="small">{t('E')} <input type="number" step="1" bind:value={l.dx} /> m</label>
					<button class="mini" onclick={() => startAlign(l.id)} disabled={!l.on}>{t('Align')}</button>
					{#if l.dx || l.dy}<button class="mini" onclick={() => ((l.dx = 0), (l.dy = 0))}>{t('Reset')}</button>{/if}
				</div>
			</div>
		{/if}
	</div>
{/snippet}

{#snippet seamarkRow()}
	<div class="layer" class:off={!seaOn()}>
		<div class="lrow">
			<input type="checkbox" checked={seaOn()} onchange={(e) => setSea(e.currentTarget.checked)} aria-label="OpenSeaMap" />
			{@render star('seamark')}
			<button class="lname two plain" onclick={() => (open = open === 'seamark' ? null : 'seamark')} aria-expanded={open === 'seamark'}>
				<span class="nm">OpenSeaMap</span>
				<span class="lmeta"><span class="badge">{t('Seamarks')}</span><span class="src" title={t('From the internet')}><Icon name="cloud" size={12} /></span>{#if seaOn()}<span class="num">{pct(chartCfg.seamarkOpacity)}</span>{/if}</span>
			</button>
			<button class="chevbtn plain" onclick={() => (open = open === 'seamark' ? null : 'seamark')} aria-label={t('Details')} aria-expanded={open === 'seamark'}><span class="chev" class:open={open === 'seamark'}><Icon name="chevronRight" size={14} /></span></button>
		</div>
		{#if open === 'seamark'}
			<div class="details">
				{#if seaOn()}<label class="ctl"><span>{t('Opacity')} <b class="num">{pct(chartCfg.seamarkOpacity)}</b></span><input type="range" min="0" max="1" step="0.05" bind:value={chartCfg.seamarkOpacity} /></label>
				{:else}<div class="muted small">{t('Switch the layer on to set its opacity.')}</div>{/if}
			</div>
		{/if}
	</div>
{/snippet}

<div class="wrap scroll">
	<section class="subtabs">
		<div class="seg">
			<button class:on={settings.layerSub === 'charts'} onclick={() => (settings.layerSub = 'charts')}><Icon name="map" size={14} /> {t('Charts')}</button>
			<button class:on={settings.layerSub !== 'charts'} onclick={() => settings.layerSub === 'charts' && (settings.layerSub = lastWx)}><Icon name="cloud" size={14} /> {t('Weather')}</button>
		</div>
		<!-- Wetter: Downloads (PredictWind-GRIB) zuerst, dann Online-Modelle (Open-Meteo-API) -->
		{#if settings.layerSub !== 'charts'}
			<div class="seg">
				<button class:on={settings.layerSub === 'grib'} onclick={() => (settings.layerSub = lastWx = 'grib')} title={t('PredictWind GRIB')}><Icon name="download" size={14} /> GRIB ({gribAll.length})</button>
				<button class:on={settings.layerSub === 'wx'} onclick={() => (settings.layerSub = lastWx = 'wx')} title={t('Weather API')}><Icon name="cloud" size={14} /> {t('Online ({n})', { n: apiAll.length })}</button>
			</div>
		{/if}
	</section>

{#if settings.layerSub === 'wx'}
	<section>
		<!-- Kopf: Titel + Verbrauch (immer sichtbar), Gebiet; Erklärungen zum Ausklappen -->
		<!-- Box wie Mond & Nachtsicht: Kopf mit Verbrauch und Pfeil, Erklärungen zum Ausklappen, Gebiet immer sichtbar -->
		<div class="ombox">
			<details>
				<summary class="omhead">
					<b>Open-Meteo</b>
					{#if omU}<span class="muted small num cred" class:err={omU.used.day > omU.limits.day * 0.8 || omU.used.hour > omU.limits.hour * 0.8} title={t('Open-Meteo used: hour {h} / {H} · today {d} / {D}', { h: omU.used.hour.toLocaleString(), H: omU.limits.hour.toLocaleString(), d: omU.used.day.toLocaleString(), D: omU.limits.day.toLocaleString() })}>{t('{h}/{H} h · {d}/{D} today', { h: omU.used.hour.toLocaleString(), H: omU.limits.hour.toLocaleString(), d: omU.used.day.toLocaleString(), D: omU.limits.day.toLocaleString() })}</span>{/if}
					<span class="chev"><Icon name="chevronRight" size={14} /></span>
				</summary>
				<div class="muted small">{t('Forecast models from Open-Meteo, fetched by the Pi and kept for offline use. Several can be stacked; a time slider appears on the radar screen.')}</div>
				{#if omU?.paid?.key}<div class="muted small num">{t('Paid API (only when free is used up): month {m} / {M}', { m: omU.paid.used.month.toLocaleString(), M: omU.paid.limits.month.toLocaleString() })}</div>{/if}
				{#if omU}<div class="muted small">{t('Every grid point counts (one weather picture ≈ 225). The Pi only fetches again when the weather service has published a new model run; until then everything comes from its store.')}</div>{/if}
				<div class="muted small">{t('Each active model costs about 260 of the 10 000 free requests per day and is refreshed every 6 h.')}</div>
			</details>
			<label class="ctl inline">
				<span>{t('Area around the boat')}</span>
				<select bind:value={settings.wxRadius}>
					{#each [25, 50, 100, 200, 400] as r}<option value={r}>± {r} nm</option>{/each}
				</select>
			</label>
		</div>
		<MoonCard />
		<div class="seg sorts">
			<button class:on={!settings.wxFavOnly && !settings.wxActiveOnly} onclick={() => ((settings.wxFavOnly = false), (settings.wxActiveOnly = false))}>{t('All models')}</button>
			<button class:on={settings.wxActiveOnly} onclick={() => (settings.wxActiveOnly = true)}>{t('Active ({n})', { n: apiAll.filter((l) => l.on).length })}</button>
			<button class:on={settings.wxFavOnly && !settings.wxActiveOnly} onclick={() => ((settings.wxFavOnly = true), (settings.wxActiveOnly = false))}><Icon name="star" size={14} /> {t('Favourites only ({n})', { n: favCount(apiAll) })}</button>
		</div>
		{#if settings.wxActiveOnly && !wxApi.length}<div class="muted small">{t('No model switched on.')}</div>{/if}
		{#if settings.wxFavOnly && !settings.wxActiveOnly && !wxApi.length}<div class="muted small">{t('No favourites yet – tap the star next to a model under “All models”.')}</div>{/if}
		{#each wxApi as l (l.id)}{@render wxRow(l)}{/each}
	</section>
{:else if settings.layerSub === 'grib'}
	<PwSync />
	<section>
		<b>{t('PredictWind models')}</b>
		{#if !gribAll.length}<div class="muted small">{t('No GRIB files on the Pi yet. Download them in the PredictWind Offshore App; they arrive automatically from a Mac with sync set up, or upload them below.')}</div>{/if}
		<label class="ctl">
			<span>{t('Area around the boat')}</span>
			<select bind:value={settings.wxRadius}>
				{#each [25, 50, 100, 200, 400] as r}<option value={r}>± {r} nm</option>{/each}
			</select>
		</label>
		<div class="seg sorts">
			<button class:on={!settings.wxFavOnly && !settings.wxActiveOnly} onclick={() => ((settings.wxFavOnly = false), (settings.wxActiveOnly = false))}>{t('All models')}</button>
			<button class:on={settings.wxActiveOnly} onclick={() => (settings.wxActiveOnly = true)}>{t('Active ({n})', { n: gribAll.filter((l) => l.on).length })}</button>
			<button class:on={settings.wxFavOnly && !settings.wxActiveOnly} onclick={() => ((settings.wxFavOnly = true), (settings.wxActiveOnly = false))}><Icon name="star" size={14} /> {t('Favourites only ({n})', { n: favCount(gribAll) })}</button>
		</div>
		{#if settings.wxActiveOnly && !wxGrib.length}<div class="muted small">{t('No model switched on.')}</div>{/if}
		{#if settings.wxFavOnly && !settings.wxActiveOnly && !wxGrib.length}<div class="muted small">{t('No favourites yet – tap the star next to a model under “All models”.')}</div>{/if}
		{#each wxGrib as l (l.id)}{@render wxRow(l)}{/each}
	</section>
{:else}
	<section>
		<!-- Box wie Open-Meteo / Mond: Kopf mit aktueller Ansicht, Zeigen und Pfeil; Ansicht, Grundkarte und Deckkraft zum Ausklappen -->
		<details class="ombox">
		<summary class="omhead">
			<b>{t('Chart')}</b>
			<span class="muted small">{settings.chartSplit === 'split' ? t('Side by side') : settings.chartSplit === 'swipe' ? t('Swipe') : t('Single')}</span>
			<label class="chk"><input type="checkbox" bind:checked={settings.chart} /> {t('Show')}</label>
			<span class="chev"><Icon name="chevronRight" size={14} /></span>
		</summary>
		{#if providers.error}<div class="err small">{t(providers.error)}</div>{/if}
		<div class="ctl">
			<span>{t('View')}</span>
			<div class="seg srcs">
				<button class:on={settings.chartSplit === 'off'} onclick={() => (settings.chartSplit = 'off')}>{t('Single')}</button>
				<button class:on={settings.chartSplit === 'split'} onclick={() => ((settings.chartSplit = 'split'), (settings.dualRange = false), (settings.chart = true))}><Icon name="split" size={14} /> {t('Side by side')}</button>
				<button class:on={settings.chartSplit === 'swipe'} onclick={() => ((settings.chartSplit = 'swipe'), (settings.chart = true))}>{t('Swipe')}</button>
			</div>
		</div>
		{#if settings.chartSplit === 'split'}
			<label class="chk"><input type="checkbox" bind:checked={settings.chartLink} /> {t('Picture B follows A (zoom and position)')}</label>
			{#if settings.dualRange}<div class="warn small">{t('Radar split (A/B) is on – it takes priority. Switch it off with the split button.')}</div>{/if}
		{:else if settings.chartSplit === 'swipe'}
			<div class="muted small">{t('Drag the line in the picture: left picture A, right picture B.')}</div>
		{/if}
		{#if settings.chartSplit !== 'off'}
			<div class="seg srcs">
				{#each [0, 1] as set}
					{@const top = topLayer(set)}
					<button class="abbtn" class:on={editB === !!set} onclick={() => (editB = !!set)}>
						{t(set ? 'Edit picture B' : 'Edit picture A')}
						<span class="toplyr" title={t('Top layer')}>{top ? `↑ ${top.name} · ${pct(top.opacity)}` : t('no chart')}</span>
					</button>
				{/each}
			</div>
			{#if ed}<div class="muted small">{t('Picture B has its own base map and layers; opacity, offset and order are shared with A. Weather only shows in A.')}</div>{/if}
		{/if}
		{#if settings.chartSplit === 'off'}
			{@const top = topLayer(0)}
			<div class="muted small">{t('Top layer')}: <b>{top ? `${top.name} · ${pct(top.opacity)}` : t('no chart')}</b></div>
		{/if}
		<label class="ctl">
			<span>{t('Base map')}{ed ? ' (B)' : ''}</span>
			<select value={ed ? chartCfg.b.base : chartCfg.base} onchange={(e) => (ed ? (chartCfg.b.base = e.currentTarget.value) : (chartCfg.base = e.currentTarget.value))}>
				<option value="none">{t('None')}</option>
				{#each bases as p}<option value={p.id} disabled={!usable(p.id)}>{p.name}{p.resolution && p.kind === 'satellite' ? ' · ' + t(p.resolution) : ''}{usable(p.id) ? '' : ' – ' + t('key missing')}</option>{/each}
			</select>
		</label>
		{#if setOf(ed).base !== 'none'}
			<label class="ctl"><span>{t('Opacity')} <b class="num">{pct(chartCfg.baseOpacity)}</b></span><input type="range" min="0" max="1" step="0.05" bind:value={chartCfg.baseOpacity} /></label>
		{/if}
		<label class="chk"><input type="checkbox" bind:checked={settings.chartZoomFree} /> {t('Zoom chart independently of the radar range')}</label>
		<label class="ctl"><span>{t('Whole chart')} <b class="num">{pct(settings.chartOpacity)}</b></span><input type="range" min="0.2" max="1" step="0.05" bind:value={settings.chartOpacity} /></label>
		<label class="ctl"><span>{t('Radar opacity')} <b class="num">{pct(settings.radarOpacity)}</b></span><input type="range" min="0" max="1" step="0.05" bind:value={settings.radarOpacity} /></label>
		</details>
	</section>

	<section>
		<!-- Box wie Open-Meteo / Mond: Kopf mit Anzeigen-Schalter und Pfeil, Deckkraft und Erklärung zum Ausklappen -->
		<details class="ombox">
			<summary class="omhead">
				<b>{t('Steering crosshair')}</b>
				<label class="chk"><input type="checkbox" bind:checked={settings.steerCrossLayer} /> {t('Show')}</label>
				<span class="chev"><Icon name="chevronRight" size={14} /></span>
			</summary>
			{#if settings.steerCrossLayer}<label class="ctl"><span>{t('Opacity')} <b class="num">{pct(settings.steerCrossOpacity)}</b></span><input type="range" min="0.2" max="1" step="0.05" bind:value={settings.steerCrossOpacity} /></label>{/if}
			<div class="muted small">{t('Keep the red dot in the crosshair: best upwind/downwind angle from the polar, or the bearing to the active waypoint. The blue line rises from the bottom to the horizon as the boat reaches the polar target speed.')}</div>
		</details>
	</section>

	<section>
		<b>{t('Layers')}</b>
		<div class="seg srcs">
			<button class:on={settings.layerShow === 'local'} onclick={() => (settings.layerShow = 'local')}><Icon name="save" size={14} /> {t('Offline ({n})', { n: nLocal })}</button>
			<button class:on={settings.layerShow === 'api'} onclick={() => (settings.layerShow = 'api')}><Icon name="cloud" size={14} /> {t('Online ({n})', { n: allLayers.length - nLocal + 1 })}</button>
			<button class:on={settings.layerShow === 'all'} onclick={() => (settings.layerShow = 'all')}>{t('All ({n})', { n: allLayers.length + 1 })}</button>
		</div>
		<div class="seg srcs sorts">
			<button class:on={settings.layerGroup && !settings.layerActive} onclick={() => ((settings.layerGroup = true), (settings.layerActive = false))}>{t('By type')}</button>
			<button class:on={!settings.layerGroup && !settings.layerActive} onclick={() => ((settings.layerGroup = false), (settings.layerActive = false))}>{t('Drawing order')}</button>
			<button class:on={settings.layerActive} onclick={() => (settings.layerActive = true)}>{t('Active ({n})', { n: shown.filter(isOn).length + (withSea && seaOn() ? 1 : 0) })}</button>
			<button class="favbtn" class:on={settings.layerFavOnly} onclick={() => (settings.layerFavOnly = !settings.layerFavOnly)} aria-pressed={settings.layerFavOnly} title={t('Favourites only')} aria-label={t('Favourites only')}><Icon name="star" size={14} /> {favCount([...allLayers, { id: 'seamark' }])}</button>
		</div>
		<div class="muted small">{settings.layerActive ? t('Switched-on layers first, in drawing order; below them the switched-off ones.') : settings.layerGroup ? t('Cloud = loaded from the internet (cached on the Pi where allowed), disk = offline on the Pi or from on board. To change which layer is drawn on top, switch to “Drawing order”.') : t('Top of the list is drawn on top. Satellite images are often offset by 5–30 m – use “Align”.')}</div>
		{#if settings.layerFavOnly && !shown.length && !withSea}<div class="muted small">{t('No favourites yet – tap the star next to a layer under “All layers”.')}</div>{/if}
		{#if settings.layerActive}
			{@const act = shown.filter(isOn)}
			{@const sea = withSea && seaOn()}
			{#if sea}{@render seamarkRow()}{/if}
			{#each act as l (l.id)}{@render layerRow(l, false)}{/each}
			{#if !act.length && !sea}<div class="muted small">{t('No layer switched on.')}</div>{/if}
			{#if shown.length > act.length || (withSea && !sea)}
				<div class="fhead small">{t('Switched off')}</div>
				{#if withSea && !sea}{@render seamarkRow()}{/if}
				{#each shown.filter((l) => !isOn(l)) as l (l.id)}{@render layerRow(l, false)}{/each}
			{/if}
		{:else if settings.layerGroup}
			{#each grouped as gr (gr.g)}
				{@const sea = gr.g === 'chart' && withSea}
				<!-- Box wie Open-Meteo / Mond: Kopf mit Zähler und Pfeil rechts -->
				<div class="ombox" class:open={!isClosed(gr.g)}>
					<button class="omhead plain" onclick={() => toggleGroup(gr.g)} aria-expanded={!isClosed(gr.g)}>
						<b>{t(gr.label)}</b>
						<span class="muted small num">{gr.items.filter(isOn).length + (sea && seaOn() ? 1 : 0)} / {gr.items.length + (sea ? 1 : 0)}</span>
						<span class="chev"><Icon name="chevronRight" size={14} /></span>
					</button>
					{#if !isClosed(gr.g)}
						{#if sea}{@render seamarkRow()}{/if}
						{#each gr.items as l, i (l.id)}
							{@const fh = folderHead(gr.items, i)}
							{#if fh}<div class="fhead small"><Icon name="folder" size={13} /> {fh}</div>{/if}
							{@render layerRow(l, false)}
						{/each}
					{/if}
				</div>
			{/each}
		{:else}
			{#if withSea}{@render seamarkRow()}{/if}
			{#each shown as l (l.id)}{@render layerRow(l, true)}{/each}
		{/if}
	</section>

	<section>
		<!-- Box wie Open-Meteo / Mond: Kopf mit Anzahl und Pfeil, Liste und Speichern zum Ausklappen -->
		<details class="ombox">
			<summary class="omhead">
				<b>{t('Presets')}</b>
				<span class="muted small num">{chartCfg.presets.length}</span>
				<span class="chev"><Icon name="chevronRight" size={14} /></span>
			</summary>
			{#each chartCfg.presets as pr (pr.name)}
				<div class="preset">
					<button class="plain pname" onclick={() => applyPreset(pr.name)}>{pr.name}{#if pr.view}<span class="muted small num">{' · '}{fmtRange(pr.view.range)} · {t('Radar')} {pct(pr.view.radarOpacity)}</span>{/if}</button>
					<div class="btns">
						<button class="mini" onclick={() => overwrite(pr.name)} aria-label={t('Save current settings into this preset')} title={t('Save current settings into this preset')}><Icon name={savedPreset === pr.name ? 'check' : 'save'} size={14} /></button>
						<button class="mini" onclick={() => deletePreset(pr.name)} aria-label={t('Delete')}><Icon name="trash" size={14} /></button>
					</div>
				</div>
			{:else}
				<div class="muted small">{t('Save the current layer setup, e.g. “Reef day”.')}</div>
			{/each}
			<div class="row">
				<input type="text" bind:value={presetName} placeholder={t('Name')} />
				<button class="mini" disabled={!presetName.trim()} onclick={() => { savePreset(presetName.trim()); presetName = ''; }}>{t('Save')}</button>
			</div>
		</details>
	</section>

{/if}
</div>

<style>
	.wrap { height: 100%; }
	section { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
	.small { font-size: 12px; }
	.err { color: var(--alarm); }
	.warn { color: var(--warn); }
	.ctl { display: flex; flex-direction: column; gap: 3px; font-size: 13px; }
	.chk { display: flex; gap: 8px; align-items: center; font-size: 13px; }
	.row { display: flex; gap: 6px; align-items: center; justify-content: space-between; }
	.row input[type='text'] { flex: 1; }
	input[type='text'], input[type='number'] { font: inherit; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 5px 8px; min-height: 32px; width: 100%; }
	.mini { min-height: 28px; padding: 2px 8px; font-size: 12px; }
	.plain { background: transparent; border: 0; padding: 0; min-height: 0; justify-content: flex-start; text-align: left; }
	.layer { border: 1px solid var(--line); border-radius: 8px; padding: 4px 6px 4px 8px; display: flex; flex-direction: column; gap: 4px; }
	.layer.off { opacity: 0.75; }
	.lrow { display: flex; align-items: center; gap: 8px; }
	.lname { flex: 1; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 13px; font-weight: 600; }
	.fhead { display: flex; align-items: center; gap: 4px; color: var(--muted); padding: 2px 2px 0; }
	.src { display: inline-flex; color: var(--muted); }
	.src.loc { color: var(--accent); }
	.srcs .favbtn { flex: 0 0 auto; }
	.srcs .abbtn { flex-direction: column; gap: 1px; min-width: 0; padding-top: 4px; padding-bottom: 4px; }
	.toplyr { font-size: 10.5px; font-weight: 500; opacity: 0.85; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.lname .badge { margin-left: auto; }
	/* Kartenebene eingeklappt: Name einzeilig, darunter klein Auflösung · Typ · Quelle · Deckkraft; Pfeil rechts zeigt „aufklappbar“ */
	.lname.two { flex-direction: column; align-items: stretch; gap: 0; min-width: 0; flex-wrap: nowrap; }
	.lname.two .nm { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.lmeta { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 500; color: var(--muted); white-space: nowrap; overflow: hidden; }
	.lname.two .lmeta .badge { margin-left: 0; font-size: 9px; }
	.lmeta > * { flex: none; }
	.lmeta > .resv { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.lmeta .warn { color: var(--warn); }
	.lmeta .err { color: var(--alarm); }
	.chevbtn { flex: none; display: grid; place-items: center; width: 24px; min-height: 28px; }
	.chev.open { transform: rotate(90deg); }
	.ombox { padding: 8px 10px; background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; display: flex; flex-direction: column; gap: 6px; }
	.ombox details, details.ombox { display: flex; flex-direction: column; gap: 4px; }
	.omhead { display: flex; align-items: center; gap: 8px; cursor: pointer; list-style: none; }
	.omhead::-webkit-details-marker { display: none; }
	.omhead b { flex: 1; white-space: nowrap; }
	.omhead .cred { white-space: nowrap; }
	.chev { display: grid; color: var(--muted); transition: transform 0.15s; }
	details[open] .chev, .ombox.open > .omhead .chev { transform: rotate(90deg); }
	button.omhead { width: 100%; text-align: left; padding: 0; min-height: 26px; background: none; border: 0; color: var(--text); font: inherit; }
	.ctl.inline { flex-direction: row; align-items: center; justify-content: space-between; gap: 8px; }
	.ctl.inline select { width: auto; }
	.badge { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: var(--muted); border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; }
	.resv { font-size: 11px; font-weight: 600; color: var(--accent); }
	.pctv { font-size: 12px; color: var(--muted); min-width: 38px; text-align: right; }
	.details { display: flex; flex-direction: column; gap: 6px; padding-top: 4px; }
	.offs { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
	.offs input { width: 64px; min-height: 28px; padding: 2px 6px; }
	.legend { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 11.5px; }
	.legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
	.preset { display: flex; justify-content: space-between; align-items: center; }
	.preset .btns { display: flex; gap: 4px; }
	.pname { font-weight: 600; color: var(--accent); }
	.wxscale { height: 10px; border-radius: 3px; }
	.fav { display: inline-flex; align-items: center; justify-content: center; min-width: 28px; min-height: 28px; padding: 0; color: var(--muted); cursor: pointer; }
	.fav.faved { color: #f2b705; }
	.fav.faved :global(svg path) { fill: currentColor; }
	.srcs { display: flex; }
	.sorts { display: flex; flex-wrap: wrap; }
	.sorts button { flex: 1 1 auto; justify-content: center; white-space: nowrap; } /* Zeilen ganz füllen, auch die umgebrochene */
	.srcs button { flex: 1; justify-content: center; white-space: nowrap; }
	.subtabs { position: sticky; top: 0; z-index: 2; background: var(--panel); }
	.subtabs .seg { display: flex; flex-wrap: nowrap; }
	.subtabs .seg + .seg { margin-top: 6px; }
	.subtabs .seg button { white-space: nowrap; flex: 1; justify-content: center; }
	.del { align-self: flex-start; display: inline-flex; gap: 4px; align-items: center; }
	.fillsel { flex-wrap: wrap; align-self: flex-start; }
	.fillsel button { min-height: 28px; font-size: 12px; padding: 2px 8px; }
	.wxaxis { display: flex; justify-content: space-between; color: var(--muted); }
	.ccol { display: flex; align-items: center; gap: 8px; margin: 2px 0; }
	.cdot { width: 22px; height: 22px; min-height: 22px; padding: 0; border-radius: 50%; border: 2px solid var(--line); flex: none; }
</style>
