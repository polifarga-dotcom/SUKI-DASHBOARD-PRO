// Lagerhaltung (inventory.json): Vorräte und Ersatzteile an Bord. Die Radar-App legt Artikel einzeln an (PUT) und löscht sie (DELETE).
export const CATS = ['food', 'drinks', 'spares', 'medical', 'household', 'other'];
export const MAX_ITEMS = 2000;

const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const num = (v) => {
	const x = Number(v);
	return v !== '' && v != null && Number.isFinite(x) && x >= 0 ? Math.round(x * 1000) / 1000 : null;
};

/** Eingabe prüfen: null = unbrauchbar. min und exp (JJJJ-MM-TT) sind optional. */
export function cleanItem(a) {
	const id = str(a?.id, 40), name = str(a?.name, 80);
	if (!/^[\w-]{4,40}$/.test(id) || !name) return null;
	const exp = str(a?.exp, 10);
	return {
		id,
		name,
		cat: CATS.includes(a?.cat) ? a.cat : 'other',
		qty: num(a?.qty) ?? 0,
		unit: str(a?.unit, 12),
		loc: str(a?.loc, 60),
		min: num(a?.min),
		exp: /^\d{4}-\d{2}-\d{2}$/.test(exp) ? exp : null
	};
}
