// Küstenwache vom Pi (/tiles/api/coastwatch, alle 10 s gerechnet): Korridor voraus, Landfall, Legerwall,
// Ankerkreis, Drift, MOB-Drift. Einstellungen und Datenstand liegen ebenfalls auf dem Pi (gilt für alle Geräte).
export interface CoastCfg {
	on: boolean; warnMin: number; alarmMin: number; safeNm: number; minDepth: number; minKn: number; fanDeg: number;
	leeOn: boolean; leeKn: number; leeM: number; anchorCircOn: boolean; driftOn: boolean; driftMin: number;
}
interface Hit { m: number; min: number; lat: number; lon: number }
export interface CoastState {
	t: number;
	sog: number | null;
	/** kürzester Abstand Boot → Küste in m (null: weiter als 10 km oder keine Küstendaten) */
	shore?: number | null;
	corridor: null | ({ level: 'ok' | 'warn' | 'alarm'; rangeM: number; dirs: number[]; safeM: number; snoozed: boolean; kind?: 'land' | 'shallow' } & Partial<Hit>);
	landfall: null | { m: number | null; min: number | null; lat?: number; lon?: number };
	lee: null | { m: number; tws: number };
	anchorCirc: null | { m: number; rad: number; clear: number };
	drift: null | { m: number; min: number; kind: 'land' | 'shallow' };
	mob: { id: number; lat: number; lon: number; driftKn: number; m: number | null; min: number | null }[];
	cfg: CoastCfg;
	snoozeUntil: number;
	data: { coast: 'osm' | 'ne' | null; depth: boolean };
	/** AIS-Zustand (SignalK-Plugin suki-ais-own): woher AIS gerade kommt, Ziele je Weg in den letzten 5 min */
	aisFeed?: AisFeed | null;
}
export interface AisFeed { t: number; host: string; source: 'bus' | 'cortex' | 'none'; fallbackSince: number | null; busLast: number | null; rawLast: number | null; busTargets: number; rawTargets: number; fbSent: number }
export interface CoastData {
	running: boolean; step: string; pct: number; error: string | null; started?: number; finished?: number;
	coast: 'osm' | 'ne' | null; depth: boolean;
	sources: Partial<Record<'ne' | 'osm' | 'gebco', { at: number; bytes: number; segments?: number }>>;
}

export const coastw = $state({ s: null as CoastState | null, ok: false });
const API = '/tiles/api/coastwatch';

async function load() {
	const j = await fetch(API, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	coastw.ok = !!j?.t;
	coastw.s = j?.t ? j : null;
}
export function startCoastWatch() {
	load();
	const iv = setInterval(load, 10e3);
	return () => clearInterval(iv);
}
export async function saveCoastCfg(c: CoastCfg) {
	const r = await fetch(`${API}/cfg`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) }).catch(() => null);
	await load();
	return !!r?.ok;
}
/** „Ansteuerung“: Korridorwarnung für min Minuten stumm (0 = wieder an) */
export async function snoozeCoast(min: number) {
	await fetch(`${API}/snooze`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ min }) }).catch(() => null);
	await load();
}
export const coastData = async (): Promise<CoastData | null> => fetch('/tiles/api/coastdata', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
export const updateCoastData = async () => fetch('/tiles/api/coastdata/update', { method: 'POST' }).then((r) => r.ok).catch(() => false);

/** woher AIS gerade kommt: bus | cortex | none, null = unbekannt (Zustand fehlt oder älter als 60 s) */
export function aisSource(): AisFeed['source'] | null {
	const f = coastw.s?.aisFeed;
	return f && Date.now() - f.t < 60e3 ? f.source : null;
}
