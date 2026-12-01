// Küsten- und Tiefendaten weltweit laden und aufbereiten – nur per Knopf in der App (Starlink offshore: ~5,6 GB!).
//   node coast-update.mjs <DATA/coastdata>
// Schritte: Natural Earth (11 MB) → OSM-Küstenlinie (0,93 GB) → GEBCO 2026 (4,6 GB). Downloads setzen nach
// Abbruch fort (curl -C -). Fortschritt in status.json; fertige Daten werden erst am Ende ausgetauscht.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buildIndex } from './land.mjs';
import { cellFile, gebco } from './coastdata.mjs';

const run = promisify(execFile);
const DIR = process.argv[2];
if (!DIR) throw new Error('usage: node coast-update.mjs <coastdata dir>');
const DL = path.join(DIR, 'dl');
const STATUS = path.join(DIR, 'status.json');
const SOURCES = {
	ne: { name: 'Natural Earth 1:10M land + minor islands', urls: ['https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_land.geojson', 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_minor_islands.geojson'], bytes: 11.5e6 },
	osm: { name: 'OpenStreetMap coastline (osmdata.openstreetmap.de)', urls: ['https://osmdata.openstreetmap.de/download/coastlines-split-4326.zip'], bytes: 0.93e9 },
	gebco: { name: 'GEBCO 2026 bathymetry 15″ (Source Cooperative mirror)', urls: ['https://data.source.coop/giswqs/gebco-bathymetry/gebco_2026/gebco_2026.tif'], bytes: 4.64e9 }
};

const old = JSON.parse(fs.existsSync(STATUS) ? fs.readFileSync(STATUS, 'utf8') : '{}');
const st = { sources: old.sources ?? {}, running: true, started: Date.now(), step: '', pct: 0, error: null, pid: process.pid };
const save = () => {
	fs.writeFileSync(STATUS + '.tmp', JSON.stringify(st));
	fs.renameSync(STATUS + '.tmp', STATUS);
};
const step = (s, pct = 0) => {
	st.step = s;
	st.pct = pct;
	save();
};

/** Download mit Fortsetzen; Fortschritt über die Dateigröße; schon vollständige Dateien werden übersprungen */
async function get(url, file, expect) {
	const head = await run('curl', ['-sfIL', url]).then((r) => r.stdout, () => '');
	const len = Number([...head.matchAll(/content-length:\s*(\d+)/gi)].at(-1)?.[1]);
	if (len && fs.existsSync(file) && fs.statSync(file).size === len) return;
	if (len) expect = len;
	const iv = setInterval(() => {
		const n = fs.existsSync(file) ? fs.statSync(file).size : 0;
		st.pct = Math.min(99, Math.round((n / expect) * 100));
		save();
	}, 3000);
	try {
		await run('curl', ['-sfL', '--retry', '5', '-C', '-', '-o', file, url], { maxBuffer: 1e6 });
	} catch (e) {
		throw new Error(`download failed: ${url} (curl ${e.code})`);
	} finally {
		clearInterval(iv);
	}
}

/** Shapefile (PolyLine, Typ 3) streamend lesen → Segmente je 1°-Zelle, gepuffert auf die Platte schreiben */
async function buildOsm(shp, outDir) {
	fs.rmSync(outDir, { recursive: true, force: true });
	fs.mkdirSync(outDir, { recursive: true });
	const Q = 1e5, BUF = 2048;
	const bufs = new Map();
	const flush = (k, b) => fs.appendFileSync(path.join(outDir, k), Buffer.from(b.a.buffer, 0, b.n * 4));
	const add = (x1, y1, x2, y2) => {
		const q = [Math.round(x1 * Q), Math.round(y1 * Q), Math.round(x2 * Q), Math.round(y2 * Q)];
		for (let la = Math.floor(Math.min(y1, y2)); la <= Math.floor(Math.max(y1, y2)); la++)
			for (let lo = Math.floor(Math.min(x1, x2)); lo <= Math.floor(Math.max(x1, x2)); lo++) {
				const k = cellFile(la, Math.min(179, lo));
				let b = bufs.get(k);
				if (!b) bufs.set(k, (b = { a: new Int32Array(BUF), n: 0 }));
				b.a.set(q, b.n);
				b.n += 4;
				if (b.n === BUF) {
					flush(k, b);
					b.n = 0;
				}
			}
	};
	const size = fs.statSync(shp).size;
	const fd = fs.openSync(shp, 'r');
	let pos = 100, segs = 0, recs = 0;
	const hdr = Buffer.alloc(8);
	while (pos < size) {
		fs.readSync(fd, hdr, 0, 8, pos);
		const len = hdr.readInt32BE(4) * 2;
		const rec = Buffer.alloc(len);
		fs.readSync(fd, rec, 0, len, pos + 8);
		pos += 8 + len;
		if (rec.readInt32LE(0) !== 3) continue;
		const np = rec.readInt32LE(36), npts = rec.readInt32LE(40);
		const parts = [...Array(np)].map((_, i) => rec.readInt32LE(44 + 4 * i));
		const p0 = 44 + 4 * np;
		for (let k = 0; k < np; k++) {
			const a = parts[k], b = k + 1 < np ? parts[k + 1] : npts;
			for (let i = a + 1; i < b; i++) {
				add(rec.readDoubleLE(p0 + 16 * (i - 1)), rec.readDoubleLE(p0 + 16 * (i - 1) + 8), rec.readDoubleLE(p0 + 16 * i), rec.readDoubleLE(p0 + 16 * i + 8));
				segs++;
			}
		}
		if (++recs % 20000 === 0) {
			st.pct = Math.round((pos / size) * 100);
			save();
		}
	}
	fs.closeSync(fd);
	for (const [k, b] of bufs) if (b.n) flush(k, b);
	fs.writeFileSync(path.join(outDir, 'done'), String(segs));
	return segs;
}

const dirSize = (d) => fs.readdirSync(d).reduce((s, f) => s + fs.statSync(path.join(d, f)).size, 0);

try {
	fs.mkdirSync(DL, { recursive: true });
	save();
	// 1. Natural Earth
	step('ne');
	const feats = [];
	for (const u of SOURCES.ne.urls) {
		const f = path.join(DL, path.basename(u));
		await get(u, f, SOURCES.ne.bytes / 2);
		feats.push(...JSON.parse(fs.readFileSync(f, 'utf8')).features);
	}
	fs.writeFileSync(path.join(DIR, 'ne.json.tmp'), JSON.stringify(buildIndex(feats)));
	fs.renameSync(path.join(DIR, 'ne.json.tmp'), path.join(DIR, 'ne.json'));
	st.sources.ne = { at: Date.now(), bytes: fs.statSync(path.join(DIR, 'ne.json')).size };
	// 2. OSM-Küstenlinie
	step('osm-download');
	const zip = path.join(DL, 'coastlines-split-4326.zip');
	await get(SOURCES.osm.urls[0], zip, SOURCES.osm.bytes);
	step('osm-unzip');
	await run('unzip', ['-o', '-j', zip, 'coastlines-split-4326/lines.shp', '-d', DL]);
	step('osm-build');
	const segs = await buildOsm(path.join(DL, 'lines.shp'), path.join(DIR, 'osm.new'));
	fs.rmSync(path.join(DIR, 'osm'), { recursive: true, force: true });
	fs.renameSync(path.join(DIR, 'osm.new'), path.join(DIR, 'osm'));
	st.sources.osm = { at: Date.now(), bytes: dirSize(path.join(DIR, 'osm')), segments: segs };
	// 3. GEBCO
	step('gebco-download');
	const part = path.join(DL, 'gebco_2026.tif.part');
	await get(SOURCES.gebco.urls[0], part, SOURCES.gebco.bytes);
	step('gebco-check');
	const g = gebco(part); // Kopf lesbar und Stichprobe plausibel (Tiefsee vor Sizilien)?
	const z = g(36.0, 17.0);
	g.close();
	if (!(z < -1000)) throw new Error(`GEBCO check failed (depth ${z} m at 36N 17E)`);
	fs.renameSync(part, path.join(DIR, 'gebco.tif'));
	st.sources.gebco = { at: Date.now(), bytes: fs.statSync(path.join(DIR, 'gebco.tif')).size };
	// Aufräumen: Downloads weg (Platz), nur aufbereitete Daten bleiben
	fs.rmSync(DL, { recursive: true, force: true });
	Object.assign(st, { running: false, step: 'done', pct: 100, finished: Date.now() });
	save();
} catch (e) {
	Object.assign(st, { running: false, error: String(e.message ?? e), finished: Date.now() });
	save();
	process.exitCode = 1;
}
