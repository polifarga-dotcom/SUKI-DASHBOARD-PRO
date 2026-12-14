// Eigene Karten (MBTiles, Raster) in DATA/charts mit Unterordnern. Jede Datei wird ein Kartenlayer (Anbieter 'u_…').
import { DatabaseSync } from 'node:sqlite';
import { promises as fs, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

// Ordner-/Dateiname: Buchstaben, Ziffern, Leerzeichen, _ ( ) + , . ' -; nicht mit Punkt beginnend (kein .., keine versteckten Dateien)
const SEG = /^(?![.\s])[\p{L}\p{N} _()+,.'-]{1,120}$/u;
export const CHART_EXT = /\.mbtiles$/i;
/** werden per GDAL zu MBTiles umgewandelt (ZIP: alle KAP/TIFF/MBTiles darin) */
export const CONVERT_EXT = /\.(kap|tif|tiff|zip)$/i;
const RASTER_SRC = /\.(kap|tif|tiff)$/i;
/** beliebiger Dateiname → erlaubter Name ohne Endung */
export const cleanName = (s) => s.replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N} _()+,.'-]/gu, '_').replace(/^[.\s]+/, '').slice(0, 100) || 'chart';

/** relativer Pfad aus der App → bereinigt ('' = Wurzel) oder null bei unzulässigem Namen */
export function safeRel(rel) {
	const segs = String(rel ?? '').split('/').filter(Boolean);
	return segs.every((s) => SEG.test(s)) ? segs.join('/') : null;
}

const CT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
/** Bildformat aus den ersten Bytes (falls metadata.format fehlt) */
export function sniff(b) {
	if (!b || b.length < 12) return null;
	if (b[0] === 0x89 && b[1] === 0x50) return 'png';
	if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
	if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
	if (b[0] === 0x1f && b[1] === 0x8b) return 'pbf';
	return null;
}

/** Raster (KAP/GeoTIFF) → MBTiles mit Übersichtsstufen; Palettenbilder (KAP) werden zu RGBA */
export async function gdalToMbtiles(src, out, name) {
	const info = JSON.parse((await run('gdalinfo', ['-json', src], { maxBuffer: 64e6 })).stdout);
	const pal = !!info.bands?.[0]?.colorTable;
	const o = { timeout: 3 * 3600e3, maxBuffer: 16e6 };
	await run('nice', ['-n', '10', 'gdal_translate', '-q', '-of', 'MBTILES', ...(pal ? ['-expand', 'rgba'] : []), '-co', 'ZOOM_LEVEL_STRATEGY=UPPER', '-co', `NAME=${name}`, src, out], o);
	await run('nice', ['-n', '10', 'gdaladdo', '-q', '-r', 'average', out], o);
	// Zoomstufen nach gdaladdo in die Metadaten (GDAL lässt minzoom auf der höchsten Stufe)
	const db = new DatabaseSync(out);
	try {
		const z = db.prepare('SELECT min(zoom_level) a, max(zoom_level) b FROM tiles').get();
		if (z?.a == null) throw new Error('no tiles produced (chart outside the web map area?)');
		db.prepare("DELETE FROM metadata WHERE name IN ('minzoom','maxzoom')").run();
		db.prepare("INSERT INTO metadata VALUES ('minzoom', ?), ('maxzoom', ?)").run(String(z.a), String(z.b));
	} finally {
		db.close();
	}
}

export function chartStore(root, onChange = () => {}) {
	const open = new Map(); // rel → { db, stmt }
	let charts = new Map(); // id → chart
	let cm93Dirs = []; // CM93-Ordner (rel)

	function close(prefix) {
		for (const [rel, o] of open)
			if (rel === prefix || rel.startsWith(prefix + '/') || !prefix) {
				try { o.db.close(); } catch { /* schon zu */ }
				open.delete(rel);
			}
	}
	function handle(rel) {
		let o = open.get(rel);
		if (!o) {
			const db = new DatabaseSync(path.join(root, rel), { readOnly: true });
			o = { db, stmt: db.prepare('SELECT tile_data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?') };
			open.set(rel, o);
		}
		return o;
	}

	// rel → { key: Größe+Änderungszeit, c } – auch auf Platte, sonst liest der Pi nach jedem Neustart alle GB-Karten neu ein
	const DESC = path.join(root, '.describe.json');
	let described;
	try {
		described = new Map(Object.entries(JSON.parse(readFileSync(DESC, 'utf8'))));
	} catch {
		described = new Map();
	}
	let saveT = null;
	function describe(rel, size, mtime) {
		const key = `2:${size}:${mtime}`, hit = described.get(rel); // 2: Inhalts-ID
		if (hit?.key === key) return hit.c;
		close(rel); // Datei unter gleichem Namen ersetzt: nicht mehr die alte, noch offene lesen
		const c = describeNow(rel, size);
		described.set(rel, { key, c });
		saveT ??= setTimeout(() => {
			saveT = null;
			try {
				writeFileSync(DESC, JSON.stringify(Object.fromEntries(described)));
			} catch {}
		}, 2000);
		return c;
	}
	function describeNow(rel, size) {
		// früher: ID aus dem Pfad → beim Umbenennen/Verschieben war die Auswahl auf allen Geräten weg (legacy für die Umstellung in der App)
		const legacy = 'u_' + crypto.createHash('sha1').update(rel).digest('hex').slice(0, 12);
		const base = { id: legacy, legacy, rel, size, name: path.basename(rel).replace(CHART_EXT, ''), format: null, minzoom: 0, maxzoom: 18, bounds: null, error: null };
		try {
			const { db } = handle(rel);
			const md = Object.fromEntries(db.prepare('SELECT name, value FROM metadata').all().map((r) => [r.name, r.value]));
			const first = db.prepare('SELECT tile_data FROM tiles LIMIT 1').get()?.tile_data;
			let fmt = String(md.format ?? '').toLowerCase() || null;
			if (!fmt) fmt = sniff(first);
			// ID aus dem Inhalt (Größe, Metadaten, erste Kachel): bleibt beim Umbenennen und Verschieben gleich
			const h = crypto.createHash('sha1').update(`${size}\0${JSON.stringify(md)}\0`);
			if (first) h.update(first);
			base.id = 'u_' + h.digest('hex').slice(0, 12);
			// Zoomstufen aus den vorhandenen Kacheln – metadata.minzoom/maxzoom stimmt oft nicht (z. B. 15–16 bei Kacheln ab 10)
			const z = db.prepare('SELECT min(zoom_level) a, max(zoom_level) b FROM tiles').get();
			let minzoom = z?.a ?? parseInt(md.minzoom, 10), maxzoom = z?.b ?? parseInt(md.maxzoom, 10);
			if (!Number.isInteger(minzoom) || !Number.isInteger(maxzoom)) (minzoom = 0), (maxzoom = 18);
			const b = String(md.bounds ?? '').split(',').map(Number);
			// Mittelpunkt einer echten Kachel (bounds-Mitte liegt bei Küstenkarten oft im Landesinneren ohne Kacheln)
			const nz = db.prepare('SELECT count(*) n FROM tiles WHERE zoom_level=?').get(minzoom)?.n ?? 0;
			const mt = nz ? db.prepare('SELECT tile_column c, tile_row r FROM tiles WHERE zoom_level=? LIMIT 1 OFFSET ?').get(minzoom, nz >> 1) : null;
			const N = 2 ** minzoom;
			const center = mt ? [((mt.c + 0.5) / N) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * (N - 1 - mt.r + 0.5)) / N))) * 180) / Math.PI] : null;
			// Name = Dateiname (vom Nutzer umbenennbar); interner Name aus den Metadaten als Beschreibung
			const desc = [md.name && md.name !== base.name ? md.name : '', md.description || ''].filter(Boolean).join(' – ');
			Object.assign(base, { format: fmt, minzoom, maxzoom, center, bounds: b.length === 4 && b.every(Number.isFinite) ? b : null, attribution: md.attribution || '', description: desc });
			if (fmt === 'pbf' || fmt === 'mvt') base.error = 'Vector tiles (pbf) are not supported – use a raster MBTiles (png/jpg/webp).';
			else if (!CT[fmt]) base.error = `Unknown tile format “${fmt ?? '?'}”.`;
		} catch (e) {
			close(rel);
			base.error = 'Not a valid MBTiles file: ' + String(e.message ?? e).slice(0, 100);
		}
		return base;
	}

	/** Ordnerbaum lesen, Karten neu aufbauen → [{ path, dir, size, mtime, chart? }] */
	async function scan() {
		await fs.mkdir(root, { recursive: true });
		const tree = [], next = new Map(), cm93 = [];
		async function walk(rel) {
			const ents = await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
			for (const e of ents.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))) { // alphabetisch, Ordner und Dateien gemischt
				if (e.name.startsWith('.')) continue; // laufende Uploads
				const r = rel ? `${rel}/${e.name}` : e.name;
				const st = await fs.stat(path.join(root, r)).catch(() => null);
				if (!st) continue;
				if (e.isDirectory()) {
					// CM93-Ordner (tausende Zelldateien) nicht durchlaufen, sondern als eine Vektorkarte führen
					const kids = await fs.readdir(path.join(root, r)).catch(() => []);
					if (kids.some((n) => n.toLowerCase() === 'cm93obj.dic')) {
						tree.push({ path: r, dir: true, size: 0, mtime: st.mtimeMs, cm93: true });
						cm93.push(r);
						continue;
					}
					tree.push({ path: r, dir: true, size: 0, mtime: st.mtimeMs });
					await walk(r);
				} else {
					const item = { path: r, dir: false, size: st.size, mtime: st.mtimeMs };
					if (CHART_EXT.test(e.name)) {
						let c = describe(r, st.size, st.mtimeMs);
						if (next.has(c.id)) c = { ...c, id: c.legacy }; // identische Kopie an zweiter Stelle
						next.set(c.id, c);
						item.chart = { id: c.id, name: c.name, format: c.format, minzoom: c.minzoom, maxzoom: c.maxzoom, bounds: c.bounds, center: c.center, error: c.error };
					}
					tree.push(item);
				}
			}
		}
		await walk('');
		for (const rel of open.keys()) if (![...next.values()].some((c) => c.rel === rel)) close(rel);
		charts = next;
		cm93Dirs = cm93;
		return tree;
	}

	/** Karten als Anbieter für /api/providers und /tiles/t/{id}/… */
	const providers = () =>
		[...charts.values()]
			.filter((c) => !c.error)
			.map((c) => ({
				id: c.id,
				legacy: c.legacy,
				name: c.name,
				kind: 'overlay',
				type: 'user',
				mode: 'local',
				ext: c.format,
				maxNativeZoom: c.maxzoom,
				minNativeZoom: c.minzoom,
				prefetch: false,
				resolution: `z${c.minzoom}–${c.maxzoom}`,
				attribution: c.attribution || 'Own chart',
				info: `Own chart: charts/${c.rel}${c.description ? ' – ' + c.description : ''}`,
				bounds: c.bounds,
				center: c.center
			}));

	/** Kachel (XYZ) → { buf, ct } oder null; MBTiles speichert TMS-Zeilen (y von unten) */
	function tile(id, z, x, y) {
		const c = charts.get(id);
		if (!c || c.error || z < c.minzoom || z > c.maxzoom) return null;
		const row = handle(c.rel).stmt.get(z, x, 2 ** z - 1 - y);
		return row?.tile_data ? { buf: Buffer.from(row.tile_data), ct: CT[c.format] } : null;
	}

	const abs = (rel) => path.join(root, rel);
	/** Hat die Karte im Ausschnitt [W,S,O,N] überhaupt Kacheln? (Zoom z auf ihren Bereich begrenzt; bounds sind oft nur ein grobes Rechteck) */
	function hasTiles(id, bb, z) {
		const c = charts.get(id);
		if (!c || c.error) return false;
		try {
			const o = handle(c.rel);
			o.has ??= o.db.prepare('SELECT 1 FROM tiles WHERE zoom_level=? AND tile_column BETWEEN ? AND ? AND tile_row BETWEEN ? AND ? LIMIT 1');
			// lückenhafte Pyramiden (SAS.Planet): die App skaliert dann die nächstgröbere Kachel hoch → auch gröbere Stufen zählen
			for (let zz = Math.max(c.minzoom, Math.min(c.maxzoom, z)); zz >= c.minzoom; zz--) {
				const n = 2 ** zz;
				const tx = (lon) => Math.max(0, Math.min(n - 1, Math.floor(((lon + 180) / 360) * n)));
				const ty = (lat) => Math.max(0, Math.min(n - 1, Math.floor(((1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2) * n)));
				if (o.has.get(zz, tx(bb[0]), tx(bb[2]), n - 1 - ty(bb[1]), n - 1 - ty(bb[3]))) return true;
			}
			return false;
		} catch {
			return false;
		}
	}

	// ── Umwandlung: eine Datei nach der anderen (GDAL braucht viel CPU/RAM) ──
	const INBOX = path.join(root, '.incoming');
	const jobs = []; // { id, name, folder, dir, src, state: queued|converting|done|error, msg, t }
	let busy = false;
	/** Arbeitsordner für einen Upload, der umgewandelt wird */
	async function inbox() {
		const dir = path.join(INBOX, crypto.randomUUID());
		await fs.mkdir(dir, { recursive: true });
		return dir;
	}
	function enqueue(dir, src, folder) {
		jobs.push({ id: path.basename(dir), name: path.basename(src), folder, dir, src, state: 'queued', msg: '', t: Date.now() });
		pump();
	}
	async function convertTo(src, folderRel) {
		const name = cleanName(path.basename(src));
		const outRel = (folderRel ? folderRel + '/' : '') + name + '.mbtiles';
		const tmp = path.join(abs(folderRel), `.conv-${crypto.randomUUID()}.mbtiles`);
		await fs.mkdir(abs(folderRel), { recursive: true });
		try {
			await gdalToMbtiles(src, tmp, name);
			close(outRel);
			await fs.rename(tmp, abs(outRel));
		} finally {
			await fs.rm(tmp, { force: true });
		}
		return outRel;
	}
	async function walkFiles(dir) {
		const out = [];
		for (const e of await fs.readdir(dir, { withFileTypes: true, recursive: true })) if (e.isFile()) out.push(path.join(e.parentPath ?? e.path, e.name));
		return out;
	}
	async function runJob(j) {
		if (!/\.zip$/i.test(j.src)) return [await convertTo(j.src, j.folder)];
		// ZIP (z. B. NOAA BSB): alles in einen Unterordner mit dem ZIP-Namen
		const x = path.join(j.dir, 'x');
		await run('unzip', ['-qq', '-o', j.src, '-d', x], { timeout: 3600e3, maxBuffer: 16e6 });
		let sub = (j.folder ? j.folder + '/' : '') + cleanName(j.name);
		const all = await walkFiles(x);
		// CM93-Satz (erkennbar an CM93OBJ.DIC, oberste Ebene): Ordner unverändert übernehmen
		const dic = all.filter((f) => path.basename(f).toLowerCase() === 'cm93obj.dic').sort((a, b) => a.length - b.length)[0];
		if (dic) {
			if (await fs.stat(abs(sub)).catch(() => null)) throw new Error(`folder “${sub}” already exists – delete or rename it first`);
			j.msg = 'CM93';
			await fs.mkdir(path.dirname(abs(sub)), { recursive: true });
			await fs.rename(path.dirname(dic), abs(sub));
			return [sub];
		}
		const files = all.filter((f) => RASTER_SRC.test(f) || CHART_EXT.test(f));
		if (!files.length) throw new Error('no CM93 set, .kap, .tif or .mbtiles in the ZIP');
		if (files.length === 1) sub = j.folder; // nur eine Karte im ZIP: kein eigener Unterordner
		const done = [], errs = [];
		for (const f of files) {
			j.msg = `${done.length + errs.length + 1}/${files.length}: ${path.basename(f)}`;
			try {
				if (CHART_EXT.test(f)) {
					const rel = `${sub ? sub + '/' : ''}${cleanName(path.basename(f))}.mbtiles`;
					await fs.mkdir(path.dirname(abs(rel)), { recursive: true });
					close(rel);
					await fs.rename(f, abs(rel));
					done.push(rel);
				} else done.push(await convertTo(f, sub));
			} catch (e) {
				errs.push(`${path.basename(f)}: ${errText(e)}`);
			}
		}
		if (!done.length) throw new Error(errs.join('; '));
		j.msg = errs.length ? `${done.length} ok, failed: ${errs.join('; ')}` : '';
		return done;
	}
	const errText = (e) => String(e.stderr || e.message || e).replace(/\s+/g, ' ').trim().slice(0, 300);
	async function pump() {
		if (busy) return;
		const j = jobs.find((x) => x.state === 'queued');
		if (!j) return;
		busy = true;
		j.state = 'converting';
		try {
			const out = await runJob(j);
			j.state = 'done';
			j.out = out;
		} catch (e) {
			j.state = 'error';
			j.msg = errText(e);
		} finally {
			j.t = Date.now();
			await fs.rm(j.dir, { recursive: true, force: true });
			busy = false;
			await onChange();
			pump();
		}
	}
	/** laufende und kürzlich beendete Umwandlungen (Fehler 24 h, fertige 10 min) */
	const jobList = () =>
		jobs
			.filter((j) => j.state === 'queued' || j.state === 'converting' || Date.now() - j.t < (j.state === 'error' ? 864e5 : 6e5))
			.map(({ id, name, folder, state, msg, t }) => ({ id, name, folder, state, msg, t }));
	/** beim Start: abgebrochene Uploads/Umwandlungen wegräumen */
	async function cleanup() {
		await fs.rm(INBOX, { recursive: true, force: true });
		for (const f of await walkFiles(root).catch(() => [])) if (/^\.(conv|upload)-/.test(path.basename(f))) await fs.rm(f, { force: true });
	}
	return { scan, providers, tile, hasTiles, close, abs, root, inbox, enqueue, jobList, cleanup, cm93Dirs: () => cm93Dirs, get: (id) => charts.get(id) };
}
