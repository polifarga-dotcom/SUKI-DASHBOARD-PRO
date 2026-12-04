// Ankerplatz-Logbuch vom Pi (chart-proxy anchorlog.mjs): Besuche je eigenem Ankerplatz, Boote vor Anker, Wiedersehen.
export interface LogBoat {
	m: string;
	nm: string;
	ty: string;
	len: number | null;
	cs: string;
	from: number;
	to: number;
	note?: string;
}
export interface Meet {
	m: string;
	nm: string;
	t: number;
	acked?: boolean;
	prev: { visit: string; anch: string; name: string; from: number; to: number | null }[];
}
export interface Visit {
	id: string;
	anch: string;
	from: number;
	to: number | null;
	lat: number;
	lon: number;
	rad: number | null;
	depth: number | null;
	note?: string;
	boats: LogBoat[];
	met: Meet[];
	/** stärkster Wind kn, weitester Abstand zum Anker m, Anzahl Ankeralarme */
	wmax?: number;
	dmax?: number;
	alarms?: number;
}
export interface Profile {
	fav: boolean;
	note: string;
	contact: string;
	link?: string;
}
export interface Notice {
	id: string;
	kind: 'friend';
	m: string;
	nm: string;
	t: number;
	d: number | null;
	acked?: boolean;
}

export const alog = $state({ visits: [] as Visit[], profiles: {} as Record<string, Profile>, notices: [] as Notice[], ok: false });

export async function loadAnchorLog() {
	try {
		const r = await fetch('/tiles/api/anchorlog', { cache: 'no-store' });
		if (!r.ok) throw new Error(String(r.status));
		const d = await r.json();
		alog.visits = d.visits ?? [];
		alog.profiles = d.profiles ?? {};
		alog.notices = d.notices ?? [];
		alog.ok = true;
	} catch {
		alog.ok = false;
	}
}

async function put(id: string, patch: object) {
	await fetch(`/tiles/api/anchorlog/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }).catch(() => null);
	await loadAnchorLog();
}
export const noteVisit = (id: string, note: string) => put(id, { note });
export const noteBoat = (id: string, m: string, note: string) => put(id, { boat: { m, note } });
export const removeBoat = (id: string, m: string) => put(id, { boat: { m, remove: true } });
export const ackMeet = (id: string, m: string) => put(id, { ackMet: m });
export async function setProfile(m: string, patch: Partial<Profile>) {
	alog.profiles[m] = Object.assign({ fav: false, note: '', contact: '' }, alog.profiles[m], patch);
	await fetch(`/tiles/api/anchorlog/boat/${m}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }).catch(() => null);
}
export async function ackNotice(id: string) {
	await fetch(`/tiles/api/anchorlog/notice/${encodeURIComponent(id)}`, { method: 'PUT' }).catch(() => null);
	await loadAnchorLog();
}
/** Freunde, die in den letzten 12 h wieder im AIS aufgetaucht sind (nicht quittiert) */
export const openFriends = () => alog.notices.filter((n) => !n.acked && Date.now() - n.t < 12 * 3600e3);

export async function deleteVisit(id: string) {
	await fetch(`/tiles/api/anchorlog/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
	await loadAnchorLog();
}

/** offene Wiedersehens-Meldungen des laufenden Besuchs */
export const openMeets = () => alog.visits.filter((v) => v.to == null).flatMap((v) => v.met.filter((x) => !x.acked).map((x) => ({ visit: v, meet: x })));

export function startAnchorLog() {
	loadAnchorLog();
	const t = setInterval(loadAnchorLog, 60e3);
	return () => clearInterval(t);
}
