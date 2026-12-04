// Obergrenze für den Kachel-Speicher auf dem Pi: am längsten nicht mehr angesehene Kacheln zuerst löschen.
import { promises as fs } from 'node:fs';
import path from 'node:path';

/** Welche Dateien weg müssen, damit der Speicher unter 90 % der Grenze fällt (älteste Zugriffe zuerst). */
export function pickEvictions(files, maxBytes) {
	let total = files.reduce((s, f) => s + f.size, 0);
	if (total <= maxBytes) return [];
	const out = [];
	for (const f of [...files].sort((a, b) => a.atime - b.atime)) {
		if (total <= maxBytes * 0.9) break;
		out.push(f.path);
		total -= f.size;
	}
	return out;
}

async function list(dir, out = []) {
	let ents;
	try {
		ents = await fs.readdir(dir, { withFileTypes: true });
	} catch {
		return out;
	}
	for (const e of ents) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) await list(p, out);
		else {
			const st = await fs.stat(p).catch(() => null);
			if (st) out.push({ path: p, size: st.size, atime: st.atimeMs });
		}
	}
	return out;
}

/** Durchläuft den Cache und löscht bis unter die Grenze; liefert die Anzahl gelöschter Kacheln. */
export async function enforceLimit(dir, maxBytes) {
	const del = pickEvictions(await list(dir), maxBytes);
	for (const p of del) await fs.unlink(p).catch(() => {});
	return del.length;
}
