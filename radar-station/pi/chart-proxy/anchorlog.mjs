// Ankerplatz-Logbuch: jeder Ankeralarm (Node-RED/Supabase) wird ein Besuch eines eigenen Ankerplatzes (my-anchorages.json).
// Boote, die ≥ 6 h in der Nähe vor Anker liegen (AIS, Node-RED-Ziele), kommen auf die Bootsliste des Besuchs.
// Liegt ein Boot aus einem früheren Besuch ≥ 1 h in der Nähe, entsteht ein Treffen (met) → Meldung in der App.
// Freunde (profiles[mmsi].fav) melden sich, sobald sie nach ≥ 6 h Abwesenheit wieder im AIS-Bereich auftauchen (notices).
// Datei anchorlog.json: { visits: Visit[], cand: { mmsi: {…} }, profiles: { mmsi: { fav, note, contact, link } }, seen: { mmsi: t }, notices: Notice[] }

export const SAME_PLACE_M = 500; // Anker so nah an einem eigenen Platz → derselbe Platz
export const NEAR_M = 1000; // „in der Nähe“ (Bootsliste, Wiedersehen)
export const STAY_MS = 6 * 3600e3; // so lange vor Anker → Bootsliste
export const MEET_MS = 3600e3; // so lange in der Nähe → Wiedersehens-Meldung
export const GONE_MS = 30 * 60e3; // so lange ohne Meldung in der Nähe → weg (Zähler beginnt neu)
export const FRIEND_GAP_MS = 6 * 3600e3; // Freund so lange nicht im AIS → beim Wiederauftauchen melden

export function distM(a, b) {
	const R = 6371000, r = Math.PI / 180;
	const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
	return 2 * R * Math.asin(Math.sqrt(h));
}

const fresh = () => ({ visits: [], cand: {}, profiles: {}, seen: {}, notices: [] });

// Ortsname aus der Karte (OSM name = lokaler Name): Bucht ≤ 3 km, sonst Strand/Kap ≤ 1.5 km, sonst nächster Ort ≤ 10 km
const PLACE_RULES = [
	{ re: /^(bay|cove)$/, max: 3000 },
	{ re: /^(beach|cape|peninsula)$/, max: 1500 },
	{ re: /^(locality|hamlet|village|town|suburb|island|islet|city)$/, max: 10000 }
];
export const placeQuery = (lat, lon) =>
	`[out:json][timeout:25];(nwr(around:10000,${lat},${lon})["natural"~"^(bay|beach|cape|peninsula)$"]["name"];nwr(around:10000,${lat},${lon})["place"~"^(locality|hamlet|village|town|suburb|island|islet|city)$"]["name"];);out center tags;`;
export function pickPlace(elements, pos) {
	const pts = (elements ?? [])
		.map((e) => ({ name: e.tags?.name, kind: e.tags?.natural ?? e.tags?.place ?? '', lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon }))
		.filter((p) => p.name && Number.isFinite(p.lat) && Number.isFinite(p.lon))
		.map((p) => ({ ...p, d: distM(pos, p) }));
	for (const r of PLACE_RULES) {
		const best = pts.filter((p) => r.re.test(p.kind) && p.d <= r.max).sort((a, b) => a.d - b.d)[0];
		if (best) return best.name;
	}
	return null;
}
/** Ortsname per Overpass; null bei Netzfehler oder nichts in der Nähe */
export async function mapName(pos, endpoints, fetchImpl = fetch) {
	for (const url of endpoints) {
		try {
			const r = await fetchImpl(url, { method: 'POST', headers: { 'User-Agent': 'radar-station', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(placeQuery(pos.lat, pos.lon)), signal: AbortSignal.timeout(30e3) });
			if (r.ok) return pickPlace((await r.json()).elements, pos);
		} catch {
			/* nächsten Server versuchen */
		}
	}
	return null;
}
export const AUTO_NAME = /^Anchorage \d{4}-\d{2}-\d{2}$/;

/** nächster OSM-Ankerplatz/Hafen mit Namen (≤ 2 km) als Vorschlag für einen neuen Platz */
export function osmName(items, pos) {
	let best = null, bd = 2000;
	for (const x of items ?? []) {
		if (!x?.name) continue;
		const d = distM(pos, x);
		if (d < bd) (bd = d), (best = x.name);
	}
	return best;
}

/**
 * Ein Takt mit dem aktuellen Node-RED-State (mit AIS-Zielen).
 * Ändert db; liefert einen neu anzulegenden Ankerplatz (oder null) und die neuen Treffen.
 */
export function tick(db, cur, anchs, now) {
	const out = { newAnch: null, met: [], friends: [] };
	const a = cur?.anchor, m = a?.map;
	if (!a || !m) return out; // Node-RED nicht erreichbar: nichts ändern
	db.visits ??= [];
	db.cand ??= {};
	db.profiles ??= {};
	db.seen ??= {};
	db.notices ??= [];
	let open = db.visits.find((v) => v.to == null);
	// quittierte Freund-Meldungen ohne Platz (vor 2026-12-12) dem Ankerplatz zuordnen, an dem sie kamen
	for (const n of db.notices) if (n.acked && n.anch === undefined) ackAnch(db, n, db.visits.find((v) => v.from <= n.t && (v.to ?? Infinity) >= n.t)?.anch ?? '');
	// Freunde im AIS-Bereich (unabhängig vom Anker); vor Anker je Platz und Boot nur bis zur ersten Quittung
	for (const t of cur.ais?.targets ?? []) {
		if (!t?.m || t.stale || !db.profiles[t.m]?.fav) continue;
		const anch = a.act ? open?.anch : undefined;
		if (now - (db.seen[t.m] ?? 0) > FRIEND_GAP_MS && !(anch && db.profiles[t.m].ackAnch?.includes(anch))) {
			const n = { id: `f${now}_${t.m}`, kind: 'friend', m: t.m, nm: t.nm || '', t: now, d: t.d ?? null, ...(anch ? { anch } : {}) };
			db.notices.push(n);
			out.friends.push(n);
		}
		db.seen[t.m] = now;
	}
	if (db.notices.length > 50) db.notices = db.notices.slice(-50);
	if (!a.act) {
		if (open) open.to = now;
		db.cand = {};
		return out;
	}
	if (m.lat == null || m.lon == null) return out;
	const pos = { lat: m.lat, lon: m.lon };
	if (!open) {
		let near = null, best = SAME_PLACE_M;
		for (const x of anchs) {
			const d = distM(pos, x);
			if (d <= best) (best = d), (near = x);
		}
		if (!near) {
			near = { id: String(now), lat: pos.lat, lon: pos.lon, name: `Anchorage ${new Date(now).toISOString().slice(0, 10)}`, note: '', bottom: '', depth: m.dset ?? null, shelter: [], t: now };
			out.newAnch = near;
		}
		open = { id: 'v' + now, anch: near.id, from: now, to: null, lat: pos.lat, lon: pos.lon, rad: a.rad ?? null, depth: m.dset ?? null, boats: [], met: [] };
		db.visits.push(open);
		db.cand = {};
	}
	open.rad = a.rad ?? open.rad;
	// Bedingungen: stärkster Wind (10-min-Maximum), weitester Abstand zum Anker, Anzahl Alarme
	const wk = cur.wind?.max ?? cur.wind?.kn;
	if (Number.isFinite(wk)) open.wmax = Math.max(open.wmax ?? 0, wk);
	if (Number.isFinite(a.dist)) open.dmax = Math.max(open.dmax ?? 0, a.dist);
	if (m.alarming && !open.alarming) open.alarms = (open.alarms ?? 0) + 1;
	open.alarming = !!m.alarming;
	// Boote in der Nähe, die (fast) stillliegen; e/n = Ost/Nord-Abstand in m zum eigenen Boot
	for (const t of cur.ais?.targets ?? []) {
		if (!t?.m || t.stale || !(Number.isFinite(t.e) && Number.isFinite(t.n))) continue;
		if (Math.hypot(t.e, t.n) > NEAR_M || (t.sog ?? 0) >= 1) continue;
		const c = (db.cand[t.m] ??= { first: now });
		Object.assign(c, { last: now, nm: t.nm || c.nm || '', ty: t.ty || c.ty || '', len: t.len ?? c.len ?? null, cs: t.cs && t.cs !== 'DATAHUB' ? t.cs : (c.cs ?? '') });
	}
	for (const [mmsi, c] of Object.entries(db.cand)) {
		if (now - c.last > GONE_MS) {
			delete db.cand[mmsi];
			continue;
		}
		const boat = { m: mmsi, nm: c.nm, ty: c.ty, len: c.len, cs: c.cs, from: c.first, to: c.last };
		if (now - c.first >= STAY_MS) {
			const i = open.boats.findIndex((b) => b.m === mmsi);
			if (i < 0) open.boats.push(boat);
			else open.boats[i] = { ...open.boats[i], ...boat, from: Math.min(open.boats[i].from, c.first), note: open.boats[i].note };
		}
		// Wiedersehen je Ankerplatz und Boot nur bis zur ersten Quittung (nicht bei jedem neuen Besuch)
		if (now - c.first >= MEET_MS && !open.met.some((x) => x.m === mmsi) && !db.visits.some((v) => v.anch === open.anch && v.met?.some((x) => x.m === mmsi && x.acked))) {
			const prev = db.visits.filter((v) => v !== open && v.boats.some((b) => b.m === mmsi)).map((v) => ({ visit: v.id, anch: v.anch, name: anchs.find((x) => x.id === v.anch)?.name ?? '', from: v.from, to: v.to }));
			if (prev.length) {
				const meet = { m: mmsi, nm: c.nm, t: now, prev };
				open.met.push(meet);
				out.met.push(meet);
			}
		}
	}
	return out;
}

/** Eingabe aus der App: nur Notiz eines Besuchs bzw. eines Bootes änderbar */
export function editVisit(db, id, patch) {
	const v = (db.visits ?? []).find((x) => x.id === id);
	if (!v) return null;
	if (typeof patch?.note === 'string') v.note = patch.note.slice(0, 2000);
	if (typeof patch?.ackMet === 'string') for (const x of v.met ?? []) if (x.m === patch.ackMet) x.acked = true;
	if (patch?.boat && typeof patch.boat.m === 'string') {
		const b = v.boats.find((x) => x.m === patch.boat.m);
		if (b && typeof patch.boat.note === 'string') b.note = patch.boat.note.slice(0, 500);
		if (b && patch.boat.remove === true) v.boats = v.boats.filter((x) => x !== b);
	}
	return v;
}

/** Bootsprofil (Freund-Stern, Notiz, Kontakt) – gilt über alle Besuche */
export function editProfile(db, mmsi, patch) {
	if (!/^\d{9}$/.test(mmsi)) return null;
	const link = typeof patch?.link === 'string' ? patch.link.trim().slice(0, 300) : null;
	if (link && !/^https?:\/\/\S+$/i.test(link)) return null; // landet als href in der App
	db.profiles ??= {};
	const p = (db.profiles[mmsi] ??= { fav: false, note: '', contact: '' });
	if (typeof patch?.fav === 'boolean') p.fav = patch.fav;
	if (typeof patch?.note === 'string') p.note = patch.note.slice(0, 2000);
	if (typeof patch?.contact === 'string') p.contact = patch.contact.slice(0, 300);
	if (link != null) p.link = link;
	// beim Markieren als Freund: jetzt gesehen, damit nicht sofort gemeldet wird
	if (patch?.fav === true) (db.seen ??= {})[mmsi] ??= Date.now();
	return p;
}

export function ackNotice(db, id) {
	const n = (db.notices ?? []).find((x) => x.id === id);
	if (n) (n.acked = true), ackAnch(db, n, n.anch ?? '');
	return n ?? null;
}
/** Quittung merken: am Platz anch meldet sich dieser Freund nicht mehr */
function ackAnch(db, n, anch) {
	n.anch = anch;
	const p = db.profiles?.[n.m];
	if (anch && p && !(p.ackAnch ??= []).includes(anch)) p.ackAnch.push(anch);
}

export const emptyLog = fresh;
