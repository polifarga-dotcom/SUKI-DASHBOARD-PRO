// Legenden der Tiefenebenen für die Karte: eigene Farbstufen (SUKI Sonar, GEBCO offline), Bild des Dienstes (img) oder kurzer Hinweis
export interface DepthLegend {
	/** [CSS-Farbe, Text] */
	swatches?: [string, string][];
	/** Legende des Dienstes über den Pi holen (/tiles/api/legend/{id}) */
	img?: boolean;
	note?: string;
}

const rgb = (c: number[]) => `rgb(${c.join(',')})`;
// gleiche Farben wie pi/chart-proxy/sonar.mjs (BANDS)
const SONAR: [number[], string][] = [[[214, 50, 50], '< 2'], [[240, 150, 40], '2–5'], [[235, 220, 60], '5–10'], [[120, 210, 120], '10–20'], [[70, 180, 230], '20–50'], [[50, 120, 220], '50–100'], [[90, 70, 200], '> 100']];
// gleiche Farben wie pi/chart-proxy/coastdata.mjs (BANDS der GEBCO-Tiefenebene)
const GEBCO: [number[], string][] = [[[214, 74, 74], '< 2'], [[240, 170, 80], '2–5'], [[150, 205, 240], '5–10'], [[120, 185, 230], '10–20'], [[90, 160, 215], '20–50'], [[65, 135, 200], '50–100'], [[45, 110, 185], '100–200'], [[30, 85, 165], '200–1000'], [[20, 60, 140], '> 1000']];

export const DEPTH_LEGENDS: Record<string, DepthLegend> = {
	suki_sonar: { swatches: SONAR.map(([c, t]) => [rgb(c), t]), note: 'Depth in m. From close zoom the depth is written next to each point; small digit = tenths.' },
	depth_offline: { swatches: GEBCO.map(([c, t]) => [rgb(c), t]), note: 'Depth in m.' },
	emodnet: { img: true },
	emodnet_quality: { img: true, note: 'Survey quality index: higher = better known depth.' },
	gebco_tid: { swatches: [['#000', 'measured'], ['transparent', 'only estimated']] },
	gmrt: { note: 'Shaded relief, colour = depth. Areas without multibeam surveys come from GEBCO.' },
	gebco: { note: 'Shaded relief, colour = depth. The service provides no legend.' },
	shom_dtm: { note: 'Colour = depth. The service provides no legend.' }
};
