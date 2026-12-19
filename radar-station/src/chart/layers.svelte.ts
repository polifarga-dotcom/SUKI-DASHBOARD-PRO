import { settings } from '../lib/settings.svelte';
// Ebenen der Kartenunterlage: Anbieter-Katalog vom Pi (chart-proxy) + gerätelokale Auswahl, Deckkraft,
// Reihenfolge, Ausrichtungs-Versatz und benannte Presets.

export type Kind = 'base' | 'satellite' | 'depth' | 'overlay';

export interface OptionDef {
	type: 'select' | 'text' | 'number';
	values?: string[];
	min?: number;
	max?: number;
	default: string | number;
}

export interface ProviderInfo {
	id: string;
	/** eigene Karten: frühere, pfadabhängige ID (Umstellung gespeicherter Auswahl) */
	legacy?: string;
	name: string;
	kind: Kind;
	resolution: string | null;
	maxNativeZoom: number;
	/** Online-Seekarte (LINZ): Ebene in der Seekarten-Liste */
	chart?: boolean;
	/** Renderer-Version (neue Zahl = Kacheln im Browser-Cache veraltet) */
	v?: number;
	mode: 'cache' | 'live' | 'direct' | 'local';
	prefetch: boolean;
	prefetchMax: number;
	needsKey: boolean;
	/** teilt den Schlüssel dieses Anbieters */
	keyFrom?: string;
	keySet: boolean;
	keyLabel?: string;
	keyUrl?: string;
	attribution: string;
	info: string;
	/** Teil-Ebenen mit Gebiet [W, S, O, N]: je eine Kachel ?l=Index (SHOM) */
	sub?: number[][];
	options: Record<string, OptionDef>;
	values: Record<string, string | number>;
	directUrl?: string;
	status: { ok: boolean; err?: string; t: number } | null;
	/** Offline-Karten: Abdeckung [W, S, O, N] (null = unbekannt/überall) */
	bounds?: number[] | null;
	/** eigene Karten: Punkt mit Kacheln [Lon, Lat] für „Auf der Karte zeigen“ */
	center?: number[] | null;
	/** eigene Karten: kleinste vorhandene Zoomstufe */
	minNativeZoom?: number | null;
}

export interface LayerCfg {
	id: string; // Anbieter-ID oder 'coral'
	on: boolean;
	opacity: number;
	/** Ausrichtungs-Versatz in m (Ost, Nord) */
	dx: number;
	dy: number;
	/** Wetter: Symbole (statisch), Strömungslinien (animiert) oder beides */
	mode?: 'static' | 'animated' | 'both';
	/** Wetter (Wind): Isobaren */
	isobars?: boolean;
	/** Farbfläche aus einem Zusatzwert statt Wind/Welle (Regen, Wolken, CAPE, Temperatur) */
	fill?: 'gust' | 'rain' | 'cloud' | 'cape' | 'temp';
	/** veraltet (bis 2026-11-20): animiert zusätzlich → mode 'both' */
	flow?: boolean;
}

/** Kartenansicht im Preset: Zoom (Bildradius in m), ob unabhängig vom Radar gezoomt wird, Radar-Deckkraft */
export interface PresetView {
	range: number;
	free: boolean;
	radarOpacity: number;
	// seit 2026-12: Karte an/aus, Deckkraft und Splitscreen (ältere Presets ohne diese Felder lassen sie unverändert)
	chart?: boolean;
	chartOpacity?: number;
	chartSplit?: 'off' | 'split' | 'swipe';
	chartLink?: boolean;
	swipeX?: number;
}
/** aktuelle Kartenansicht (schreibt RadarPane) und gewünschter Zoom aus einem Preset (liest RadarPane) */
/** Karte an einer Stelle zeigen (Karte einschalten, Mitte dorthin, Maßstab rangeM bis zum Rand); zurück per „Boot“-Knopf */
export function showOnChart(lat: number, lon: number, rangeM = 1500) {
	settings.chart = true;
	mapView.goto = { lat, lon };
	mapView.want = rangeM;
}
export const mapView = $state({ range: 0, want: 0, goto: null as null | { lat: number; lon: number }, pan: null as null | { lat: number; lon: number } });

/** eigene Karte einschalten und die Karte dorthin schieben (Zoom etwa eine Stufe über ihrem kleinsten) */
export function showChart(p: ProviderInfo) {
	if (!p.center) return;
	const l = chartCfg.layers.find((x) => x.id === p.id);
	if (l) l.on = true;
	const [lon, lat] = p.center;
	const minZ = Number(p.resolution?.match(/^z(\d+)/)?.[1] ?? p.maxNativeZoom - 3);
	const z = Math.min(p.maxNativeZoom, minZ + 1);
	settings.chart = true;
	mapView.goto = { lat, lon };
	mapView.want = Math.round((400 * 156543 * Math.cos((lat * Math.PI) / 180)) / 2 ** z); // m bis zum Rand bei ~400 px Radius
}

export interface ChartCfg {
	base: string; // 'osm' | 'none' | Satelliten-ID als Basis
	baseOpacity: number;
	layers: LayerCfg[]; // unten → oben
	seamarks: boolean;
	seamarkOpacity: number;
	presets: { name: string; cfg: Omit<ChartCfg, 'presets'>; view?: PresetView }[];
	/** Zähler, der bei Anbieter-Optionsänderungen hochgeht (Kacheln neu laden) */
	rev: number;
	/** Bild B (Split / Wischvergleich): eigene Grundkarte und eingeschaltete Ebenen; Deckkraft, Versatz, Reihenfolge wie A */
	b: { base: string; on: string[]; seamarks: boolean };
}

export const providers = $state({ list: [] as ProviderInfo[], loaded: false, error: '' });

const KEY = 'suki-radar-chart-v1';

const DEFAULT_ORDER = ['emodnet', 'gebco', 'eox', 'copernicus', 'esri', 'mapbox', 'maptiler', 'google', 'gibs', 'coral', 'anch', 'ancalarm', 'coast'];
const DEFAULT_OPACITY: Record<string, number> = { emodnet: 0.5, gebco: 0.5, emodnet_contours: 1, suki_sonar: 1, emodnet_quality: 0.5, gebco_tid: 0.4, gmrt: 0.5, shom_dtm: 0.8, coral: 0.6, anch: 1, ancalarm: 1, coast: 1 };

function defaults(): ChartCfg {
	return {
		base: 'osm',
		baseOpacity: 1,
		layers: DEFAULT_ORDER.map((id) => ({ id, on: false, opacity: DEFAULT_OPACITY[id] ?? 0.25, dx: 0, dy: 0 })),
		seamarks: true,
		seamarkOpacity: 1,
		presets: [],
		rev: 0,
		b: { base: 'eox', on: [], seamarks: false }
	};
}

function load(): ChartCfg {
	try {
		const raw = localStorage.getItem(KEY);
		if (raw) {
			const c = { ...defaults(), ...JSON.parse(raw) } as ChartCfg;
			for (const l of c.layers)
				if (l.flow) {
					l.mode = 'both';
					delete l.flow;
				}
			// neue Anbieter ergänzen
			for (const id of DEFAULT_ORDER) if (!c.layers.some((l) => l.id === id)) c.layers.push({ id, on: false, opacity: DEFAULT_OPACITY[id] ?? 0.25, dx: 0, dy: 0 });
			return c;
		}
	} catch {
		/* ignore */
	}
	return defaults();
}

export const chartCfg: ChartCfg = $state(load());

$effect.root(() => {
	$effect(() => {
		const s = JSON.stringify(chartCfg);
		try {
			localStorage.setItem(KEY, s);
		} catch {
			/* ignore */
		}
	});
});

export async function loadProviders() {
	try {
		const r = await fetch('/tiles/api/providers', { cache: 'no-store' });
		if (!r.ok) throw new Error(String(r.status));
		providers.list = await r.json();
		migrateIds();
		// gelöschte eigene Karten (u_…) aus der Ebenenliste entfernen
		chartCfg.layers = chartCfg.layers.filter((l) => !l.id.startsWith('u_') || providers.list.some((p) => p.id === l.id));
		providers.loaded = true;
		providers.error = '';
		for (const p of providers.list)
			if (p.kind !== 'base' && (p.kind !== 'overlay' || p.mode === 'local' || p.chart) && !chartCfg.layers.some((l) => l.id === p.id))
				chartCfg.layers.push({ id: p.id, on: false, opacity: DEFAULT_OPACITY[p.id] ?? (p.kind === 'overlay' ? 1 : 0.25), dx: 0, dy: 0 });
	} catch (e) {
		providers.error = 'Chart server not reachable';
	}
}

/** alte pfadabhängige Karten-IDs (u_…) auf die neuen Inhalts-IDs umstellen – Auswahl, Presets, Favoriten */
function migrateIds() {
	const m = new Map(providers.list.flatMap((p) => (p.legacy && p.legacy !== p.id ? [[p.legacy, p.id]] : [])));
	if (!m.size) return;
	const fix = (ls: LayerCfg[]) => {
		let n = 0;
		for (const l of ls) if (m.has(l.id) && !ls.some((x) => x.id === m.get(l.id))) (l.id = m.get(l.id)!), n++;
		return n;
	};
	fix(chartCfg.layers);
	if (chartCfg.presets.reduce((n, p) => n + fix(p.cfg.layers), 0)) pushPresets();
	if (settings.wxFavs.some((id) => m.has(id))) settings.wxFavs = settings.wxFavs.map((id) => m.get(id) ?? id);
}

// Layer-Presets liegen auf dem Pi (für alle Geräte); die laufende Auswahl bleibt pro Gerät
const PRESETS = '/tiles/api/presets';
function pushPresets() {
	fetch(PRESETS, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify($state.snapshot(chartCfg.presets)) }).catch(() => null);
}
export async function loadPresets() {
	const r = await fetch(PRESETS, { cache: 'no-store' }).catch(() => null);
	if (!r?.ok) return; // offline: lokale Kopie bleibt
	const pi: ChartCfg['presets'] = await r.json();
	// einmalig je Gerät: Presets, die bisher nur hier lagen, mit hochladen (danach gilt der Pi – sonst kämen gelöschte wieder)
	let first = false;
	try {
		first = !localStorage.getItem('suki-presets-on-pi');
		localStorage.setItem('suki-presets-on-pi', '1');
	} catch {
		/* ignore */
	}
	const extra = first ? chartCfg.presets.filter((p) => !pi.some((x) => x.name === p.name)) : [];
	chartCfg.presets = [...pi, ...extra];
	if (extra.length) pushPresets();
	if (providers.loaded) migrateIds();
}

export const provider = (id: string) => providers.list.find((p) => p.id === id);

/** Ist die Ebene nutzbar (Schlüssel vorhanden)? */
export const usable = (id: string) => {
	if (id === 'coral' || id === 'anch' || id === 'ancalarm' || id === 'coast' || id.startsWith('wx:')) return true;
	const p = provider(id);
	return !!p && (!p.needsKey || p.keySet);
};

/** eine Stelle nach oben/unten – innerhalb der eigenen Gruppe (Wetter bzw. Karten-Ebenen) */
export function moveLayer(id: string, dir: 1 | -1) {
	const wxg = (x: string) => x.startsWith('wx:');
	const i = chartCfg.layers.findIndex((l) => l.id === id);
	let j = i + dir;
	while (j >= 0 && j < chartCfg.layers.length && wxg(chartCfg.layers[j].id) !== wxg(id)) j += dir;
	if (i < 0 || j < 0 || j >= chartCfg.layers.length) return;
	const a = chartCfg.layers;
	[a[i], a[j]] = [a[j], a[i]];
}

export function savePreset(name: string) {
	const { presets, ...cfg } = $state.snapshot(chartCfg);
	const i = chartCfg.presets.findIndex((p) => p.name === name);
	const { chart, chartOpacity, chartSplit, chartLink, swipeX } = settings;
	const entry = { name, cfg, view: { range: mapView.range, free: settings.chartZoomFree, radarOpacity: settings.radarOpacity, chart, chartOpacity, chartSplit, chartLink, swipeX } };
	if (i >= 0) chartCfg.presets[i] = entry;
	else chartCfg.presets.push(entry);
	pushPresets();
}

export function applyPreset(name: string) {
	const p = chartCfg.presets.find((x) => x.name === name);
	if (!p) return;
	const c = structuredClone($state.snapshot(p.cfg));
	Object.assign(chartCfg, { ...c, presets: chartCfg.presets, rev: chartCfg.rev + 1 });
	if (p.view) {
		// ältere Presets ohne Ansicht lassen Zoom und Radar-Deckkraft unverändert
		settings.chartZoomFree = p.view.free;
		settings.radarOpacity = p.view.radarOpacity;
		for (const k of ['chart', 'chartOpacity', 'chartSplit', 'chartLink', 'swipeX'] as const) if (p.view[k] != null) (settings[k] as unknown) = p.view[k];
		if (p.view.range > 0) mapView.want = p.view.range;
	}
}

export function deletePreset(name: string) {
	chartCfg.presets = chartCfg.presets.filter((p) => p.name !== name);
	pushPresets();
}

export async function putKey(id: string, key: string) {
	const r = await fetch('/tiles/api/keys', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, key }) });
	if (r.ok) await loadProviders();
	return r.ok;
}

export async function putOptions(id: string, values: Record<string, string | number>) {
	const r = await fetch('/tiles/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, values }) });
	if (r.ok) {
		await loadProviders();
		chartCfg.rev++;
	}
	return r.ok;
}

export async function testProvider(id: string): Promise<{ ok: boolean; error?: string }> {
	try {
		const r = await fetch(`/tiles/api/test/${id}`, { method: 'POST' });
		return await r.json();
	} catch (e) {
		return { ok: false, error: String(e) };
	}
}

/** Ebenen-Satz eines Bildes: 0 = A (Hauptkarte), 1 = B; Wetter gibt es nur in A */
export function setOf(set: number) {
	const b = set === 1 ? chartCfg.b : null;
	return {
		base: b ? b.base : chartCfg.base,
		seamarks: b ? b.seamarks : chartCfg.seamarks,
		isOn: (l: LayerCfg) => (b ? b.on.includes(l.id) && !l.id.startsWith('wx:') : l.on)
	};
}

// Stapelung (Leaflet zIndex), unabhängig davon, wie lang die Ebenenliste wird:
// eigene Offline-Karten/CM93 ganz unten, darüber die übrigen Ebenen in Listenreihenfolge,
// dann Küstenlinie, Seezeichen und zuoberst der Ankeralarm (muss immer sichtbar sein).
export const Z_SEAMARK = 5000;
export const zOf = (id: string, i: number) => (id === 'ancalarm' ? 6000 : id === 'coast' ? 4000 : id === 'cm93' || id.startsWith('u_') ? 10 + i : 1000 + i);
// Ebenen, die nur zeichnen/beschriften und keine Karte verdecken
const NOT_CHART = (id: string) => id.startsWith('wx:') || ['anch', 'ancalarm', 'coast', 'coral'].includes(id);

/** oberste sichtbare Karte eines Bildes (verdeckt alles darunter, je nach Deckkraft), Grundkarte zählt mit */
export function topLayer(set: number): { name: string; opacity: number } | null {
	const c = setOf(set);
	let best: { id: string; z: number; opacity: number } | null = c.base !== 'none' && usable(c.base) ? { id: c.base, z: 1, opacity: chartCfg.baseOpacity } : null;
	chartCfg.layers.forEach((l, i) => {
		if (!c.isOn(l) || !usable(l.id) || NOT_CHART(l.id) || l.id === c.base) return;
		const z = zOf(l.id, i);
		if (!best || z > best.z) best = { id: l.id, z, opacity: l.opacity };
	});
	return best && { name: provider(best.id)?.name ?? best.id, opacity: best.opacity };
}

/** Kurzname eines Bildes für die Anzeige: Grundkarte + Karten-Ebenen (ohne Ankerplätze/Küste), z. B. „EOX + GEBCO +2“ */
export function setLabel(set: number) {
	const c = setOf(set);
	const names = [c.base !== 'none' ? (provider(c.base)?.name ?? c.base) : '', ...chartCfg.layers.filter((l) => c.isOn(l) && !l.id.startsWith('wx:') && !['anch', 'ancalarm', 'coast'].includes(l.id)).map((l) => provider(l.id)?.name ?? l.id)].filter(Boolean);
	return names.length > 2 ? `${names.slice(0, 2).join(' + ')} +${names.length - 2}` : names.join(' + ') || '—';
}

/** Quellenangaben der aktiven Ebenen (Lizenzpflicht) der angegebenen Bilder */
export function activeAttributions(sets: number[] = [0]): string[] {
	const ids = new Set<string>();
	for (const set of sets) {
		const c = setOf(set);
		if (c.base !== 'none') ids.add(c.base);
		for (const l of chartCfg.layers) if (c.isOn(l) && usable(l.id)) ids.add(l.id);
		if (c.seamarks) ids.add('seamark');
	}
	const out: string[] = [];
	for (const id of ids) {
		if (id === 'coral') out.push('Allen Coral Atlas');
		else if (id === 'anch') out.push('Anchorages © OpenStreetMap contributors (ODbL)');
		else if (id === 'coast') out.push('Coastline © OpenStreetMap contributors (ODbL), Natural Earth');
		else if (id.startsWith('wx:')) {
			if (!out.includes('Weather: Open-Meteo.com (CC BY 4.0)')) out.push('Weather: Open-Meteo.com (CC BY 4.0)');
		}
		else {
			const p = provider(id);
			if (p) out.push(p.attribution);
		}
	}
	return out;
}

// ── Revier-Download / Cache (chart-proxy) ──
export interface PrefetchJob {
	id: string;
	provider: string;
	total: number;
	done: number;
	failed: number;
	cached: number;
	state: 'running' | 'done' | 'cancelled';
	started: number;
	zmin: number;
	zmax: number;
}

async function api<T>(url: string, init?: RequestInit): Promise<T & { error?: string }> {
	const r = await fetch(url, { cache: 'no-store', ...init });
	const j = await r.json().catch(() => ({}));
	return r.ok ? j : { ...j, error: j.error ?? String(r.status) };
}

export const prefetchEstimate = (id: string, bbox: number[], zmin: number, zmax: number) =>
	api<{ total: number; estMB: number; zmin: number; zmax: number; limit: number }>('/tiles/api/prefetch', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ id, bbox, zmin, zmax, dryRun: true })
	});

export const prefetchStart = (id: string, bbox: number[], zmin: number, zmax: number) =>
	api<PrefetchJob>('/tiles/api/prefetch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, bbox, zmin, zmax }) });

export const prefetchJobs = () => api<PrefetchJob[]>('/tiles/api/prefetch');
export const prefetchCancel = (job: string) => api<{ ok: boolean }>(`/tiles/api/prefetch/${job}`, { method: 'DELETE' });
export const cacheInfo = () => api<Record<string, { bytes: number; files: number }>>('/tiles/api/cache');
export const cacheClear = (id: string) => api<{ ok: boolean }>(`/tiles/api/cache/${id}`, { method: 'DELETE' });
