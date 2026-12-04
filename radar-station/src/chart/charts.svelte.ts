// Eigene Karten (MBTiles) auf dem Pi: Ordnerbaum, Upload mit Fortschritt, Ordner anlegen, umbenennen, löschen.
import { loadProviders, chartCfg } from './layers.svelte';

export interface ChartItem {
	path: string;
	dir: boolean;
	/** CM93-Ordner: wird als eine Vektorkarte (Ebene „CM93“) gezeichnet, Inhalt nicht aufgelistet */
	cm93?: boolean;
	size: number;
	mtime: number;
	chart?: { id: string; name: string; format: string | null; minzoom: number; maxzoom: number; bounds: number[] | null; error: string | null };
}
export interface ConvJob {
	id: string;
	name: string;
	folder: string;
	state: 'queued' | 'converting' | 'done' | 'error';
	msg: string;
	t: number;
}
export const charts = $state({ tree: [] as ChartItem[], jobs: [] as ConvJob[], free: 0, total: 0, ok: false, upload: null as null | { name: string; pct: number }, error: '' });
const API = '/tiles/api/charts';

async function call(r: Promise<Response>) {
	const res = await r.catch(() => null);
	const j = await res?.json().catch(() => null);
	charts.error = res?.ok ? '' : (j?.error ?? 'Chart server not reachable');
	if (j?.tree) charts.tree = j.tree;
	await loadProviders();
	return !!res?.ok;
}
export async function loadCharts() {
	const j = await fetch(API, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	charts.ok = !!j;
	if (j) Object.assign(charts, { tree: j.tree, free: j.free, total: j.total ?? 0, jobs: j.jobs ?? [] });
	// solange der Pi umwandelt, alle 5 s nachsehen (danach erscheinen die neuen Karten als Ebenen)
	const busy = charts.jobs.some((x) => x.state === 'queued' || x.state === 'converting');
	if (busy && !poll) poll = setTimeout(() => ((poll = 0), loadCharts().then(loadProviders).then(enableNew)), 5e3);
}
let poll = 0;

// Karten, die vor dem eigenen Upload schon da waren; neu hinzugekommene werden auf diesem Gerät eingeschaltet
let known: Set<string> | null = null;
const chartIds = () => charts.tree.flatMap((x) => (x.chart && !x.chart.error ? [x.chart.id] : []));
function enableNew() {
	if (!known) return;
	for (const id of chartIds())
		if (!known.has(id)) {
			const l = chartCfg.layers.find((x) => x.id === id);
			if (l) (l.on = true), known.add(id);
		}
	if (!charts.upload && !charts.jobs.some((x) => x.state === 'queued' || x.state === 'converting')) known = null;
}
const post = (what: string, b: object) => call(fetch(`${API}/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }));
export const mkdir = (path: string) => post('mkdir', { path });
/** umbenennen oder verschieben; eingeschaltete Karten bleiben eingeschaltet (die Ebenen-ID hängt am Pfad) */
// Karten-ID hängt am Inhalt, nicht am Pfad: Auswahl bleibt beim Umbenennen erhalten
export const rename = (from: string, to: string) => post('rename', { from, to });
export const remove = (path: string) => call(fetch(`${API}?path=${encodeURIComponent(path)}`, { method: 'DELETE' }));

/** Dateien nacheinander hochladen (XHR wegen Fortschritt); liefert Fehlertext oder '' */
export async function uploadCharts(folder: string, files: File[]) {
	let err = '';
	known ??= new Set(chartIds());
	for (const f of files) {
		charts.upload = { name: f.name, pct: 0 };
		const path = (folder ? folder + '/' : '') + f.name;
		const e = await new Promise<string>((res) => {
			const x = new XMLHttpRequest();
			x.open('PUT', `${API}/file?path=${encodeURIComponent(path)}`);
			x.upload.onprogress = (ev) => charts.upload && ev.lengthComputable && (charts.upload.pct = ev.loaded / ev.total);
			x.onload = () => res(x.status < 300 ? '' : (JSON.parse(x.responseText || '{}').error ?? String(x.status)));
			x.onerror = () => res('upload failed');
			x.send(f);
		});
		if (e) err = `${f.name}: ${e}`;
	}
	charts.upload = null;
	await loadCharts();
	await loadProviders();
	enableNew();
	return err;
}
