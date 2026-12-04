import { describe, it, expect } from 'vitest';
import { chartCfg, providers, topLayer } from './layers.svelte';

describe('topLayer', () => {
	it('zeigt die oberste Karte je Bild (Satellit über eigener Karte, Overlays zählen nicht)', () => {
		providers.list = ['osm', 'esri', 'eox', 'u_med'].map((id) => ({ id, name: id.toUpperCase() })) as never;
		chartCfg.base = 'osm';
		chartCfg.layers = [
			{ id: 'u_med', on: true, opacity: 1, dx: 0, dy: 0 },
			{ id: 'esri', on: true, opacity: 0.25, dx: 0, dy: 0 },
			{ id: 'anch', on: true, opacity: 1, dx: 0, dy: 0 }
		];
		chartCfg.b = { base: 'eox', on: ['u_med'], seamarks: false };
		expect(topLayer(0)).toEqual({ name: 'ESRI', opacity: 0.25 }); // Esri liegt über der eigenen Karte
		expect(topLayer(1)).toEqual({ name: 'U_MED', opacity: 1 });
		chartCfg.layers[1].on = false;
		expect(topLayer(0)?.name).toBe('U_MED');
		chartCfg.layers[0].on = false;
		expect(topLayer(0)?.name).toBe('OSM'); // nur noch Grundkarte
		chartCfg.base = 'none';
		expect(topLayer(0)).toBeNull();
	});
});
