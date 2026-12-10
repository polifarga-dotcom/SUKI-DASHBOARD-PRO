<script lang="ts">
	// Fahrten wie im Logbuch der Pro-App: Gesamtstatistik, Fahrten nach Jahr/Monat, aufgeklappt Karte, Diagramme (dieselbe
	// Komponente wie die Pro-App) und alle Einträge mit allen Messwerten. Suchen, sortieren, nach Jahr filtern, Fahrten und
	// Einträge bearbeiten. Daten vom Pi (ein Datenfeed mit Supabase/Pro-App).
	import L from 'leaflet';
	import { onDestroy, tick } from 'svelte';
	import { t, isDe } from '../lib/i18n.svelte';
	import { dec, fmtLat, fmtLon } from '../lib/geo';
	import { showTz } from '../watch/watch.svelte';
	import Icon from './Icon.svelte';
	import TripCharts, { type ChartPoint } from '../../../src/lib/components/charts/TripCharts.svelte';
	import LogEdit from './LogEdit.svelte';
	import { engineSegments } from '../../../src/lib/utils/geo';
	const ENGINE_COLOR = '#fb923c';
	import { toEntry, matches, sortTrips, tripMs, tripGpx, type Entry, type Trip, type LogRow, type TripSort } from '../lib/logrow';
	type V = number | null;

	let { onclose }: { onclose: () => void } = $props();
	const API = '/tiles/api/log';
	let trips = $state<Trip[]>([]);
	let err = $state('');
	let open = $state<string | null>(null);
	let entries = $state<Entry[]>([]);
	let loading = $state(false);
	let mapEl = $state<HTMLDivElement>();
	let map: L.Map | null = null;
	let boat: L.CircleMarker | null = null; // folgt dem Regler der Grafik
	let q = $state('');
	let sortBy = $state<TripSort>('date');
	let asc = $state(false);
	let year = $state('all');
	let editTrip = $state<Trip | null>(null);
	let editEntry = $state<Entry | null>(null);

	async function load() {
		const r = await fetch(`${API}/trips`).catch(() => null);
		if (!r?.ok) return (err = t('Logbook not reachable on the Pi.'));
		err = '';
		trips = await r.json();
	}
	load();
	const iv = setInterval(load, 60e3);
	onDestroy(() => (clearInterval(iv), map?.remove()));

	async function toggle(tr: Trip) {
		map?.remove();
		map = boat = null;
		if (open === tr.id) return (open = null);
		open = tr.id;
		loading = true;
		entries = [];
		await loadEntries(tr.id);
		loading = false;
		await tick();
		const track = entries.filter((e) => e.lat != null && e.lon != null).map((e) => ({ lat: e.lat as number, lon: e.lon as number, on: !!e.on }));
		const pts = track.map((p) => [p.lat, p.lon] as [number, number]);
		if (!mapEl || !pts.length) return;
		map = L.map(mapEl, { attributionControl: false });
		L.tileLayer('/tiles/t/osm/{z}/{x}/{y}', { maxZoom: 18 }).addTo(map); // Grund, wo CM93 keine Zelle hat
		L.tileLayer('/tiles/t/cm93/{z}/{x}/{y}?v=2', { maxZoom: 18 }).addTo(map); // Seekarte vom Pi (wie Hauptkarte)
		for (const sg of engineSegments(track)) L.polyline(sg.latlngs, { color: sg.on ? ENGINE_COLOR : '#00c8ff', weight: 2.5 }).addTo(map); // orange = Motor lief
		L.circleMarker(pts[0], { radius: 5, color: '#2fc77e' }).addTo(map);
		L.circleMarker(pts[pts.length - 1], { radius: 5, color: '#ff4040' }).addTo(map);
		boat = L.circleMarker(pts[0], { radius: 7, color: '#fff', weight: 2, fillColor: '#00c8ff', fillOpacity: 1 }).addTo(map);
		map.fitBounds(L.latLngBounds(pts), { padding: [16, 16], maxZoom: 14 });
		setTimeout(() => map?.invalidateSize(), 200); // Größe erst nach dem Aufklappen endgültig
	}

	async function loadEntries(id: string) {
		const r = await fetch(`${API}/trip/${id}`).catch(() => null);
		entries = r?.ok ? ((await r.json()) as LogRow[]).map(toEntry) : [];
	}
	const chart = $derived<ChartPoint[]>(
		entries.filter((e) => e.k !== 'e').map((e) => ({
			t: e.t, sog: e.sog, tws: e.tws, twd: e.twd, aws: e.aws, awa: e.awa ?? null, baro: e.baro, depth: e.depth,
			batt_soc: e.soc ?? null, air_temp: e.air ?? null, water_temp: e.water ?? null, eng_rpm: e.rpm ?? null, eng_sb_rpm: null,
			wave_h: null, wave_period_s: null, eng_on: !!e.on, lat: e.lat, lon: e.lon
		}))
	);

	const yearOf = (x: Trip) => x.started_at.slice(0, 4);
	const years = $derived([...new Set(trips.map(yearOf))].sort().reverse());
	const shown = $derived(sortTrips(trips.filter((x) => (year === 'all' || yearOf(x) === year) && matches(q, x.name, x.from_port, x.to_port, x.notes, x.skipper, x.crew)), sortBy, asc));
	const done = $derived(shown.filter((x) => x.ended_at != null));
	const all = $derived.by(() => {
		const s = { n: done.length, nm: 0, sail: 0, motor: 0, eng: 0, max: 0 };
		for (const x of done) (s.nm += x.total_nm), (s.sail += x.sail_nm), (s.motor += x.motor_nm), (s.eng += x.engine_hours ?? 0), (s.max = Math.max(s.max, x.max_sog_kn ?? 0));
		return { ...s, pct: s.nm ? Math.round((s.sail / s.nm) * 100) : 0 };
	});
	const tz = $derived(showTz());
	const fmt = (ms: number | string, o: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleString(isDe() ? 'de-DE' : 'en-GB', { timeZone: tz, ...o });
	const ym = (ms: number | string) => fmt(ms, { month: 'long', year: 'numeric' });
	// nach Datum: Monatsgruppen wie in der Pro-App; sonst eine Rangliste
	const groups = $derived.by(() => {
		const g: { label: string; list: Trip[] }[] = [];
		for (const x of shown) {
			const l = x.ended_at == null ? t('Underway') : sortBy === 'date' ? ym(x.started_at) : '';
			if (g.at(-1)?.label !== l) g.push({ label: l, list: [] });
			g.at(-1)!.list.push(x);
		}
		return g;
	});
	const n = (v: V | undefined, d = 1) => (v == null ? '—' : dec(v, d));
	const pct = (x: Trip) => (x.total_nm ? Math.round((x.sail_nm / x.total_nm) * 100) : 0);
	const dur = (x: Trip) => {
		const m = Math.round(tripMs(x) / 60e3);
		return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
	};
	const title = (x: Trip) => x.name ?? (x.from_port ? `${x.from_port}${x.to_port ? ` → ${x.to_port}` : ''}` : t('Trip'));
	const kind = (e: Entry) => (e.k === 'p' ? t('Track') : e.k === 'h' ? t('Hourly entry') : e.k === 'n' ? t('Note') : t('Event'));
	const awa = (v: V | undefined) => (v == null ? '—' : `${Math.abs(v)}° ${v < 0 ? t('P') : t('S')}`);

	/** alle Einträge einer Fahrt als CSV (Tabellenkalkulation) */
	function csv(x: Trip) {
		const head = ['time_utc', 'type', 'lat', 'lon', 'cog_deg', 'sog_kn', 'dist_nm', 'tws_kn', 'twd_deg', 'aws_kn', 'awa_deg', 'baro_hpa', 'depth_m', 'air_c', 'water_c', 'batt_soc', 'engine_on', 'engine_rpm', 'engine_temp_c', 'engine_h', 'sea_state', 'sails', 'text'];
		const cell = (v: unknown) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
		const rows = entries.map((e) => [new Date(e.t).toISOString(), e.k, e.lat, e.lon, e.cog, e.sog, e.dist, e.tws, e.twd, e.aws, e.awa, e.baro, e.depth, e.air, e.water, e.soc, e.on, e.rpm, e.etemp, e.eng, e.sea, e.sails, e.by ? `${e.txt} (${e.by})` : e.txt].map(cell).join(','));
		save(x, 'csv', [head.join(','), ...rows].join('\n'), 'text/csv');
	}
	/** Track der Fahrt als GPX (Navionics, OpenCPN, Google Earth …) */
	const gpx = (x: Trip) => save(x, 'gpx', tripGpx(x, entries), 'application/gpx+xml');
	function save(x: Trip, ext: string, body: string, type: string) {
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([body], { type }));
		a.download = `logbook-${fmt(x.started_at, { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\D+/g, '-')}.${ext}`;
		a.click();
		URL.revokeObjectURL(a.href);
	}
</script>

<div class="screen">
	<header>
		<b>{t('Trips')}</b>
		<button class="mini" onclick={onclose} title={t('Close')}><Icon name="x" size={16} /></button>
	</header>
	<div class="body">
		{#if err}<div class="warn small">{err}</div>{/if}
		<div class="tools">
			<Icon name="search" size={16} />
			<input type="search" bind:value={q} placeholder={t('Search name, port, crew, notes …')} aria-label={t('Search')} />
			<select bind:value={year} aria-label={t('Year')}>
				<option value="all">{t('All years')}</option>
				{#each years as y (y)}<option value={y}>{y}</option>{/each}
			</select>
			<select bind:value={sortBy} aria-label={t('Sort')}>
				<option value="date">{t('Date')}</option>
				<option value="nm">{t('Distance')}</option>
				<option value="time">{t('Duration')}</option>
				<option value="speed">{t('Top speed')}</option>
			</select>
			<button class="mini" onclick={() => (asc = !asc)} title={asc ? t('Ascending') : t('Descending')}><Icon name="sort" size={14} /> {asc ? t('Ascending') : t('Descending')}</button>
		</div>
		{#if all.n}
			<div class="stats">
				<div><b class="num">{dec(all.nm, 0)}</b><span>{t('nm sailed')}</span></div>
				<div><b class="num">{all.pct} %</b><span>{t('under sail')}</span><i class="bar"><i style="width:{all.pct}%"></i></i></div>
				<div><b class="num">{dec(all.sail, 0)}</b><span>{t('nm sail')}</span></div>
				<div><b class="num">{dec(all.motor, 0)}</b><span>{t('nm motor')}</span></div>
				<div><b class="num">{dec(all.eng, 0)}</b><span>{t('engine hours')}</span></div>
				<div><b class="num">{dec(all.max, 1)}</b><span>{t('max kn ever')}</span></div>
			</div>
			<div class="muted small">{t('{n} trips', { n: all.n })}</div>
		{/if}
		{#each groups as g (g.label)}
			{#if g.label}<h4>{g.label}</h4>{/if}
			{#each g.list as x (x.id)}
				<div class="trip" class:live={x.ended_at == null} class:open={open === x.id}>
					<div class="hrow">
						<button class="head" onclick={() => toggle(x)} aria-expanded={open === x.id} title={open === x.id ? t('Hide details') : t('Show map, charts and entries')}>
							<span class="chev"><Icon name="chevronRight" size={16} /></span>
							<span class="name">{title(x)}</span>
							<span class="spacer"></span>
							<span class="muted small num">{fmt(x.started_at, { weekday: 'short', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
						</button>
						<button class="mini" onclick={() => (editTrip = x)} title={t('Edit trip')} aria-label={t('Edit trip')}><Icon name="edit" size={13} /></button>
					</div>
					<div class="ratio"><i class="bar"><i style="width:{pct(x)}%"></i></i><span class="small num">{t('Sail')} {pct(x)} % · {n(x.total_nm)} nm</span></div>
					<div class="chips small num">
						<span>{dur(x)}</span>
						{#if x.avg_sog_kn != null}<span>Ø {n(x.avg_sog_kn)} kn</span>{/if}
						{#if x.max_sog_kn != null}<span>max {n(x.max_sog_kn)} kn</span>{/if}
						{#if x.sail_nm > 0}<span class="sail">{t('Sail')} {n(x.sail_nm)} nm</span>{/if}
						{#if x.motor_nm > 0}<span class="eng">{t('Engine')} {n(x.motor_nm)} nm</span>{/if}
						{#if x.engine_hours}<span class="eng">{n(x.engine_hours)} h</span>{/if}
					</div>
					{#if x.skipper || x.crew}<div class="small muted">{#if x.skipper}{t('Skipper')}: {x.skipper}{/if}{#if x.skipper && x.crew} · {/if}{#if x.crew}{t('Crew')}: {x.crew}{/if}</div>{/if}
					{#if x.notes}<div class="small">{x.notes}</div>{/if}
					{#if open === x.id}
						<div class="detail">
							<div class="map" bind:this={mapEl}>{#if !loading && !entries.some((e) => e.lat != null)}<span class="muted small">{t('No GPS positions recorded')}</span>{/if}</div>
							{#if entries.some((e) => e.lat != null)}<div class="legend muted small"><span class="sw" style="background:#00c8ff"></span>{t('Under sail')}<span class="sw" style="background:{ENGINE_COLOR}"></span>{t('Engine')}</div>{/if}
							{#if loading}<div class="muted small">{t('loading…')}</div>{/if}
							{#if chart.length >= 2}<div class="charts">{#key x.id}<TripCharts points={chart} posLabel={(p) => (p.lat != null && p.lon != null ? `${fmtLat(p.lat)} ${fmtLon(p.lon)}` : '')} oncursor={(p) => p.lat != null && p.lon != null && boat?.setLatLng([p.lat, p.lon])} />{/key}</div>{/if}
							<div class="title">
								<span class="small">{t('All entries')} · {entries.length}</span>
								<span class="exp">
									<button class="mini" onclick={() => csv(x)} disabled={!entries.length}><Icon name="download" size={13} /> CSV</button>
									<button class="mini" onclick={() => gpx(x)} disabled={!entries.some((e) => e.lat != null)}><Icon name="download" size={13} /> GPX</button>
								</span>
							</div>
							<div class="tbl">
								<table class="small num">
									<thead><tr><th>{t('Time')}</th><th>{t('Type')}</th><th>{t('Position')}</th><th>COG</th><th>SOG</th><th>+nm</th><th>TWS</th><th>TWD</th><th>AWS</th><th>AWA</th><th>hPa</th><th>{t('Depth')}</th><th>{t('Air')}</th><th>{t('Water')}</th><th>SOC</th><th>RPM</th><th>{t('Engine')}</th><th>{t('Sea state')}</th><th>{t('Entry')}</th><th></th></tr></thead>
									<tbody>
										{#each entries as e (e.id)}
											<tr class={e.k}>
												<td>{fmt(e.t, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
												<td>{kind(e)}</td>
												<td>{fmtLat(e.lat)}<br />{fmtLon(e.lon)}</td>
												<td>{e.cog == null ? '—' : `${String(e.cog).padStart(3, '0')}°`}</td>
												<td>{n(e.sog)}</td>
												<td>{e.dist ? n(e.dist, 2) : ''}</td>
												<td>{n(e.tws)}</td>
												<td>{e.twd == null ? '—' : `${e.twd}°`}</td>
												<td>{n(e.aws)}</td>
												<td>{awa(e.awa)}</td>
												<td>{n(e.baro)}</td>
												<td>{n(e.depth)}</td>
												<td>{n(e.air)}</td>
												<td>{n(e.water)}</td>
												<td>{e.soc == null ? '—' : `${e.soc} %`}</td>
												<td>{e.rpm ?? '—'}</td>
												<td>{e.on ? t('on') : '—'}{e.etemp != null ? ` ${e.etemp}°C` : ''}{e.eng != null ? ` · ${n(e.eng)} h` : ''}</td>
												<td>{e.sea ?? ''}</td>
												<td class="txt">{e.txt ?? ''}{e.sails ? ` · ${e.sails}` : ''}{e.by ? ` (${e.by})` : ''}</td>
												<td>{#if e.k !== 'p'}<button class="mini" onclick={() => (editEntry = e)} aria-label={t('Edit entry')}><Icon name="edit" size={12} /></button>{/if}</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						</div>
					{/if}
				</div>
			{/each}
		{:else}
			<div class="muted small">{q || year !== 'all' ? t('No trips match.') : t('No trips yet.')}</div>
		{/each}
	</div>
</div>
{#if editTrip}<LogEdit trip={editTrip} onclose={() => (editTrip = null)} onsaved={() => (load(), open === editTrip?.id && (open = null))} />{/if}
{#if editEntry}<LogEdit entry={editEntry} onclose={() => (editEntry = null)} onsaved={() => open && loadEntries(open)} />{/if}

<style>
	.screen { position: fixed; inset: 0; z-index: 60; background: var(--panel); display: flex; flex-direction: column; color: var(--text); }
	header { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; border-bottom: 1px solid var(--line); }
	/* Scrollbereich über die ganze Breite (auch die Ränder scrollen), Inhalt per Innenabstand mittig auf max. 1100 px */
	.body { flex: 1; min-height: 0; overflow: auto; padding: 12px max(12px, calc((100% - 1100px) / 2)); display: flex; flex-direction: column; gap: 8px; width: 100%; box-sizing: border-box; }
	.small { font-size: 12px; }
	.warn { color: var(--warn); }
	.mini { min-height: 28px; padding: 2px 8px; font-size: 12px; display: inline-flex; gap: 4px; align-items: center; }
	.stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 6px; }
	.stats > div { background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 2px; }
	.stats b { font-size: 20px; }
	.stats span { font-size: 11px; color: var(--muted); }
	h4 { margin: 10px 0 0; font-size: 13px; color: var(--muted); text-transform: capitalize; }
	.trip { border: 1px solid var(--line); border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
	.trip.live { border-color: var(--ok); }
	.hrow { display: flex; gap: 6px; align-items: center; }
	.head { all: unset; cursor: pointer; display: flex; gap: 8px; align-items: center; flex: 1; min-width: 0; }
	.head .spacer { flex: 1; }
	/* Aufklappen deutlich machen: Pfeil dreht sich, ganze Kachel reagiert auf Hover */
	.chev { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; flex: none; border-radius: 6px; background: var(--btn); color: var(--accent); transition: transform 0.2s; }
	.trip { transition: background 0.15s, border-color 0.15s; }
	.trip:hover { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 6%, transparent); }
	.trip.open { border-color: var(--accent); }
	.trip.open .chev { transform: rotate(90deg); background: var(--accent); color: var(--panel); }
	.tools { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
	.tools input { flex: 1; min-width: 140px; }
	.tools input, .tools select { font: inherit; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 4px 8px; min-height: 32px; }
	.head:focus-visible { outline: 2px solid var(--focus); }
	.name { font-weight: 700; }
	.bar { display: block; height: 6px; border-radius: 3px; background: var(--warn); overflow: hidden; flex: 1; }
	.bar > i { display: block; height: 100%; background: var(--ok); }
	.ratio { display: flex; gap: 8px; align-items: center; }
	.chips { display: flex; flex-wrap: wrap; gap: 4px; }
	.chips span { background: var(--btn); border-radius: 10px; padding: 1px 8px; }
	.chips .sail { color: var(--ok); }
	.chips .eng { color: var(--warn); }
	.detail { display: flex; flex-direction: column; gap: 8px; }
	.legend { display: flex; align-items: center; gap: 6px; margin-top: 4px; }
	.legend .sw { width: 16px; height: 3px; border-radius: 2px; margin-left: 6px; }
	.map { height: 260px; border-radius: 8px; background: var(--chart-bg); display: flex; align-items: center; justify-content: center; }
	.charts { color: var(--text); }
	.title { display: flex; justify-content: space-between; align-items: center; }
	.exp { display: flex; gap: 6px; }
	.tbl { overflow: auto; max-height: 60vh; border: 1px solid var(--line); border-radius: 8px; }
	table { border-collapse: collapse; width: 100%; white-space: nowrap; }
	th { position: sticky; top: 0; background: var(--panel); text-align: left; }
	th, td { padding: 3px 6px; border-bottom: 1px solid var(--line); vertical-align: top; }
	tr.p td { color: var(--muted); }
	tr.e td { color: var(--warn); }
	tr.n td { font-weight: 600; }
	.txt { white-space: normal; min-width: 160px; }
</style>
