// Offizielle Seewetter-Warnungen (GMDSS/WWMIWS der WMO): Bulletins je METAREA als JSON.
// Warnungen nennen nur Seegebiete → grobe Rechtecke je Gebiet, um „in der Nähe des Bootes“ zu bestimmen.
export const wwmiwsUrl = (area) => `https://wwmiws.wmo.int/index.php/metareas/bulletinset_download/${area}/json`;

// shortcut: grobe Rechtecke (lat0, lat1, lon0, lon1) nur für METAREA 3 (Mittelmeer + Schwarzes Meer); andere METAREAs zeigen die Warnungen ohne Positionsbezug
export const AREAS = {
	// Météo-France (westliches Mittelmeer)
	ALBORAN: [35, 37, -5.6, -1.5], PALOS: [35.8, 38.6, -2, 1], ALGER: [36, 38, 1, 5], 'WEST OF CABRERA': [37, 39.5, 0.5, 2.8], 'EAST OF CABRERA': [37.5, 39.5, 2.8, 5],
	BALEARES: [38.5, 40.6, 1, 4.5], MINORQUE: [39.5, 41.5, 3.5, 6], LION: [41.5, 43.6, 3, 6], PROVENCE: [41.5, 43.4, 6, 8], LIGURE: [42.8, 44.5, 7.5, 10],
	CORSE: [41.2, 43.1, 7.5, 9.6], SARDAIGNE: [38.8, 41.3, 6, 8.4], MADDALENA: [40.5, 41.8, 8.8, 10.5], ELBE: [41.8, 43.6, 9.5, 11.5], ANNABA: [37, 38.5, 5, 8.5],
	TUNISIE: [37, 38.3, 8.5, 11.2], CARBONARA: [38, 39.8, 8.4, 11], LIPARI: [38, 40, 12, 15.8], CIRCEO: [40, 41.6, 11.5, 15],
	// Hellenic National Met. Service (zentrales/östliches Mittelmeer)
	'NORTH ADRIATIC': [43.5, 45.8, 12, 15.5], 'CENTRAL ADRIATIC': [41.8, 44, 13, 17], 'SOUTH ADRIATIC': [39.8, 42.2, 15.5, 20],
	BOOT: [36.5, 39.5, 15.3, 18], MELITA: [34, 37.5, 11, 15.3], GABES: [32.5, 35.5, 10, 14], SIDRA: [30, 34, 14, 22],
	'NORTH IONIO': [37.5, 40.5, 18, 21.5], 'SOUTH IONIO': [34, 37.5, 15.3, 21.5], PATRAIKOS: [38, 38.5, 21, 22], KORINTHIAKOS: [37.8, 38.4, 22, 23.2],
	'KITHIRA SEA': [35.8, 37, 21.5, 23.5], 'SOUTHWEST KRITIKO': [33.5, 35.8, 21.5, 24], 'SOUTHEAST KRITIKO IERAPETRA': [33.5, 35, 24, 27],
	'WEST KRITIKO': [35.3, 36.5, 22.8, 24.8], 'EAST KRITIKO': [35.3, 36.3, 24.8, 26.5], KARPATHIO: [35, 36.3, 26.5, 28.2], 'RODOS SEA': [35.5, 37, 27.5, 29.5],
	'KASTELLORIZO SEA': [35, 36.6, 28.5, 31], TAURUS: [35.5, 37, 31, 36.5], CRUSADE: [32, 35.5, 32, 36], DELTA: [31, 34, 26, 32],
	'SOUTHWEST AEGEAN': [36.3, 38, 22.8, 24.5], 'SOUTHEAST AEGEAN IKARIO': [36.3, 37.8, 24.5, 27.5], 'SAMOS SEA': [37, 38.5, 26, 27.5],
	SARONIKOS: [37.3, 38, 23, 23.8], 'SOUTH EVVOIKOS': [37.9, 38.6, 23.5, 24.6], 'KAFIREAS STRAIT': [37.6, 38.3, 24.2, 24.9], 'CENTRAL AEGEAN': [37.5, 39.2, 24.5, 26.5],
	'NORTHWEST AEGEAN': [38.8, 40.3, 22.8, 24.8], 'NORTHEAST AEGEAN': [38.5, 40.5, 24.8, 26.8], THRAKIKO: [40, 41, 24, 26.5], THERMAIKOS: [39.8, 40.7, 22.5, 23.5],
	MARMARA: [40.3, 41.2, 26.6, 30], 'WEST BLACK SEA': [41, 46.5, 27.5, 34], 'EAST BLACK SEA': [40.8, 46, 34, 42]
};
// längere Namen zuerst („SOUTHEAST AEGEAN IKARIO“ vor einem kürzeren Teilnamen)
const NAMES = Object.keys(AREAS).sort((a, b) => b.length - a.length);
const RE = new RegExp(`(?<![A-Z])(${NAMES.map((n) => n.replace(/ /g, '\\s+')).join('|')})(?![A-Z])`, 'g');

/** METAREA für eine Position (grob; null = nicht abgedeckt) */
export function metareaFor(lat, lon) {
	if (lat > 29 && lat < 47.5 && lon > -6 && lon < 42) return 3; // Mittelmeer + Schwarzes Meer
	if (lat > 48 && lat < 72 && lon > -35 && lon < 30) return 1; // Nordost-Atlantik, Nordsee
	if (lat > 7 && lat < 48.5 && lon > -35 && lon <= -6) return 2; // Ost-Atlantik
	if (lat > 7 && lat < 67 && lon > -100 && lon <= -35) return 4; // West-Atlantik, Karibik
	return null;
}

/** kürzester Abstand Punkt → Rechteck in sm (0 = innen) */
export function distNm(lat, lon, [la0, la1, lo0, lo1]) {
	const dLat = lat < la0 ? la0 - lat : lat > la1 ? lat - la1 : 0;
	const dLon = lon < lo0 ? lo0 - lon : lon > lo1 ? lon - lo1 : 0;
	return Math.hypot(dLat, dLon * Math.cos((lat * Math.PI) / 180)) * 60;
}

/** Beaufort aus einem Textstück: Zahl nach Windrichtung/„OR“/„TO“/„FORCE“ (nicht Uhrzeiten „until 05 at 12 UTC“), ohne Koordinaten und Zeiten (23.20, 04/04) */
const bft = (s) => Math.max(0, ...[...s.replace(/\d+[./-]\d+([./-]\d+)?/g, ' ').matchAll(/\b(?:[NSEW][A-Za-z]*|VARIABLE|OR|TO|FORCE|CYCLONIC)\s+(\d{1,2})\b/gi)].map((m) => +m[1]).filter((n) => n >= 1 && n <= 12));

/** Text eines Warnteils → [{area, text, bft}] (Gebiete ohne eigenen Text übernehmen den des folgenden: „LION, PROVENCE: …“) */
export function splitAreas(text) {
	const hits = [...text.matchAll(RE)];
	const out = hits.map((m, i) => ({ area: m[1].replace(/\s+/g, ' '), raw: text.slice(m.index + m[0].length, hits[i + 1]?.index ?? text.length) }));
	out.forEach((x) => (x.text = x.raw.trim()));
	// nur in derselben Zeile („LION, PROVENCE.“), nicht über Zeilen hinweg (Gebietsname am Ende der Wetterlage)
	for (let i = out.length - 2; i >= 0; i--) if (!out[i].raw.includes('\n') && !/[A-Za-z0-9]{3}/.test(out[i].raw.replace(/\bAND\b/gi, ''))) out[i].text = out[i + 1].text;
	// ohne Windstärke (z. B. Gebietsname in der Wetterlage: „TIEF ÜBER TAURUS“) ist es keine Gebietswarnung
	return out.map((x) => ({ area: x.area, text: x.text.slice(0, 300), bft: bft(x.text) })).filter((x) => x.bft >= 6);
}

/** WWMIWS-JSON → Warnteile [{src, head, text, areas}] (Vorhersage-Teile ohne Warnung fallen weg) */
export function parseBulletins(j) {
	const out = [];
	for (const b of j?.bulletin ?? []) {
		const lines = Object.values(b.content ?? {}).map(String);
		const all = lines.join('\n');
		let text = null;
		if (/WARNING/i.test(b.label ?? '')) text = lines.slice(lines.findIndex((l) => /^WARNING NR|^GALE WARNING/i.test(l)) + 1).join('\n');
		else {
			// Météo-France: „Part 1 : …“ bis „Part 2“; NOAA: Zeilen mit „WARNING“
			const m = all.match(/Part 1\s*:([\s\S]*?)Part 2/i);
			if (m) text = /^\s*NO WARNING/i.test(m[1]) ? null : m[1].trim();
			else if (!/Part 1/i.test(all)) {
				const w = lines.filter((l) => /\b(GALE|STORM|HURRICANE|TROPICAL STORM)\s+WARNING\b/i.test(l));
				text = w.length ? w.join('\n') : null;
			}
		}
		if (!text || !text.trim()) continue;
		out.push({ src: b.label ?? '', head: lines.slice(1, 4).join(' · ').slice(0, 200), text: text.slice(0, 4000), areas: splitAreas(text) });
	}
	return out;
}

/** Warnungen mit Abstand zum Boot (sm) je Gebiet; near = innerhalb nearNm */
export function forPosition(parts, lat, lon, nearNm = 100) {
	return parts.map((p) => ({
		...p,
		areas: p.areas.map((a) => {
			const d = Number.isFinite(lat) && AREAS[a.area] ? Math.round(distNm(lat, lon, AREAS[a.area])) : null;
			return { ...a, nm: d, near: d != null && d <= nearNm };
		})
	}));
}
