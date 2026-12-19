// Bootsprofil (boat.json auf dem Pi): alles, was ein bestimmtes Boot ausmacht – Name, Kennungen, Maße, Rumpfform,
// Geräte-Adressen im Bordnetz. App und chart-proxy lesen es, damit dieselbe Software auf jedem Boot läuft.
export const HULLS = ['mono', 'cat', 'tri'];
export const BOAT_DEF = {
	name: '',
	mmsi: '',
	callsign: '',
	loa: 12, // m
	beam: 4, // m
	/** Durchfahrtshöhe: Mastspitze inkl. Antennen über Wasser (m), 0 = nicht angegeben (Brücken/Freileitungen bei „Route hierhin“) */
	airDraft: 0,
	hull: 'mono',
	/** cortex: Vesper Cortex (AIS, NMEA 0183 Port 39150) – SignalK-Plugin suki-ais-own und cortex-bridge lesen ihn hier; leer = kein Cortex */
	hosts: { starlink: '192.168.100.1:9201', cortex: '' },
	/** weitere Rechner im Bordnetz, die Setup → System herunterfahren kann (SSH-Schlüssel nur für poweroff) */
	pis: []
};
export const MAX_PIS = 6;

const str = (v, re, max, d) => (typeof v === 'string' && v.trim().length <= max && re.test(v.trim()) ? v.trim() : d);
const numIn = (v, lo, hi, d) => (Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Math.round(Number(v) * 100) / 100 : d);
const HOST = /^$|^[a-z0-9][a-z0-9.-]*(:\d{1,5})?$/i;

/** ungültige Felder fallen auf den bisherigen Wert bzw. den Standard zurück */
export function cleanBoat(p, prev = BOAT_DEF) {
	const h = p?.hosts ?? {}, ph = prev.hosts ?? BOAT_DEF.hosts;
	return {
		name: str(p?.name, /^[^<>]*$/, 40, prev.name),
		mmsi: str(p?.mmsi, /^(\d{9})?$/, 9, prev.mmsi),
		callsign: str(p?.callsign, /^[a-z0-9]*$/i, 10, prev.callsign).toUpperCase(),
		loa: numIn(p?.loa, 2, 100, prev.loa),
		beam: numIn(p?.beam, 0.5, 40, prev.beam),
		airDraft: numIn(p?.airDraft, 0, 80, prev.airDraft ?? 0),
		hull: HULLS.includes(p?.hull) ? p.hull : prev.hull,
		hosts: { starlink: str(h.starlink, HOST, 80, ph.starlink), cortex: str(h.cortex, HOST, 80, ph.cortex ?? '') },
		pis: cleanPis(p?.pis ?? (h.opencpn ? [{ name: 'OpenCPN Pi', host: h.opencpn, user: h.opencpnUser || 'admin' }] : null), prev.pis ?? [])
	};
}

function cleanPis(list, prev) {
	if (!Array.isArray(list)) return prev;
	const out = list
		.slice(0, MAX_PIS)
		.map((x) => ({ name: str(x?.name, /^[^<>]*$/, 30, '').trim(), host: str(x?.host, HOST, 80, ''), user: str(x?.user, /^[a-z_][a-z0-9_-]*$/i, 32, 'pi') }))
		.filter((x) => x.host);
	return out.map((x, i) => ({ ...x, name: x.name || `Pi ${i + 1}` }));
}

/** Polare im PredictWind-/Tabellenformat: mindestens eine Zeile „TWS TWA BSP …“ mit Zahlen */
export function validPolar(txt) {
	if (typeof txt !== 'string' || txt.length > 200e3) return false;
	return txt.split(/\r?\n/).some((l) => {
		const n = l.trim().split(/[\t;, ]+/).map(Number);
		return n.length >= 5 && n.every(Number.isFinite);
	});
}
