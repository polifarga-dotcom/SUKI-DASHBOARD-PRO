import { describe, it, expect } from 'vitest';
import { chartCfg, providers, topLayer, savePreset, applyPreset } from './layers.svelte';
import { settings } from '../lib/settings.svelte';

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

describe('Presets', () => {
	it('speichern Ebenen beider Bilder und den Splitscreen', () => {
		globalThis.fetch = (() => Promise.resolve(new Response('{}'))) as never; // kein Pi im Test
		chartCfg.layers = [{ id: 'esri', on: true, opacity: 0.4, dx: 0, dy: 0 }, { id: 'wx:icon', on: true, opacity: 0.6, dx: 0, dy: 0 }];
		chartCfg.b = { base: 'eox', on: ['esri'], seamarks: true };
		Object.assign(settings, { chart: true, chartSplit: 'swipe', swipeX: 0.3, chartLink: false, chartOpacity: 0.7 });
		savePreset('t');
		chartCfg.layers = [];
		chartCfg.b = { base: 'osm', on: [], seamarks: false };
		Object.assign(settings, { chart: false, chartSplit: 'off', swipeX: 0.5, chartLink: true, chartOpacity: 1 });
		applyPreset('t');
		expect(chartCfg.layers.map((l) => l.id)).toEqual(['esri', 'wx:icon']);
		expect(chartCfg.b).toEqual({ base: 'eox', on: ['esri'], seamarks: true });
		expect([settings.chart, settings.chartSplit, settings.swipeX, settings.chartLink, settings.chartOpacity]).toEqual([true, 'swipe', 0.3, false, 0.7]);
	});
});
