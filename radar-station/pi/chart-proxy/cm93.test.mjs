import { describe, it, expect } from 'vitest';
import zlib from 'node:zlib';
import { ENC, parseCell, renderTile, cellKeys, scaleForZ } from './cm93.mjs';

const A = 6378388, D = Math.PI / 180;
/** Mini-Zelle 0…1° Länge, 0…~1° Breite: ein Landquadrat (Kante 0) und eine Lotung 5.5 m */
function cell(sor = false) {
	const b = Buffer.alloc(400);
	let o = 0;
	const u8 = (v) => (b.writeUInt8(v, o), (o += 1)), u16 = (v) => (b.writeUInt16LE(v, o), (o += 2)), i32 = (v) => (b.writeInt32LE(v, o), (o += 4)), f64 = (v) => (b.writeDoubleLE(v, o), (o += 8));
	u16(138), i32(0), i32(0);
	[0, 0, 1, 1, 0, 0, A * D, A * D].forEach(f64);
	u16(sor ? 2 : 1), i32(5), i32(0), i32(1), u16(1), i32(1), i32(0), u16(0), u16(0), u16(0), u16(sor ? 3 : 2);
	i32(0), i32(0), u16(0), u16(0), u16(0), i32(0), i32(0), u16(0), i32(0), i32(0);
	expect(o).toBe(138);
	u16(5);
	for (const [x, y] of [[10000, 10000], [30000, 10000], [30000, 30000], [10000, 30000], [10000, 10000]]) u16(x), u16(y);
	if (sor) {
		u16(5);
		for (const [x, y] of [[5000, 5000], [35000, 5000], [35000, 35000], [5000, 35000], [5000, 5000]]) u16(x), u16(y);
	}
	u16(1), u16(50000), u16(50000), u16(55);
	u8(1), u8(4), u16(8), u16(1), u16(0); // LNDARE Fläche aus Kante 0
	if (sor) u8(3), u8(0x84), u16(19), u16(1), u16(1), u8(2), u8(1), b.writeFloatLE(1000, o), (o += 4), u8(2), b.writeFloatLE(0, o), (o += 4); // _m_sor um das Landquadrat, 1000 m Versatz Ost
	u8(2), u8(8), u16(6), u16(0); // SOUNDG
	const out = b.subarray(0, o);
	out.writeInt32LE(o - 138, 2);
	return Buffer.from(out.map((v) => ENC[v]));
}
const dict = { cls: [, 'LNDARE', 'SOUNDG', '_m_sor'], attr: [, { name: '_wgsox', t: 'R' }, { name: '_wgsoy', t: 'R' }] };

describe('cm93', () => {
	it('Zelle dekodieren und als Kachel zeichnen', () => {
		const { feats } = parseCell(cell(), dict);
		expect(feats.map((f) => f.c + f.g)).toEqual(['LNDAREA', 'SOUNDGS']);
		expect(feats[1].d).toEqual([5.5]);
		const lon = (v) => v * 360 - 180;
		expect(lon(feats[0].bb[0])).toBeCloseTo(10000 / 65535, 3);
		expect(lon(feats[0].bb[2])).toBeCloseTo(30000 / 65535, 3);
		// z8-Kachel bei 0.3° O / 0.3° N liegt im Landquadrat → Landfarbe
		const z = 8, fx = ((0.3 + 180) / 360) * 2 ** z, fy = ((1 - Math.log(Math.tan(Math.PI / 4 + (0.3 * D) / 2)) / Math.PI) / 2) * 2 ** z;
		const x = Math.floor(fx), y = Math.floor(fy);
		const png = renderTile([{ feats }], z, x, y);
		// PNG entpacken: erste Bildzeile, mittleres Pixel
		const idat = png.subarray(png.indexOf('IDAT') + 4, png.length - 16);
		const raw = zlib.inflateSync(idat);
		const px = (X, Y) => [...raw.subarray(Y * 1025 + 1 + X * 4, Y * 1025 + 5 + X * 4)];
		expect(px(Math.round((fx - x) * 256), Math.round((fy - y) * 256)).slice(0, 3)).toEqual([208, 192, 140]);
		expect(px(0, 0)[3]).toBe(0); // außerhalb durchsichtig
	});
	it('WGS84-Versatz je Abdeckungsfläche', () => {
		const plain = parseCell(cell(), dict).feats, f = parseCell(cell(true), dict).feats;
		const land = f.find((x) => x.c === 'LNDARE'), snd = f.find((x) => x.c === 'SOUNDG');
		expect((land.bb[0] - plain[0].bb[0]) * 360).toBeCloseTo(-1000 / (A * D), 6); // in der Fläche verschoben
		expect(snd.bb[0]).toBe(plain[1].bb[0]); // außerhalb nicht
	});
	it('Zellnamen wie im CM93-Ordner, Maßstab je Zoom', () => {
		// Ostküste Siziliens im Maßstab E: Datei 03300000/E/03800045.E
		expect(cellKeys(5, 36.8, 36.8, 15.1, 15.1)).toEqual([{ dir: '03300000', ch: 'E', key: '3800045' }]);
		expect(cellKeys(3, 36.78, 36.78, 14.55, 14.55)[0]).toMatchObject({ key: '3780036', ch: 'C' });
		expect([5, 8, 12, 14, 17].map(scaleForZ)).toEqual([0, 1, 4, 6, 7]);
	});
});
