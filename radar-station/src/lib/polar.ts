// Polare (PredictWind-Export: je Zeile "TWS  TWA BSP  TWA BSP …", Tab-getrennt, Knoten/Grad)
// → Fahrt für TWA/TWS (linear interpoliert) und bester Kreuz-/Vorwindwinkel (max. VMG) je Windstärke.
export interface Polar {
	rows: { tws: number; twa: number[]; bsp: number[] }[];
}

/** Polare lesen: PredictWind („TWS TWA BSP TWA BSP …“ je Zeile) oder Tabelle mit Kopfzeile „TWA/TWS 6 8 10 …“
 * und je Zeile TWA + Fahrt je Windstärke (OpenCPN/qtVlm/Expedition). Tab, Semikolon, Komma oder Leerzeichen. */
export function parsePolar(txt: string): Polar | null {
	const lines = txt
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter(Boolean)
		// Tab/Semikolon getrennt: Komma ist Dezimalzeichen (Excel deutsch); sonst trennen Komma/Leerzeichen
		.map((l) => (/[\t;]/.test(l) ? l.split(/\s*[\t;]\s*/).map((x) => x.replace(',', '.')) : l.split(/[, ]+/)));
	const h = lines[0];
	if (h && h.length >= 2 && !Number.isFinite(Number(h[0])) && h.slice(1).every((x) => Number.isFinite(Number(x)))) {
		const tws = h.slice(1).map(Number);
		const rows = lines.slice(1).map((l) => l.map(Number)).filter((n) => n.length === tws.length + 1 && n.every(Number.isFinite));
		return rows.length ? fromGrid({ tws, twa: rows.map((r) => r[0]), v: rows.map((r) => r.slice(1)) }) : null;
	}
	const rows = lines
		.map((l) => l.map(Number))
		.filter((n) => n.length >= 5 && n.every(Number.isFinite))
		.map(([tws, ...p]) => ({ tws, twa: p.filter((_, i) => i % 2 === 0), bsp: p.filter((_, i) => i % 2 === 1) }))
		.sort((a, b) => a.tws - b.tws);
	return rows.length ? { rows } : null;
}

/** Tabellenform zum Anzeigen/Bearbeiten: v[TWA-Index][TWS-Index] in kn */
export interface Grid {
	tws: number[];
	twa: number[];
	v: number[][];
}
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Tabelle → Polare (nach TWA und TWS sortiert) */
export function fromGrid(g: Grid): Polar {
	const ai = g.twa.map((_, i) => i).sort((a, b) => g.twa[a] - g.twa[b]);
	const wi = g.tws.map((_, j) => j).sort((a, b) => g.tws[a] - g.tws[b]);
	return { rows: wi.map((j) => ({ tws: g.tws[j], twa: ai.map((i) => g.twa[i]), bsp: ai.map((i) => g.v[i][j]) })) };
}
/** Polare → Tabelle; Winkel aller Windstärken vereint, fehlende Werte interpoliert */
export function toGrid(p: Polar): Grid {
	const twa = [...new Set(p.rows.flatMap((r) => r.twa))].sort((a, b) => a - b);
	return { tws: p.rows.map((r) => r.tws), twa, v: twa.map((a) => p.rows.map((r) => r2(lerp(r.twa, r.bsp, a)))) };
}
/** PredictWind-Format (so liegt die Polare auf dem Pi) */
export const toPredictWind = (p: Polar) => p.rows.map((r) => [r.tws, ...r.twa.flatMap((a, i) => [a, r.bsp[i]])].join('\t')).join('\n') + '\n';
/** Tabellenformat mit Kopfzeile (OpenCPN, qtVlm, Expedition) */
export function toTable(p: Polar, sep = '\t') {
	const g = toGrid(p);
	return ['TWA/TWS' + sep + g.tws.join(sep), ...g.twa.map((a, i) => [a, ...g.v[i]].join(sep))].join('\n') + '\n';
}
/** alle Fahrtwerte mit einem Faktor (z. B. 0,9 = beladen auf Langfahrt) */
export const scalePolar = (p: Polar, f: number): Polar => ({ rows: p.rows.map((r) => ({ ...r, bsp: r.bsp.map((b) => r2(b * f)) })) });

const lerp = (xs: number[], ys: number[], x: number) => {
	if (x <= xs[0]) return ys[0];
	for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
	return ys[ys.length - 1];
};

/** Bootsfahrt (kn) bei TWA (Grad, 0–180) und TWS (kn); außerhalb der Tabelle auf den Rand begrenzt */
export function polarSpeed(p: Polar, twa: number, tws: number): number {
	const r = p.rows;
	const at = (i: number) => lerp(r[i].twa, r[i].bsp, Math.abs(twa));
	if (tws <= r[0].tws) return at(0);
	for (let i = 1; i < r.length; i++) if (tws <= r[i].tws) return at(i - 1) + ((at(i) - at(i - 1)) * (tws - r[i - 1].tws)) / (r[i].tws - r[i - 1].tws);
	return at(r.length - 1);
}

/** bester Am-Wind- und Vorwind-Winkel (Grad) für diese Windstärke, mit Sollfahrt (kn) */
export function bestAngles(p: Polar, tws: number) {
	let up = { twa: 45, bsp: 0, vmg: -1 }, down = { twa: 150, bsp: 0, vmg: -1 };
	for (let a = 25; a <= 180; a++) {
		const v = polarSpeed(p, a, tws), c = Math.cos((a * Math.PI) / 180);
		if (v * c > up.vmg) up = { twa: a, bsp: v, vmg: v * c };
		if (-v * c > down.vmg) down = { twa: a, bsp: v, vmg: -v * c };
	}
	return { up, down };
}
