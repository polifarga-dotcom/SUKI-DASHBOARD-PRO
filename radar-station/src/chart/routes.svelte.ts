// Routenverwaltung: Routen liegen auf dem Pi (/tiles/api/routes), alle Geräte sehen dieselben.
// Anlegen/Bearbeiten über das Messwerkzeug auf der Karte (tools.measure), rt.editing = bearbeitete Route.
import { cleanRoute, parseRoutes, EXPORTS, ROUTE_COLORS } from '../../pi/chart-proxy/routes.mjs';
import type { LatLon } from '../lib/geo';

export interface RoutePt extends LatLon {
	name?: string;
}
export interface Route {
	id: string;
	name: string;
	color: string;
	show: boolean;
	pts: RoutePt[];
	/** nur bei „Route hierhin“: Ergebnis der Berechnung (fällt beim Bearbeiten der Punkte weg) */
	plan?: PlanData;
	updated?: number;
}
export type ExportFmt = keyof typeof EXPORTS;

export type PlanInfo = PlanData & { id: string };
export interface PlanData {
	lenM: number;
	minDepth: number;
	clearM: number;
	src: { cm93: number; gebco: number };
	snapped: { start: boolean; end: boolean };
	/** Meter durch Verkehrstrennung / Sperr-, Militär-, Verklappungsgebiet / Vorsichtsgebiet */
	warn?: { tss: number; restricted: number; caution: number };
	/** Anfang jedes Abschnitts durch das jeweilige Hinweisgebiet */
	at?: { tss: LatLon[]; restricted: LatLon[]; caution: LatLon[] };
	airDraft: number;
	/** Zeitpunkt der Berechnung (ms) */
	t?: number;
}
export interface PlanErr {
	error: string;
	p?: Record<string, string | number>;
	leg?: { k: number; n: number };
}
export const rt = $state({
	list: [] as Route[],
	err: '',
	editing: null as string | null,
	plan: null as null | 'busy' | PlanInfo,
	/** letzter Fehler von „Route hierhin“ */
	planErr: null as null | PlanErr,
	/** Ergebnis-Meldung auf der Karte sichtbar (bis zum X) */
	planShow: false,
	/** zuletzt angesprungene Hinweisstelle ("tss1" …); gesetzt = Meldung auf der Karte kompakt */
	planSpot: '',
	/** Route, deren Hinweisstellen auf der Routenlinie markiert sind ('' = keine) */
	marks: ''
});
const URL_ = '/tiles/api/routes';
export const newRouteId = () => Math.random().toString(36).slice(2, 10);

export async function loadRoutes() {
	try {
		const r = await fetch(URL_, { cache: 'no-store' });
		if (!r.ok) throw new Error(String(r.status));
		rt.list = ((await r.json()) as Route[]).sort((a, b) => a.name.localeCompare(b.name));
		rt.err = '';
	} catch (e) {
		rt.err = String((e as Error).message ?? e);
	}
}

export async function saveRoute(r: Omit<Route, 'id'> & { id?: string }) {
	const doc = cleanRoute({ ...r, id: r.id ?? newRouteId() });
	if (!doc) return (rt.err = 'Route needs at least 2 points'), null;
	const res = await fetch(URL_, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(doc) }).catch(() => null);
	if (!res?.ok) return (rt.err = res ? ((await res.json().catch(() => ({}))).error ?? String(res.status)) : 'Pi not reachable'), null;
	await loadRoutes();
	return doc as Route;
}

export async function deleteRoute(id: string) {
	await fetch(`${URL_}/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
	if (rt.editing === id) rt.editing = null;
	await loadRoutes();
}

export interface LegCheck {
	i: number;
	len: number;
	land: { m: number; lat: number; lon: number } | null;
	shallow: { m: number; z: number; lat: number; lon: number } | null;
	noChart: { frac: number; lat: number; lon: number } | null;
}
export interface RouteCheck {
	legs: LegCheck[];
	data: { coast: boolean; depth: boolean; charts: number };
	minDepth: number;
	error?: string;
}
/** Sicherheitscheck auf dem Pi (Küste, GEBCO-Tiefe, eigene Detailkarten) */
export async function checkRouteOnPi(id: string, minDepth: number): Promise<RouteCheck | { error: string }> {
	const r = await fetch(`${URL_}/check/${encodeURIComponent(id)}?min=${minDepth}`, { cache: 'no-store' }).catch(() => null);
	if (!r) return { error: 'Pi not reachable' };
	const j = await r.json().catch(() => ({ error: String(r.status) }));
	return r.ok ? j : { error: j.error ?? String(r.status) };
}

/** „Route hierhin“: kürzesten Weg mit Mindesttiefe/Abstand auf dem Pi rechnen und als neue Route speichern */
export async function planRouteTo(from: LatLon, to: LatLon, minDepth: number, clearM: number, airDraft = 0) {
	rt.err = '';
	rt.planErr = null;
	rt.planShow = true;
	rt.planSpot = '';
	rt.plan = 'busy';
	const res = await fetch(`${URL_}/plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to, minDepth, clearM, airDraft }) }).catch(() => null);
	const j = res ? await res.json().catch(() => ({ error: String(res.status) })) : { error: 'Pi not reachable' };
	if (!res?.ok || j.error) return (rt.plan = null), (rt.planErr = { error: j.error ?? String(res?.status), p: j.p, leg: j.leg }), null;
	const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	const plan: PlanData = { lenM: j.lenM, minDepth, clearM, src: j.src, snapped: j.snapped, warn: j.warn, at: j.at, airDraft, t: Date.now() };
	const r = await saveRoute({ name: `Auto ${time}`, color: nextColor(), show: true, pts: j.pts, plan });
	rt.plan = r ? { ...plan, id: r.id } : null;
	if (!r) rt.planErr = { error: rt.err || 'Pi not reachable' };
	return r;
}

export const nextColor = () => ROUTE_COLORS[rt.list.length % ROUTE_COLORS.length];

/** ZIP (KMZ) ohne Bibliothek: erste .kml-Datei aus dem Archiv lesen */
async function unzipKml(buf: ArrayBuffer) {
	const v = new DataView(buf);
	for (let o = 0; o + 30 < buf.byteLength && v.getUint32(o, true) === 0x04034b50; ) {
		const method = v.getUint16(o + 8, true);
		const size = v.getUint32(o + 18, true);
		const nLen = v.getUint16(o + 26, true);
		const xLen = v.getUint16(o + 28, true);
		const name = new TextDecoder().decode(new Uint8Array(buf, o + 30, nLen));
		const start = o + 30 + nLen + xLen;
		if (/\.kml$/i.test(name)) {
			const data = new Uint8Array(buf, start, size);
			if (method === 0) return new TextDecoder().decode(data);
			const out = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
			return await new Response(out).text();
		}
		o = start + size;
	}
	throw new Error('no KML in KMZ');
}

/** Dateien importieren → Anzahl neuer Routen */
export async function importFiles(files: FileList | File[]) {
	let n = 0;
	for (const f of Array.from(files)) {
		const text = /\.kmz$/i.test(f.name) ? await unzipKml(await f.arrayBuffer()) : await f.text();
		for (const r of parseRoutes(text, f.name) as { name: string; pts: RoutePt[] }[]) {
			if (await saveRoute({ name: r.name, pts: r.pts, color: nextColor(), show: true })) n++;
		}
	}
	return n;
}

export function exportRoutes(routes: Route[], fmt: ExportFmt) {
	const e = EXPORTS[fmt];
	const base = routes.length === 1 ? routes[0].name.replace(/[^\w\-äöüÄÖÜß ]+/g, '').trim().replace(/\s+/g, '-') || 'route' : 'routes';
	const url = URL.createObjectURL(new Blob([e.make(routes)], { type: e.mime }));
	Object.assign(document.createElement('a'), { href: url, download: `${base}.${e.ext}` }).click();
	setTimeout(() => URL.revokeObjectURL(url), 10e3);
}

export function startRoutes() {
	loadRoutes();
	const t = setInterval(loadRoutes, 30e3);
	return () => clearInterval(t);
}
