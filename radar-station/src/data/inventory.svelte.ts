// Lagerhaltung: Räume, Behälter, Einheiten, Kategorien und Artikel, gespeichert auf dem Pi (/tiles/api/inventory → inventory.json)
export interface Named { id: string; name: string }
export interface Box extends Named { room: string }
export interface Cat extends Named { parent: string | null }
export interface Item extends Named {
	cat: string | null;
	unit: string | null;
	/** Raum- oder Behälter-ID */
	at: string | null;
	qty: number;
	min: number | null;
	/** Ablaufdatum JJJJ-MM-TT */
	exp: string | null;
	note: string;
}
export interface InvDoc { rooms: Named[]; boxes: Box[]; units: Named[]; cats: Cat[]; items: Item[] }
export type Kind = keyof InvDoc;

export const inv = $state({ rooms: [] as Named[], boxes: [] as Box[], units: [] as Named[], cats: [] as Cat[], items: [] as Item[], loaded: false, err: '' });

const API = '/tiles/api/inventory';
export const SOON_DAYS = 30;
export const newId = () => Math.random().toString(36).slice(2, 10);

/** Markierung: abgelaufen/leer (rot), läuft bald ab/unter Mindestbestand (gelb) */
export function itemState(a: Pick<Item, 'qty' | 'min' | 'exp'>, now = new Date()) {
	const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
	const soon = new Date(now.getTime() + SOON_DAYS * 864e5);
	const expired = !!a.exp && a.exp < today;
	const expSoon = !!a.exp && !expired && new Date(a.exp + 'T00:00') <= soon;
	const low = a.min != null && a.qty < a.min;
	return { expired, expSoon, low, out: a.qty <= 0 && a.min != null, flag: expired || expSoon || low };
}

const byId = <T extends Named>(list: T[], id: string | null) => (id ? list.find((x) => x.id === id) : undefined);
/** Lagerort eines Artikels: Raum und ggf. Behälter (Behälter bringt seinen Raum mit, auch nach dem Umziehen) */
export function placeOf(d: InvDoc, at: string | null) {
	const box = byId(d.boxes, at);
	return { room: byId(d.rooms, box ? box.room : at), box };
}
export const placeText = (d: InvDoc, at: string | null) => {
	const p = placeOf(d, at);
	return [p.room?.name, p.box?.name].filter(Boolean).join(' › ');
};
export const catText = (d: InvDoc, id: string | null) => {
	const c = byId(d.cats, id);
	return c ? [byId(d.cats, c.parent)?.name, c.name].filter(Boolean).join(' › ') : '';
};

export interface Filter { q: string; room: string; box: string; cat: string; status: '' | 'shop' | 'exp' }
/** Volltextsuche (alle Wörter müssen vorkommen, in Name, Notiz, Kategorie, Raum, Behälter) plus Filter */
export function search(d: InvDoc, f: Filter, now = new Date()) {
	const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
	return d.items
		.filter((a) => {
			const p = placeOf(d, a.at);
			if (f.room && p.room?.id !== f.room) return false;
			if (f.box && p.box?.id !== f.box) return false;
			if (f.cat && a.cat !== f.cat && byId(d.cats, a.cat)?.parent !== f.cat) return false;
			if (f.status) {
				const s = itemState(a, now);
				if (f.status === 'shop' ? !s.low : !(s.expired || s.expSoon)) return false;
			}
			const hay = `${a.name} ${a.note} ${catText(d, a.cat)} ${p.room?.name ?? ''} ${p.box?.name ?? ''}`.toLowerCase();
			return words.every((w) => hay.includes(w));
		})
		.sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadInventory() {
	const j = await fetch(API, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	if (j) Object.assign(inv, j);
	inv.err = j ? '' : 'Pi not reachable';
	inv.loaded = true;
}

/** anlegen/ändern; sofort lokal, bei Fehler neu laden; gibt den Fehlertext des Pi zurück */
export async function saveEntry<K extends Kind>(kind: K, e: InvDoc[K][number]) {
	const list = inv[kind] as Named[];
	inv[kind] = (list.some((x) => x.id === e.id) ? list.map((x) => (x.id === e.id ? e : x)) : [...list, e]) as never;
	const r = await fetch(`${API}/${kind}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(e) }).catch(() => null);
	return finish(r);
}

export async function deleteEntry(kind: Kind, id: string) {
	const r = await fetch(`${API}/${kind}/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
	if (r?.ok) inv[kind] = (inv[kind] as Named[]).filter((x) => x.id !== id) as never;
	return finish(r);
}

/** Eintrag um eine Stelle verschieben (dir -1/+1), nur unter Geschwistern (z. B. Behälter im selben Raum); sofort lokal */
export async function moveEntry(kind: Kind, id: string, dir: -1 | 1, same: (x: Named) => boolean = () => true) {
	const list = [...(inv[kind] as Named[])];
	const i = list.findIndex((x) => x.id === id);
	const sib = list.map((x, j) => j).filter((j) => same(list[j]));
	const j = sib[sib.indexOf(i) + dir];
	if (i < 0 || j == null) return '';
	[list[i], list[j]] = [list[j], list[i]];
	inv[kind] = list as never;
	const r = await fetch(`${API}/${kind}/order`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(list.map((x) => x.id)) }).catch(() => null);
	return finish(r);
}

async function finish(r: Response | null) {
	if (r?.ok) return (inv.err = '');
	const msg = r ? ((await r.json().catch(() => ({}))).error ?? 'Saving failed') : 'Pi not reachable';
	await loadInventory();
	return (inv.err = msg === 'in use' ? 'Still in use – move or delete its contents first.' : msg);
}

/** NFC-Tag: Link öffnet die App direkt mit diesem Raum/Behälter (#inv=<id>) */
export const nfcLink = (id: string) => `${location.origin}${location.pathname}#inv=${id}`;
