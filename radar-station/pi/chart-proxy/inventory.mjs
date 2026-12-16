// Lagerhaltung (inventory.json): Räume, Behälter (Kiste/Schrank/Regal) in Räumen, Einheiten, Kategorien mit Unterkategorien, Artikel.
// Ein Dokument { rooms, boxes, units, cats, items }; die Radar-App ändert je Eintrag (PUT /<kind>, DELETE /<kind>/<id>).
export const KINDS = ['rooms', 'boxes', 'units', 'cats', 'items'];
const MAX = { rooms: 200, boxes: 1000, units: 100, cats: 500, items: 5000 };
const ID = /^[\w-]{4,40}$/;

const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const num = (v) => {
	const x = Number(v);
	return v !== '' && v != null && Number.isFinite(x) && x >= 0 ? Math.round(x * 1000) / 1000 : null;
};
const has = (list, id) => list.some((x) => x.id === id);

/** neues Dokument mit Grund-Einheiten und -Kategorien (danach frei änderbar) */
export function emptyInv() {
	const u = (id, name) => ({ id: `u-${id}`, name });
	const c = (id, name) => ({ id: `c-${id}`, name, parent: null });
	return {
		rooms: [],
		boxes: [],
		units: [u('stk', 'Stk'), u('kg', 'kg'), u('gr', 'g'), u('lt', 'l'), u('ml', 'ml'), u('pkg', 'Pkg')],
		cats: [c('food', 'Lebensmittel'), c('drinks', 'Getränke'), c('spares', 'Ersatzteile'), c('medical', 'Medizin'), c('household', 'Haushalt'), c('other', 'Sonstiges')],
		items: []
	};
}

/** gespeicherten Stand lesen; alte Fassung (reine Artikelliste mit Text-Einheit und -Lagerort) wird übernommen */
export function loadInv(d) {
	if (d && !Array.isArray(d) && typeof d === 'object') return { ...emptyInv(), ...d };
	const doc = emptyInv();
	for (const a of Array.isArray(d) ? d : []) {
		let unit = null;
		const un = str(a?.unit, 12);
		if (un) {
			unit = doc.units.find((x) => x.name === un)?.id ?? `u-${a.id}`;
			if (!has(doc.units, unit)) doc.units.push({ id: unit, name: un });
		}
		const it = cleanItem({ ...a, cat: `c-${a?.cat}`, unit, at: null, note: str(a?.loc, 60) }, doc);
		if (typeof it !== 'string') doc.items.push(it);
	}
	return doc;
}

function cleanItem(a, doc) {
	const exp = str(a?.exp, 10);
	const it = {
		id: str(a?.id, 40),
		name: str(a?.name, 80),
		cat: has(doc.cats, a?.cat) ? a.cat : null,
		unit: has(doc.units, a?.unit) ? a.unit : null,
		at: has(doc.rooms, a?.at) || has(doc.boxes, a?.at) ? a.at : null, // Raum oder Behälter
		qty: num(a?.qty) ?? 0,
		min: num(a?.min),
		exp: /^\d{4}-\d{2}-\d{2}$/.test(exp) ? exp : null,
		note: str(a?.note, 200)
	};
	return it.name ? it : 'name missing';
}

/** Eingabe prüfen: Eintrag oder Fehlertext */
export function cleanEntry(kind, a, doc) {
	if (!KINDS.includes(kind)) return 'unknown kind';
	if (!ID.test(a?.id ?? '')) return 'bad id';
	const id = a.id, name = str(a?.name, 80);
	if (kind === 'items') return cleanItem(a, doc);
	if (!name) return 'name missing';
	if (kind === 'rooms' || kind === 'units') return { id, name };
	if (kind === 'boxes') return has(doc.rooms, a.room) ? { id, name, room: a.room } : 'unknown room';
	// Kategorien: zwei Ebenen; Unterkategorie nur unter einer Hauptkategorie, Hauptkategorie mit Unterkategorien bleibt oben
	const parent = a.parent ?? null;
	if (parent != null) {
		const p = doc.cats.find((x) => x.id === parent);
		if (!p || p.parent != null || parent === id) return 'bad parent';
		if (doc.cats.some((x) => x.parent === id)) return 'category has subcategories';
	}
	return { id, name, parent };
}

/** anlegen oder ändern (Reihenfolge bleibt); Fehlertext oder null */
export function upsert(doc, kind, e) {
	const list = doc[kind];
	const i = list.findIndex((x) => x.id === e.id);
	if (i >= 0) list[i] = e;
	else if (list.length >= MAX[kind]) return 'too many entries';
	else list.push(e);
	return null;
}

/** Reihenfolge setzen (Räume, Behälter …): ids zuerst in dieser Folge, nicht genannte bleiben dahinter */
export function reorder(doc, kind, ids) {
	if (!KINDS.includes(kind) || !Array.isArray(ids)) return 'bad order';
	const pos = new Map(ids.map((id, i) => [id, i]));
	doc[kind] = doc[kind].map((x, i) => [pos.get(x.id) ?? ids.length + i, x]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
	return null;
}

/** löschen; nicht, solange noch etwas darauf verweist (keine verwaisten Artikel) */
export function remove(doc, kind, id) {
	const used =
		kind === 'rooms' ? doc.boxes.some((b) => b.room === id) || doc.items.some((x) => x.at === id)
		: kind === 'boxes' ? doc.items.some((x) => x.at === id)
		: kind === 'units' ? doc.items.some((x) => x.unit === id)
		: kind === 'cats' ? doc.cats.some((c) => c.parent === id) || doc.items.some((x) => x.cat === id)
		: false;
	if (used) return 'in use';
	doc[kind] = doc[kind].filter((x) => x.id !== id);
	return null;
}
