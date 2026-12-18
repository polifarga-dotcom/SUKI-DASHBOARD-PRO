// Komplett-Sicherung der Bord-Daten als eine gzip-JSON-Datei (Knopf in Setup → System), zum Ablegen in einem Cloud-Speicher.
// Ausschlussliste statt Einschlussliste: jede neue Datei in den Datenordnern kommt automatisch mit.
// Ausgeschlossen sind nur Caches/Downloads (wiederbeschaffbar), Temp-Reste und Geheimnisse (Schlüssel, Token, WLAN).
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);
export const APP = 'suki-radar-backup';
export const MAX_FILE = 20e6; // größere Einzeldateien werden übersprungen und im Ergebnis genannt
const JUNK = /(\.tmp|\.bak[^/]*|\.migrated)$/;

/**
 * Datenordner: name → { dir, skip } (skip = Namen im obersten Ordner, die nicht gesichert und nie überschrieben werden)
 * @param {string} data chart-proxy-Daten, @param {string} espDash Node-RED-Daten
 */
export const backupRoots = (data, espDash) => ({
	data: {
		dir: data,
		// Karten, Küsten-/Korallen-/Ankerplatz-Caches, PredictWind-Spiegel vom Mac, Wetter-Cache, eigene Sicherungen, Geheimnisse
		skip: ['charts', 'coast', 'coastdata', 'coast-ne10.json', 'coral', 'anchorages', 'pw', 'wx', 'backups', '.restore', 'keys.json', 'sk-token.json', 'ais-feed.json']
	},
	'esp-dash': { dir: espDash, skip: ['wifi.json', 'fw'] } // WLAN-Zugangsdaten, Firmware-Dateien
});

const allowed = (root, rel) => {
	const top = rel.split('/')[0];
	return !root.skip.includes(top) && !JUNK.test(rel) && !rel.split('/').some((p) => p === '..' || p === '' || p === '.');
};

async function walk(dir, rel = '') {
	const out = [];
	for (const e of await fs.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => [])) {
		const r = rel ? `${rel}/${e.name}` : e.name;
		if (e.isDirectory()) out.push(...(await walk(dir, r)));
		else if (e.isFile()) out.push(r);
	}
	return out;
}

/** alle gesicherten Dateien einsammeln; client = Browser-Einstellungen des Geräts, das die Sicherung anlegt */
export async function createBackup(roots, client = {}, now = Date.now()) {
	const files = [], skipped = [];
	for (const [name, root] of Object.entries(roots)) {
		for (const rel of await walk(root.dir)) {
			if (!allowed(root, rel)) continue;
			const buf = await fs.readFile(path.join(root.dir, rel)).catch(() => null);
			if (!buf) continue;
			if (buf.length > MAX_FILE) skipped.push(`${name}/${rel}`);
			else files.push({ root: name, path: rel, b64: buf.toString('base64') });
		}
	}
	const gz = await gzip(Buffer.from(JSON.stringify({ app: APP, v: 1, created: now, client, skipped, files })));
	return { gz, count: files.length, skipped };
}

/** Sicherung prüfen; wirft bei fremder oder kaputter Datei. Liefert nur zulässige Einträge. */
export async function readBackup(buf, roots) {
	let j;
	try {
		j = JSON.parse((await gunzip(buf)).toString('utf8'));
	} catch {
		throw new Error('not a backup file');
	}
	if (j?.app !== APP || j.v !== 1 || !Array.isArray(j.files)) throw new Error('not a backup file');
	const files = j.files.filter((f) => typeof f?.path === 'string' && typeof f.b64 === 'string' && roots[f.root] && allowed(roots[f.root], f.path));
	return { created: j.created, client: j.client && typeof j.client === 'object' ? j.client : {}, files };
}

/** Dateien in den Zwischenordner legen; übernommen werden sie beim nächsten Start (applyStaged), bevor irgendwer sie liest */
export async function stageRestore(files, stageDir) {
	await fs.rm(stageDir, { recursive: true, force: true });
	for (const f of files) {
		const p = path.join(stageDir, f.root, f.path);
		await fs.mkdir(path.dirname(p), { recursive: true });
		await fs.writeFile(p, Buffer.from(f.b64, 'base64'));
	}
}

/** beim Start: Zwischenordner an die Zielorte verschieben (vorhandene Dateien werden ersetzt, andere bleiben); → betroffene Ordner-Namen */
export async function applyStaged(stageDir, roots) {
	const touched = new Set();
	for (const [name, root] of Object.entries(roots)) {
		for (const rel of await walk(path.join(stageDir, name))) {
			if (!allowed(root, rel)) continue;
			const dst = path.join(root.dir, rel);
			await fs.mkdir(path.dirname(dst), { recursive: true });
			await fs.copyFile(path.join(stageDir, name, rel), `${dst}.restore.tmp`);
			await fs.rename(`${dst}.restore.tmp`, dst);
			touched.add(name);
		}
	}
	await fs.rm(stageDir, { recursive: true, force: true });
	return [...touched];
}
