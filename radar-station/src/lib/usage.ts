// Verbrauchsstatistik: Zeiträume aus den Tageswerten des Pi (Kalendertage in Bordzeit)
export interface TankDay { u: number; a: number }
export interface BatDay { cin: number; cout: number; ain: number; aout: number; pv: number; smin: number | null; smax: number | null }
export interface SolarDay { y: number; peak: number; m: Record<string, number> }
export interface UsageDay { t?: Record<string, TankDay>; b?: BatDay; bx?: Record<string, BatDay>; s?: SolarDay }
export interface UsageEvent { k: string; t0: number; t1: number; l: number; open?: boolean }
export interface Usage { tz: string; days: Record<string, UsageDay>; years: Record<string, Record<string, Record<string, number>>>; trip: Record<string, Record<string, number>>; ev: UsageEvent[] }

export function dayKey(t: number, tz: string) {
	try {
		return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
	} catch {
		return new Date(t).toISOString().slice(0, 10);
	}
}
/** Tag key minus n Tage (Kalender, ohne Zeitzonenrechnung) */
export const addDays = (key: string, n: number) => new Date(Date.parse(key + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

export const PERIODS = ['Today', 'Yesterday', 'Last 7 days', 'Last 30 days', 'This month', 'Last month', 'This year', 'Last year'] as const;
export type Period = (typeof PERIODS)[number];

/** Tage eines Zeitraums (Schlüssel) und Anzahl Tage für den Tagesdurchschnitt */
export function periodDays(p: Period, today: string): string[] {
	const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => addDays(today, from + i));
	if (p === 'Today') return [today];
	if (p === 'Yesterday') return [addDays(today, -1)];
	if (p === 'Last 7 days') return range(-6, 7);
	if (p === 'Last 30 days') return range(-29, 30);
	if (p === 'This year') return rangeDays(today.slice(0, 4) + '-01-01', today);
	if (p === 'Last year') {
		const y = +today.slice(0, 4) - 1;
		return rangeDays(`${y}-01-01`, `${y}-12-31`);
	}
	const first = today.slice(0, 8) + '01';
	if (p === 'This month') return range(-(Date.parse(today) - Date.parse(first)) / 864e5, (Date.parse(today) - Date.parse(first)) / 864e5 + 1);
	const prevFirst = addDays(first, -1).slice(0, 8) + '01';
	const n = (Date.parse(first) - Date.parse(prevFirst)) / 864e5;
	return Array.from({ length: n }, (_, i) => addDays(prevFirst, i));
}

/** alle Tage von bis (einschließlich, Schlüssel YYYY-MM-DD) */
export function rangeDays(from: string, to: string) {
	const out: string[] = [];
	for (let d = from; d <= to && out.length < 1000; d = addDays(d, 1)) out.push(d);
	return out;
}

/** Summe je Feld über die Tage; Tank: {u, a}, Batterie: {cin, cout, ain, aout, pv} und kleinster Ladestand */
export function sumTank(u: Usage, k: string, keys: string[]) {
	let used = 0, added = 0, n = 0;
	for (const d of keys) {
		const x = u.days[d]?.t?.[k];
		if (u.days[d]) n++;
		if (x) (used += x.u), (added += x.a);
	}
	return { used, added, n };
}
/** name = weitere Batterie (z. B. Motor, Tageswerte unter bx), sonst Hauptbatterie */
export function sumBat(u: Usage, keys: string[], name?: string) {
	const s = { cin: 0, cout: 0, ain: 0, aout: 0, pv: 0, smin: null as number | null, n: 0 };
	for (const d of keys) {
		const b = name ? u.days[d]?.bx?.[name] : u.days[d]?.b;
		if (!b) continue;
		s.n++;
		s.cin += b.cin, s.cout += b.cout, s.ain += b.ain, s.aout += b.aout, s.pv += b.pv ?? 0;
		if (b.smin != null) s.smin = s.smin == null ? b.smin : Math.min(s.smin, b.smin);
	}
	return s;
}

/** Solarertrag (kWh), Spitzenleistung (W) und Ertrag je MPPT über die Tage */
export function sumSolar(u: Usage, keys: string[]) {
	const r = { kwh: 0, peak: 0, n: 0, m: {} as Record<string, number> };
	for (const d of keys) {
		const x = u.days[d]?.s;
		if (!x) continue;
		r.n++;
		r.kwh += x.y;
		r.peak = Math.max(r.peak, x.peak);
		for (const [k, v] of Object.entries(x.m ?? {})) r.m[k] = (r.m[k] ?? 0) + v;
	}
	return r;
}
