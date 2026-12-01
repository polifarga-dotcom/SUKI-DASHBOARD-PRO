// Polare (PredictWind-Export: je Zeile "TWS  TWA BSP  TWA BSP …", Tab-getrennt, Knoten/Grad)
// → Fahrt für TWA/TWS (linear interpoliert) und bester Kreuz-/Vorwindwinkel (max. VMG) je Windstärke.
export interface Polar {
	rows: { tws: number; twa: number[]; bsp: number[] }[];
}

export function parsePolar(txt: string): Polar | null {
	const rows = txt
		.split(/\r?\n/)
		.map((l) => l.trim().split(/[\t;, ]+/).map(Number))
		.filter((n) => n.length >= 5 && n.every(Number.isFinite))
		.map(([tws, ...p]) => ({ tws, twa: p.filter((_, i) => i % 2 === 0), bsp: p.filter((_, i) => i % 2 === 1) }))
		.sort((a, b) => a.tws - b.tws);
	return rows.length ? { rows } : null;
}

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
