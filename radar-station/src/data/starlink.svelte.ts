// Starlink-Erinnerung vom Pi (/tiles/api/starlink): warn = nach Offshore-Fahrt wieder < 6 sm vom Land
export const starlink = $state({ warn: 0, offshore: 0, distNm: null as number | null, offNm: 12, backNm: 6 });

async function load() {
	const j = await fetch('/tiles/api/starlink', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	if (j) Object.assign(starlink, { warn: j.warn ?? 0, offshore: j.offshore ?? 0, distNm: j.distNm ?? null, offNm: j.offNm ?? 12, backNm: j.backNm ?? 6 });
}
/** Abstände der Ocean-Mode-Erinnerung auf dem Pi speichern (gilt für alle Geräte) */
export async function setStarlinkCfg(c: { offNm: number; backNm: number }) {
	const r = await fetch('/tiles/api/starlink/cfg', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) }).catch(() => null);
	if (r?.ok) Object.assign(starlink, await r.json());
}

// Datenzähler + Online-Status (/tiles/api/starlink/usage, Pi liest die Antenne jede Minute) – rein informativ
export interface SlUsage {
	t: number; reachable: boolean; online: boolean; latencyMs?: number | null; dlBps?: number | null; ulBps?: number | null;
	days: Record<string, { dl: number; ul: number }>;
	/** Internet-Verkehr des Pi je Tag: wan, fwd, svc:<dienst>, ts:<tailscale-gerät> (Bytes) */
	acct?: Record<string, Record<string, { up: number; dn: number }>>;
	/** Antennenverkehr je Tag, nur gezählt während suki-netacct lief (gleicher Zeitraum wie acct) */
	dishAcct?: Record<string, { dl: number; ul: number }>;
	/** Pi-hole: DNS-Abfragen je Gerät und Hauptdomain (Anzahl, keine Datenmenge), alle 10 min neu */
	dns?: { t: number } & Record<'today' | 'week' | 'month', DnsPeriod | undefined> | null;
}
export const slUsage = $state({ u: null as SlUsage | null });
async function loadUsage() {
	slUsage.u = await fetch('/tiles/api/starlink/usage', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
}
export function startStarlink() {
	load();
	loadUsage();
	const iv = setInterval(load, 60e3);
	const iu = setInterval(loadUsage, 30e3);
	return () => (clearInterval(iv), clearInterval(iu));
}
/** Crew hat Ocean Mode zurückgestellt → auf dem Pi quittieren (gilt für alle Geräte) */
export async function ackStarlink() {
	starlink.warn = 0;
	await fetch('/tiles/api/starlink/ack', { method: 'POST' }).catch(() => null);
	load();
}

export interface DnsPeriod {
	clients: { ip: string; name: string; n: number; top: { d: string; n: number }[] }[];
	domains: { d: string; n: number }[];
}
