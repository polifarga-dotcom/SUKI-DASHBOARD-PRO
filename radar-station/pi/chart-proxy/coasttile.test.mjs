import { describe, it, expect } from 'vitest';
import { coastTile, coastRgba } from './coastdata.mjs';
import zlib from 'node:zlib';

// PNG zurück in Pixel (eigener Encoder: ein IDAT, Filter 0)
const pixels = (buf) => {
	const raw = zlib.inflateSync(buf.subarray(41, buf.length - 16));
	let n = 0;
	for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) if (raw[y * 1025 + 1 + x * 4 + 3]) n++;
	return n;
};
describe('coastTile', () => {
	// Küstensegment quer durch Malta-Kachel z10 (x 553, y 402), q = 1e5
	const seg = new Int32Array([1445000, 3585000, 1455000, 3595000]);
	const cells = (la, lo) => (la === 35 && lo === 14 ? { q: 1e5, s: seg } : null);
	it('zeichnet die Linie in die Kachel', () => expect(pixels(coastTile(cells, 10, 553, 402))).toBeGreaterThan(50));
	it('Farbe aus rrggbb, ungültig = Standard', () => {
		expect(coastRgba('ffeb3b')).toEqual([255, 235, 59, 255]);
		expect(coastRgba('zz')).toEqual([255, 40, 200, 255]);
		expect(coastRgba(null)).toEqual([255, 40, 200, 255]);
	});
	it('leer unter Mindestzoom', () => expect(pixels(coastTile(cells, 5, 17, 12))).toBe(0));
});
