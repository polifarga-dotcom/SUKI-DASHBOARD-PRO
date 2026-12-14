import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chartStore, safeRel, sniff } from './charts.mjs';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1]);
function mk(file, meta, tiles) {
	const db = new DatabaseSync(file);
	db.exec('CREATE TABLE metadata (name text, value text); CREATE TABLE tiles (zoom_level integer, tile_column integer, tile_row integer, tile_data blob);');
	for (const [k, v] of Object.entries(meta)) db.prepare('INSERT INTO metadata VALUES (?,?)').run(k, v);
	for (const [z, x, row, d] of tiles) db.prepare('INSERT INTO tiles VALUES (?,?,?,?)').run(z, x, row, d);
	db.close();
}

describe('charts', () => {
	it('Pfade: nur saubere Namen, kein ..', () => {
		expect(safeRel('Sizilien/Süd karte.mbtiles')).toBe('Sizilien/Süd karte.mbtiles');
		expect(safeRel('/a//b/')).toBe('a/b');
		expect(safeRel('')).toBe('');
		for (const bad of ['../x', 'a/../../etc', 'a/.hidden', 'a\\b', 'x;rm']) expect(safeRel(bad)).toBe(null);
		expect(sniff(PNG)).toBe('png');
	});
	it('MBTiles: Metadaten, TMS-Zeile, Vektor abgelehnt, Unterordner', async () => {
		const root = mkdtempSync(path.join(tmpdir(), 'charts-'));
		mkdirSync(path.join(root, 'Sizilien'));
		// z=2, x=1, XYZ y=0 → TMS row 3
		mk(path.join(root, 'Sizilien', 'a.mbtiles'), { name: 'Karte A', format: 'png', minzoom: '5', maxzoom: '6', bounds: '14,36,15,37' }, [[2, 1, 3, PNG]]); // Metadaten-Zoom falsch (wie Portugal-Datei)
		mk(path.join(root, 'v.mbtiles'), { format: 'pbf' }, [[0, 0, 0, Buffer.from([0x1f, 0x8b, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])]]);
		mk(path.join(root, 'nometa.mbtiles'), {}, [[3, 0, 0, PNG], [5, 0, 0, PNG]]);
		const s = chartStore(root);
		const tree = await s.scan();
		expect(tree.map((x) => x.path)).toEqual(['nometa.mbtiles', 'Sizilien', 'Sizilien/a.mbtiles', 'v.mbtiles']);
		const a = tree[2].chart;
		expect(a).toMatchObject({ name: 'a', format: 'png', minzoom: 2, maxzoom: 2, bounds: [14, 36, 15, 37], error: null });
		expect(a.center[0]).toBeCloseTo(-45, 5); // Mitte der einzigen Kachel z2/x1/y0
		expect(a.center[1]).toBeCloseTo(79.17, 1);
		expect(s.providers().find((p) => p.id === a.id).info).toContain('Karte A');
		expect(tree[3].chart.error).toMatch(/Vector/);
		expect(tree[0].chart).toMatchObject({ format: 'png', minzoom: 3, maxzoom: 5 });
		const nm = tree[0].chart.id; // z5-Kachel fehlt dort, z3 deckt ab → zählt (App skaliert hoch)
		expect(s.hasTiles(nm, [-150, -82, -149, -81], 5)).toBe(true);
		expect(s.hasTiles(nm, [10, 40, 11, 41], 5)).toBe(false);
		expect(s.providers().map((p) => p.id).sort()).toEqual([a.id, tree[0].chart.id].sort());
		expect(s.tile(a.id, 2, 1, 0)?.ct).toBe('image/png');
		expect(s.hasTiles(a.id, [-45, 70, -40, 75], 2)).toBe(true); // z2 x1 y0: Nordatlantik
		expect(s.hasTiles(a.id, [14, 36, 15, 37], 2)).toBe(false); // Rechteck ja, Kachel nein
		expect(s.tile(a.id, 2, 1, 3)).toBe(null);
		expect(s.tile(a.id, 3, 1, 0)).toBe(null);
		// ID hängt am Inhalt: Umbenennen/Verschieben behält sie, legacy = alte Pfad-ID
		s.close('');
		renameSync(path.join(root, 'Sizilien', 'a.mbtiles'), path.join(root, 'b.mbtiles'));
		const t2 = await s.scan();
		const b = t2.find((x) => x.path === 'b.mbtiles').chart;
		expect(b.id).toBe(a.id);
		expect(s.providers().find((p) => p.id === b.id).legacy).not.toBe(a.id);
		// Datei unter gleichem Namen ersetzt (mv über die alte): neue Zoomstufen und Kacheln, nicht die der alten, noch offenen Datei
		expect(s.tile(b.id, 2, 1, 0)?.ct).toBe('image/png');
		mk(path.join(root, 'neu.tmp'), { format: 'png' }, [[1, 0, 0, PNG], [2, 1, 3, PNG]]);
		renameSync(path.join(root, 'neu.tmp'), path.join(root, 'b.mbtiles'));
		const b2 = (await s.scan()).find((x) => x.path === 'b.mbtiles').chart;
		expect(b2).toMatchObject({ minzoom: 1, maxzoom: 2 });
		expect(s.tile(b2.id, 1, 0, 1)?.ct).toBe('image/png');
		// identische Kopie bekommt eine eigene ID
		copyFileSync(path.join(root, 'b.mbtiles'), path.join(root, 'c.mbtiles'));
		const ids = (await s.scan()).filter((x) => x.chart && !x.chart.error).map((x) => x.chart.id);
		expect(new Set(ids).size).toBe(ids.length);
		s.close('');
	});
	it('ZIP mit CM93-Satz: Ordner unverändert übernehmen, als CM93 erkannt', async () => {
		const root = mkdtempSync(path.join(tmpdir(), 'charts-'));
		const src = mkdtempSync(path.join(tmpdir(), 'cm93src-'));
		mkdirSync(path.join(src, 'cm93_2015', '03300000', 'E'), { recursive: true });
		writeFileSync(path.join(src, 'cm93_2015', 'CM93OBJ.DIC'), 'LNDARE|71|A\n');
		writeFileSync(path.join(src, 'cm93_2015', '03300000', 'E', '03800045.E'), 'x');
		execFileSync('zip', ['-qr', path.join(src, 'Welt.zip'), 'cm93_2015'], { cwd: src });
		const s = chartStore(root);
		await s.scan();
		const dir = await s.inbox();
		const z = path.join(dir, 'Welt.zip');
		execFileSync('cp', [path.join(src, 'Welt.zip'), z]);
		s.enqueue(dir, z, '');
		for (let i = 0; i < 50 && s.jobList().some((j) => j.state !== 'done' && j.state !== 'error'); i++) await new Promise((r) => setTimeout(r, 50));
		expect(s.jobList()[0]).toMatchObject({ state: 'done' });
		expect(existsSync(path.join(root, 'Welt', '03300000', 'E', '03800045.E'))).toBe(true);
		const tree = await s.scan();
		expect(tree).toEqual([expect.objectContaining({ path: 'Welt', cm93: true })]);
		expect(s.cm93Dirs()).toEqual(['Welt']);
	});
	it('ZIP mit nur einer MBTiles-Karte: ohne eigenen Unterordner in den Zielordner', async () => {
		const root = mkdtempSync(path.join(tmpdir(), 'charts-'));
		const src = mkdtempSync(path.join(tmpdir(), 'mbzip-'));
		mk(path.join(src, 'Kanaren.mbtiles'), { format: 'png' }, [[2, 1, 3, PNG]]);
		execFileSync('zip', ['-q', 'Kanaren.mbtiles.zip', 'Kanaren.mbtiles'], { cwd: src });
		mkdirSync(path.join(root, 'Canaries'));
		const s = chartStore(root);
		await s.scan();
		const dir = await s.inbox();
		const z = path.join(dir, 'Kanaren.mbtiles.zip');
		execFileSync('cp', [path.join(src, 'Kanaren.mbtiles.zip'), z]);
		s.enqueue(dir, z, 'Canaries');
		for (let i = 0; i < 50 && s.jobList().some((j) => j.state !== 'done' && j.state !== 'error'); i++) await new Promise((r) => setTimeout(r, 50));
		expect(s.jobList()[0]).toMatchObject({ state: 'done' });
		expect((await s.scan()).map((x) => x.path)).toEqual(['Canaries', 'Canaries/Kanaren.mbtiles']);
	});
});
