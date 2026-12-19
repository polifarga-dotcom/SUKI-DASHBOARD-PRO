import { describe, it, expect } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { sonarStore, sonarTile, sonarColor, soundingGlyphs } from './sonar.mjs';

describe('sonar', () => {
	it('keeps soundings at least 15 m apart, persists and reloads them', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sonar-'));
		const s = sonarStore(dir);
		await s.init();
		expect(await s.add({ t: Date.UTC(2026, 11, 1), lat: 36.78, lon: 14.55, depth: 7.24 })).toBe(true);
		expect(await s.add({ lat: 36.78005, lon: 14.55, depth: 7 })).toBe(false); // 5,6 m
		expect(await s.add({ lat: 36.7803, lon: 14.55, depth: 6.5 })).toBe(true); // 33 m
		expect(await s.add({ lat: 36.79, lon: 14.55, depth: NaN })).toBe(false);
		expect(await s.add({ lat: 36.79, lon: 14.55, depth: 0.1 })).toBe(false); // kein Boden / Störung
		const again = sonarStore(dir);
		await again.init();
		expect(again.size).toBe(2);
		expect(again.within(14.5, 36.7, 14.6, 36.8).map((q) => q[2])).toEqual([7.2, 6.5]);
	});
	it('draws a dot in the depth colour on the right tile', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sonar-'));
		const s = sonarStore(dir);
		await s.init();
		await s.add({ lat: 0.001, lon: 0.001, depth: 1.5 });
		const buf = sonarTile(s, 10, 512, 511);
		const raw = zlib.inflateSync(buf.subarray(41, buf.length - 16));
		const hit = [];
		for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) if (raw[y * 1025 + 1 + x * 4 + 3]) hit.push(raw.subarray(y * 1025 + 1 + x * 4, y * 1025 + 4 + x * 4));
		expect(hit.length).toBeGreaterThan(0);
		expect([...hit[0]]).toEqual(sonarColor(1.5));
		const empty = zlib.inflateSync((() => { const b = sonarTile(s, 10, 100, 100); return b.subarray(41, b.length - 16); })());
		expect(empty.some((v, i) => i % 1025 && (i % 1025) % 4 === 0 && v)).toBe(false);
	});
	it('finds the nearest sounding with its time', async () => {
		const s = sonarStore(await fs.mkdtemp(path.join(os.tmpdir(), 'sonar-')));
		await s.init();
		await s.add({ t: 1000, lat: 36.78, lon: 14.55, depth: 7 });
		await s.add({ t: 2000, lat: 36.781, lon: 14.55, depth: 9 });
		expect(s.near(36.7802, 14.55)).toMatchObject({ depth: 7, t: 1000, dist: 22 });
		expect(s.near(36.80, 14.55)).toBe(null);
	});
	it('writes soundings chart-style: whole metres, tenths small below 10 m', () => {
		expect(soundingGlyphs(7.24).g.map((x) => [x.c, x.s])).toEqual([[7, 2], [2, 1]]);
		expect(soundingGlyphs(23.6).g.map((x) => [x.c, x.s])).toEqual([[2, 2], [4, 2]]);
	});
	it('labels soundings from zoom 14 without overlap', async () => {
		const s = sonarStore(await fs.mkdtemp(path.join(os.tmpdir(), 'sonar-')), { minM: 0 });
		await s.init();
		for (let i = 0; i < 5; i++) await s.add({ lat: 0.0001 + i * 0.00002, lon: 0.0001, depth: 5 + i });
		const ink = (b) => { const raw = zlib.inflateSync(b.subarray(41, b.length - 16)); let n = 0; for (let i = 0; i < raw.length; i++) if (i % 1025 && (i % 1025) % 4 === 0 && raw[i]) n++; return n; };
		const plain = ink(sonarTile(s, 13, 4096, 4095)), labelled = ink(sonarTile(s, 16, 32768, 32767));
		expect(labelled).toBeGreaterThan(plain);
	});
});
