// Kartenunterlage unter dem Radarbild: Ebenen-Stapel (Basis, Satellitenbilder, Tiefen, Coral Atlas, Seezeichen)
// aus dem chart-proxy des Pi. Leaflet bleibt intern Nord-oben; Drehung per CSS um die Bildschirmmitte.
//
// Flackerfrei: Leaflet bekommt nur ganzzahlige Zoomstufen (jeder Zoomwechsel = kompletter Kachel-Reset),
// der Rest des Maßstabs und die Drehung laufen per CSS-Transform. Positionsänderungen werden nur verschoben
// (panTo ohne Reset). Die Containergröße wird in 256-px-Schritten gerundet, damit sie nicht ständig wechselt.
// Ausrichtungs-Versatz je Ebene: CSS-Translate des Layer-Containers (Leaflet transformiert nur die Ebenen darin).
import L from 'leaflet';
import { R2D, fromLocal, type LatLon } from '../lib/geo';
import type { View } from '../radar/view';
import { chartCfg, provider, usable, setOf, zOf, Z_SEAMARK } from './layers.svelte';
import { createCoralLayer } from './coralLayer';
import { createAnchLayer, type AnchLayer } from './anchorages.svelte';
import { createAnchorAlarmLayer, type AncAlarmLayer } from './anchorAlarmLayer';
import { createCoastLayer, type CoastLayer } from './coast.svelte';
import { settings } from '../lib/settings.svelte';
import { createWeatherLayer, type WeatherLayer } from './weatherLayer';
import { FlowLayer } from './flowLayer';
import { wxModel } from './weather.svelte';

const MAX_Z = 21;

/** Abstand zweier Positionen in m (klein, eben) */
const moved = (a: LatLon, b: LatLon, cosLat: number) => Math.hypot((b.lat - a.lat) * 111320, (b.lon - a.lon) * 111320 * cosLat);

/**
 * Eigene Karten (SAS.Planet & Co.) haben oft lückenhafte Pyramiden: fehlt eine Kachel, wird die nächstgröbere
 * vorhandene (bis 6 Stufen) ausgeschnitten und hochskaliert statt einer leeren Stelle.
 */
/** Mehrere Teil-Ebenen eines Anbieters je Kachel übereinander (?l=Index), nur die, deren Gebiet die Kachel berührt */
class SubTiles extends L.TileLayer {
	createTile(c: L.Coords, done: L.DoneCallback) {
		const box = document.createElement('div');
		const tb = (this as unknown as { _tileCoordsToBounds(c: L.Coords): L.LatLngBounds })._tileCoordsToBounds(c);
		const subs = (this.options as { subs?: number[][] }).subs ?? [];
		const hit = subs.flatMap((b, i) => (L.latLngBounds([b[1], b[0]], [b[3], b[2]]).intersects(tb) ? [i] : []));
		let left = hit.length;
		if (!left) setTimeout(() => done(undefined, box));
		const url = this.getTileUrl(c);
		for (const i of hit) {
			const img = document.createElement('img');
			img.alt = '';
			img.setAttribute('role', 'presentation');
			Object.assign(img.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%' });
			img.onload = img.onerror = () => --left || done(undefined, box);
			img.src = `${url}&l=${i}`;
			box.appendChild(img);
		}
		return box;
	}
}

class FallbackTiles extends L.TileLayer {
	createTile(c: L.Coords, done: L.DoneCallback) {
		const box = document.createElement('div');
		const img = document.createElement('img');
		img.alt = '';
		img.setAttribute('role', 'presentation');
		Object.assign(img.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%' });
		box.appendChild(img);
		box.style.overflow = 'hidden';
		const min = this.options.minNativeZoom ?? 0;
		let dz = 0;
		const load = () => {
			const f = 2 ** dz;
			img.src = L.Util.template((this as unknown as { _url: string })._url, { z: c.z - dz, x: Math.floor(c.x / f), y: Math.floor(c.y / f) });
			Object.assign(img.style, { width: `${f * 100}%`, height: `${f * 100}%`, left: `${-(c.x % f) * 100}%`, top: `${-(c.y % f) * 100}%` });
		};
		img.onload = () => done(undefined, box);
		img.onerror = () => (c.z - dz > min && dz < 6 ? (dz++, load()) : done(new Error('no tile'), box));
		load();
		return box;
	}
}


interface Entry {
	layer: L.GridLayer;
	sig: string;
	dx: number;
	dy: number;
}

export class ChartLayer {
	private wrap: HTMLDivElement;
	private map: L.Map;
	private entries = new Map<string, Entry>();
	private zoom = -1;
	private size = 0;
	private lastCenter: LatLon | null = null;
	private lastCss = '';
	private mpp = 1; // m je Leaflet-Pixel bei der aktuellen Ganzzahl-Zoomstufe

	/** @param set Ebenen-Satz: 0 = Bild A, 1 = Bild B (Split / Wischvergleich) */
	constructor(
		host: HTMLElement,
		private set = 0
	) {
		this.wrap = document.createElement('div');
		this.wrap.className = 'chart-wrap';
		Object.assign(this.wrap.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none', transformOrigin: '50% 50%' });
		host.prepend(this.wrap);
		this.map = L.map(this.wrap, {
			zoomControl: false,
			attributionControl: false,
			dragging: false,
			scrollWheelZoom: false,
			doubleClickZoom: false,
			boxZoom: false,
			keyboard: false,
			touchZoom: false,
			zoomSnap: 1,
			maxZoom: MAX_Z,
			fadeAnimation: false,
			zoomAnimation: false,
			markerZoomAnimation: false,
			inertia: false
		});
		this.map.setView([0, 0], 2);
		// Küstenlinie in eigener Ebene über den Kacheln: der Nacht-/Dämmerungsfilter wirkt nur auf tilePane, die Küste behält ihre gewählte Farbe
		this.map.createPane('coastPane').style.zIndex = '450';
		this.sync();
	}

	/** äußeres Element (Wischvergleich legt Bild B direkt darüber) */
	get el() {
		return this.wrap;
	}

	/** Ebenen an die Konfiguration angleichen (aus einem $effect aufrufen) */
	sync() {
		const want: { id: string; z: number; opacity: number; dx: number; dy: number }[] = [];
		const cfg = setOf(this.set);
		if (cfg.base !== 'none' && usable(cfg.base)) want.push({ id: cfg.base, z: 1, opacity: chartCfg.baseOpacity, dx: 0, dy: 0 });
		chartCfg.layers.forEach((l, i) => {
			if (cfg.isOn(l) && usable(l.id) && l.id !== cfg.base) want.push({ id: l.id, z: zOf(l.id, i), opacity: l.opacity, dx: l.dx, dy: l.dy });
			if (cfg.isOn(l) && (l.mode === 'animated' || l.mode === 'both') && l.id.startsWith('wx:')) want.push({ id: 'flow:' + l.id, z: zOf(l.id, i), opacity: l.opacity, dx: 0, dy: 0 });
		});
		if (cfg.seamarks) want.push({ id: 'seamark', z: Z_SEAMARK, opacity: chartCfg.seamarkOpacity, dx: 0, dy: 0 });

		const keep = new Set<string>();
		for (const w of want) {
			const p = provider(w.id);
			const wxl = w.id.startsWith('wx:');
			const flow = w.id.startsWith('flow:');
			if (!p && w.id !== 'coral' && w.id !== 'anch' && w.id !== 'ancalarm' && w.id !== 'coast' && !wxl && !flow) continue;
			const lc = wxl ? chartCfg.layers.find((l) => l.id === w.id) : undefined;
			const sig = wxl ? `${w.id}:${lc?.mode ?? 'static'}:${!!lc?.isobars}:${lc?.fill ?? ''}` : flow || w.id === 'anch' || w.id === 'ancalarm' || w.id === 'coast' ? w.id : w.id === 'coral' ? `coral:${chartCfg.rev}` : `${p!.mode}:${p!.directUrl ?? ''}:${JSON.stringify(p!.values)}:${chartCfg.rev}${w.id === 'coast_offline' ? ':' + settings.coastOfflineColor : ''}`;
			let e = this.entries.get(w.id);
			if (e && e.sig !== sig) {
				this.map.removeLayer(e.layer);
				this.entries.delete(w.id);
				e = undefined;
			}
			if (!e) {
				const layer = flow
					? (new FlowLayer(w.id.slice(5), wxModel(w.id.slice(5))?.kind ?? 'wind') as unknown as L.GridLayer)
					: wxl
					? createWeatherLayer(w.id, { maxZoom: MAX_Z }, { symbols: lc?.mode !== 'animated', isobars: !!lc?.isobars, fill: lc?.fill })
					: w.id === 'anch'
						? (createAnchLayer({ maxZoom: MAX_Z }) as unknown as L.GridLayer)
						: w.id === 'ancalarm'
						? (createAnchorAlarmLayer({ maxZoom: MAX_Z }) as unknown as L.GridLayer)
						: w.id === 'coast'
						? (createCoastLayer({ maxZoom: MAX_Z, pane: 'coastPane' }) as unknown as L.GridLayer)
						: w.id === 'coral'
						? createCoralLayer({ maxZoom: MAX_Z })
						: new (w.id.startsWith('u_') ? FallbackTiles : p!.sub ? SubTiles : L.TileLayer)(p!.mode === 'direct' ? p!.directUrl! : `/tiles/t/${w.id}/{z}/{x}/{y}?r=${chartCfg.rev}${p!.v ? '&v=' + p!.v : ''}${w.id === 'coast_offline' ? '&c=' + settings.coastOfflineColor.slice(1) : ''}`, {
								...(w.id === 'coast_offline' ? { pane: 'coastPane' } : {}),
								maxZoom: MAX_Z,
								maxNativeZoom: p!.maxNativeZoom,
								// eigene Karten ohne Übersichtsstufen: bis 2 Stufen darunter verkleinert zeigen, weiter draußen nichts anfragen
								...(p!.minNativeZoom != null ? { minNativeZoom: p!.minNativeZoom, minZoom: Math.max(0, p!.minNativeZoom - 2) } : {}),
								...(w.id.startsWith('u_') && p!.bounds ? { bounds: L.latLngBounds([p!.bounds[1], p!.bounds[0]], [p!.bounds[3], p!.bounds[2]]) } : {}),
								...(p!.sub ? { subs: p!.sub } : {}),
								keepBuffer: 3,
								crossOrigin: p!.mode === 'direct' ? 'anonymous' : undefined
							});
				layer.addTo(this.map);
				e = { layer, sig, dx: 0, dy: 0 };
				this.entries.set(w.id, e);
			}
			e.layer.setOpacity(w.opacity);
			e.layer.setZIndex(w.z);
			e.dx = w.dx;
			e.dy = w.dy;
			keep.add(w.id);
		}
		for (const [id, e] of this.entries)
			if (!keep.has(id)) {
				this.map.removeLayer(e.layer);
				this.entries.delete(id);
			}
		this.applyOffsets();
	}

	/** Wetter-Ebenen neu zeichnen (neue Daten oder andere Vorhersagezeit) */
	refreshWeather() {
		for (const [id, e] of this.entries) if (id.startsWith('wx:') || id.startsWith('flow:')) (e.layer as unknown as WeatherLayer).refresh();
	}

	/** Ankerplätze neu zeichnen (neue Zellen / eigene Plätze) */
	refreshAnch() {
		(this.entries.get('anch')?.layer as unknown as AnchLayer | undefined)?.refresh();
	}

	/** Ankeralarm-Kreis neu zeichnen (Anker gesetzt/verschoben/eingeholt, Alarm an/aus) */
	refreshAncAlarm() {
		(this.entries.get('ancalarm')?.layer as unknown as AncAlarmLayer | undefined)?.refresh();
	}

	/** Küstenlinie neu zeichnen (neue Zellen / Natural Earth geladen) */
	refreshCoast() {
		(this.entries.get('coast')?.layer as unknown as CoastLayer | undefined)?.refresh();
	}

	private applyOffsets() {
		for (const [id, e] of this.entries) {
			if (id.startsWith('flow:')) continue; // Position setzt die Ebene selbst (Leaflet-Transform)
			const c = e.layer.getContainer();
			if (!c) continue;
			const t = e.dx || e.dy ? `translate(${(e.dx / this.mpp).toFixed(1)}px, ${(-e.dy / this.mpp).toFixed(1)}px)` : '';
			if (c.style.transform !== t) c.style.transform = t;
		}
	}

	/**
	 * @param pos Eigenschiff (liegt bei v.cx/v.cy); die Karte wird auf die Bildschirmmitte zentriert,
	 *            damit auch beim Verschieben weg vom Schiff nur der sichtbare Bereich geladen wird.
	 */
	update(v: View, pos: LatLon | null, opacity: number, filter: string) {
		if (!pos) {
			this.wrap.style.display = 'none';
			return;
		}
		this.wrap.style.display = '';
		this.wrap.style.opacity = String(opacity);
		const tp = this.map.getPane('tilePane')!;
		if (tp.style.filter !== filter) tp.style.filter = filter;

		// geografische Position der Bildschirmmitte
		const sx = (v.width / 2 - v.cx) / v.ppm;
		const sy = (v.cy - v.height / 2) / v.ppm;
		const c = Math.cos(v.up);
		const s = Math.sin(v.up);
		const center = fromLocal(pos, sx * c + sy * s, -sx * s + sy * c);

		const cosLat = Math.cos((center.lat * Math.PI) / 180);
		const z = Math.log2(156543.03392 * cosLat * v.ppm);
		// Ansicht noch ohne Größe (Pane versteckt, ppm 0) oder Position ungültig → Leaflet wirft sonst „Invalid LatLng (NaN, NaN)“
		if (![center.lat, center.lon, z].every(Number.isFinite)) return;
		const zi = Math.max(0, Math.min(MAX_Z, Math.round(z))); // 0 = ganze Welt in einer Kachel
		const scale = 2 ** (z - zi);

		// Quadrat um die Bildschirmmitte, groß genug für Drehung und Skalierung, in 256er-Schritten
		const size = Math.ceil(Math.hypot(v.width, v.height) / scale / 256) * 256;
		if (size !== this.size) {
			this.size = size;
			Object.assign(this.wrap.style, { width: `${size}px`, height: `${size}px` });
			this.map.invalidateSize({ pan: false, animate: false } as L.InvalidateSizeOptions);
			this.zoom = -1;
		}

		if (zi !== this.zoom) {
			this.zoom = zi;
			this.mpp = (156543.03392 * cosLat) / 2 ** zi;
			this.map.setView([center.lat, center.lon], zi, { animate: false });
			this.lastCenter = center;
			this.applyOffsets();
		} else if (!this.lastCenter || moved(this.lastCenter, center, cosLat) > this.mpp * 0.5) {
			this.map.panTo([center.lat, center.lon], { animate: false });
			this.lastCenter = center;
		}

		const css = `translate(${(v.width / 2 - size / 2).toFixed(1)}px, ${(v.height / 2 - size / 2).toFixed(1)}px) rotate(${(-v.up * R2D).toFixed(2)}deg) scale(${scale.toFixed(5)})`;
		if (css !== this.lastCss) {
			this.lastCss = css;
			this.wrap.style.transform = css;
		}
	}

	destroy() {
		this.map.remove();
		this.wrap.remove();
	}
}
