// Lagerhaltung: Vorräte und Ersatzteile an Bord, gespeichert auf dem Pi (/tiles/api/inventory → inventory.json)
export const CATS = ['food', 'drinks', 'spares', 'medical', 'household', 'other'] as const;
export type Cat = (typeof CATS)[number];
export interface Item {
	id: string;
	name: string;
	cat: Cat;
	qty: number;
	unit: string;
	loc: string;
	min: number | null;
	/** Ablaufdatum JJJJ-MM-TT */
	exp: string | null;
}
export const inv = $state({ items: [] as Item[], loaded: false, err: '' });

const API = '/tiles/api/inventory';
export const SOON_DAYS = 30;
export const newItemId = () => Math.random().toString(36).slice(2, 10);

/** Markierung: abgelaufen/leer (rot), läuft bald ab/unter Mindestbestand (gelb) */
export function itemState(a: Item, now = new Date()) {
	const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
	const soon = new Date(now.getTime() + SOON_DAYS * 864e5);
	const expired = !!a.exp && a.exp < today;
	const expSoon = !!a.exp && !expired && new Date(a.exp + 'T00:00') <= soon;
	const low = a.min != null && a.qty < a.min;
	return { expired, expSoon, low, out: a.qty <= 0 && a.min != null, flag: expired || expSoon || low };
}

export async function loadInventory() {
	const j = await fetch(API, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	if (j) inv.items = j;
	inv.err = j ? '' : 'Pi not reachable';
	inv.loaded = true;
}

export async function saveItem(a: Item) {
	const i = inv.items.findIndex((x) => x.id === a.id);
	inv.items = i < 0 ? [...inv.items, a] : inv.items.map((x) => (x.id === a.id ? a : x));
	const r = await fetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a) }).catch(() => null);
	inv.err = r?.ok ? '' : 'Saving failed';
	if (!r?.ok) await loadInventory();
}

export async function deleteItem(id: string) {
	inv.items = inv.items.filter((x) => x.id !== id);
	const r = await fetch(`${API}/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
	if (!r?.ok) await loadInventory();
}
