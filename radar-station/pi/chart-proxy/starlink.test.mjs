import { describe, it, expect } from 'vitest';
import { parseHistory, accumulate, liveStatus } from './starlink.mjs';

// kleine gRPC-web-Antwort bauen: Response { dish_get_history (2006) { current (1), drop (1001), lat (1002), dl (1003), ul (1004) } }
const varint = (v) => {
	const o = [];
	do {
		o.push((v & 0x7f) | (v > 0x7f ? 0x80 : 0));
		v = Math.floor(v / 128);
	} while (v);
	return Buffer.from(o);
};
const fld = (f, payload) => Buffer.concat([varint((f << 3) | 2), varint(payload.length), payload]);
const fl = (a) => {
	const b = Buffer.alloc(a.length * 4);
	a.forEach((x, i) => b.writeFloatLE(x, i * 4));
	return b;
};
function frame(current, dl, ul, drop, lat) {
	const h = Buffer.concat([varint(1 << 3), varint(current), fld(1001, fl(drop)), fld(1002, fl(lat)), fld(1003, fl(dl)), fld(1004, fl(ul))]);
	const msg = fld(2006, h);
	const head = Buffer.alloc(5);
	head.writeUInt32BE(msg.length, 1);
	const trailer = Buffer.from([0x80, 0, 0, 0, 0]);
	return Buffer.concat([head, msg, trailer]);
}

describe('starlink usage', () => {
	const N = 900;
	const dl = Array(N).fill(8000), ul = Array(N).fill(800), drop = Array(N).fill(0), lat = Array(N).fill(30);
	it('liest gRPC-web-Verlauf', () => {
		const h = parseHistory(frame(1234, dl, ul, drop, lat));
		expect(h.current).toBe(1234);
		expect(h.dl.length).toBe(N);
		expect(h.lat[5]).toBeCloseTo(30);
	});
	it('zählt nur neue Sekunden, Neustart und Lücken', () => {
		const st = { last: null, days: {} };
		const h = parseHistory(frame(1000, dl, ul, drop, lat));
		expect(accumulate(st, h, 'd1')).toBe(900); // erster Abruf: ganzer Puffer
		expect(st.days.d1.dl).toBe(900 * 1000);
		expect(accumulate(st, { ...h, current: 1060 }, 'd1')).toBe(60);
		expect(st.days.d1.dl).toBe(960 * 1000);
		expect(accumulate(st, { ...h, current: 5000 }, 'd2')).toBe(900); // Lücke > Puffer
		expect(accumulate(st, { ...h, current: 30 }, 'd2')).toBe(30); // Antenne neu gestartet
		expect(st.days.d2.ul).toBe(930 * 100);
	});
	it('online/offline aus Ping-Verlust', () => {
		const h = parseHistory(frame(500, dl, ul, drop, lat));
		expect(liveStatus(h)).toMatchObject({ online: true, latencyMs: 30, dlBps: 8000 });
		const off = parseHistory(frame(500, dl, ul, Array(N).fill(1), lat));
		expect(liveStatus(off).online).toBe(false);
		expect(liveStatus(off).latencyMs).toBe(null);
	});
});
