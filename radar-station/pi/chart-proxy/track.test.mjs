import { describe, it, expect } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { trackStore, trackDistance, trackStats, mergeStats } from './track.mjs';

describe('track store', () => {
	it('appends per day, reads after t, prunes old days, clears', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'trk-'));
		const s = trackStore(dir);
		await s.init();
		const d0 = Date.UTC(2026, 10, 1, 12);
		const day = 86400e3;
		for (const t of [d0, d0 + 1000, d0 + 2 * day, d0 + 5 * day]) await s.append([t, 35.9, 14.5]);
		expect((await s.info()).files).toBe(3);
		expect((await s.read(d0)).map((p) => p[0])).toEqual([d0 + 1000, d0 + 2 * day, d0 + 5 * day]);
		expect((await s.read(d0 + 3 * day)).length).toBe(1);
		await s.prune(3, d0 + 5 * day); // behält 2026-11-03 … 2026-11-06
		expect((await s.info()).first).toBe('2026-11-03');
		await s.clear();
		expect((await s.info()).files).toBe(0);
		await fs.rm(dir, { recursive: true });
	});
	it('sums distance and skips GPS jumps', () => {
		// 1 Bogenminute Breite = 1 sm; 10 min je Schritt (6 kn); dritter Punkt springt 60 sm in 10 s
		const pts = [[0, 36, 14], [600e3, 36 + 1 / 60, 14], [610e3, 37 + 1 / 60, 14], [1210e3, 36 + 2 / 60, 14]];
		expect(trackDistance(pts.slice(0, 2)) / 1852).toBeCloseTo(1, 2);
		expect(trackDistance(pts) / 1852).toBeCloseTo(1, 2); // Hin- und Rücksprung zählen beide nicht
		expect(trackDistance([[0, 36, 14], [600e3, 36 + 1 / 60, 14], [1200e3, 36 + 2 / 60, 14]]) / 1852).toBeCloseTo(2, 2);
	});
	it('trip stats: top speed over ≥ 60 s, moving time, merge', () => {
		// 10 min mit 6 kn (Punkte alle 30 s), dann 20 min Liegezeit, dann 2 min mit 12 kn
		const pts = [];
		let la = 36, t = 0;
		for (let i = 0; i <= 20; i++) pts.push([(t = i * 30e3), (la = 36 + (i * 0.05) / 60), 14]);
		for (let i = 1; i <= 40; i++) pts.push([(t += 30e3), la, 14]);
		for (let i = 1; i <= 4; i++) pts.push([(t += 30e3), (la += 0.1 / 60), 14]);
		const s = trackStats(pts);
		expect(s.dist / 1852).toBeCloseTo(1.4, 1);
		expect(s.max / (1852 / 3600)).toBeCloseTo(12, 0);
		expect(s.moving / 60e3).toBeCloseTo(12, 0);
		expect(s.mdist / (s.moving / 1000) / (1852 / 3600)).toBeCloseTo(7, 0);
		// Zittern vor Anker: 6 m alle 10 s hin und her zählt nicht
		expect(trackStats(Array.from({ length: 50 }, (_, i) => [i * 10e3, 36 + (i % 2) * 6 / 111320, 14])).dist).toBe(0);
		const m = mergeStats([s, trackStats([]), { ...s, t0: t + 1, t1: t + 2, max: 1 }]);
		expect(m.dist).toBeCloseTo(2 * s.dist);
		expect(m.max).toBe(s.max);
		expect(m.t1).toBe(t + 2);
	});
});

