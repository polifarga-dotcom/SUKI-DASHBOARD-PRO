// Ebene 'ancalarm': Ankerposition + Alarmradius des bordweiten Ankeralarms (Node-RED/Supabase).
// Zeichnet nur, solange der Ankeralarm aktiv ist – sonst bleiben die Kacheln leer.
import L from 'leaflet';
import { nr } from '../data/nodered.svelte';
import { worldPx } from './anchorages.svelte';

const ANCHOR = new Path2D('M12 7V28M5 12H19M2 19Q3 28 12 28Q21 28 22 19M15 4A3 3 0 1 1 9 4A3 3 0 1 1 15 4');

/** sichtbarer Anker (aktiv, mit Position) oder null */
export const activeAnchor = () => {
	const a = nr.anchor;
	return a?.act && a.lat != null && a.lon != null && a.rad ? { lat: a.lat, lon: a.lon, rad: a.rad, alarming: a.alarming } : null;
};

function drawTile(canvas: HTMLCanvasElement, c: L.Coords) {
	const ctx = canvas.getContext('2d')!;
	ctx.clearRect(0, 0, 256, 256);
	const a = activeAnchor();
	if (!a) return;
	const [wx, wy] = worldPx(c.z, a.lat, a.lon);
	const x = wx - c.x * 256, y = wy - c.y * 256;
	const r = (a.rad * 256 * 2 ** c.z) / (40075016.686 * Math.cos((a.lat * Math.PI) / 180));
	if (x + r < -20 || y + r < -20 || x - r > 276 || y - r > 276) return;
	const col = a.alarming ? '#ff3030' : '#2fc77e';
	ctx.beginPath();
	ctx.arc(x, y, r, 0, Math.PI * 2);
	ctx.fillStyle = a.alarming ? 'rgba(255,48,48,0.16)' : 'rgba(47,199,126,0.10)';
	ctx.fill();
	ctx.lineWidth = 2.5;
	ctx.strokeStyle = col;
	ctx.stroke();
	// Ankersymbol: weißer Anker auf farbiger Scheibe
	ctx.beginPath();
	ctx.arc(x, y, 13, 0, Math.PI * 2);
	ctx.fillStyle = col;
	ctx.fill();
	ctx.lineWidth = 2;
	ctx.strokeStyle = '#000';
	ctx.stroke();
	ctx.save();
	ctx.translate(x - 7.2, y - 9);
	ctx.scale(0.6, 0.6);
	ctx.lineWidth = 3.4;
	ctx.lineCap = 'round';
	ctx.strokeStyle = '#fff';
	ctx.stroke(ANCHOR);
	ctx.restore();
}

export interface AncAlarmLayer extends L.GridLayer {
	refresh(): void;
}

export function createAnchorAlarmLayer(opts: L.GridLayerOptions): AncAlarmLayer {
	const Layer = L.GridLayer.extend({
		createTile(coords: L.Coords) {
			const tile = document.createElement('canvas');
			tile.width = tile.height = 256;
			drawTile(tile, coords);
			return tile;
		},
		refresh() {
			for (const t of Object.values(this._tiles as Record<string, { el: HTMLCanvasElement; coords: L.Coords }>)) drawTile(t.el, t.coords);
		}
	});
	return new (Layer as any)({ ...opts, updateWhenIdle: false, tileSize: 256 }) as AncAlarmLayer;
}
