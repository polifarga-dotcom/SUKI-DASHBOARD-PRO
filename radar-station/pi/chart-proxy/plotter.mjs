// Routen als GPX per FTP auf die SD-Karte des Plotters (B&G/Navico). Laut Seglerberichten: Port 21, anonym,
// SD-Schächte als Ordner im FTP-Wurzelverzeichnis. Nicht offiziell dokumentiert – am echten Zeus noch ungetestet.
// Am Plotter muss die Datei danach unter Dateien → Importieren übernommen werden.
import { execFile } from 'node:child_process';

/** nur private IPv4-Adressen im Bordnetz (der Pi soll keine FTP-Verbindungen ins Internet aufbauen) */
export function isLanIp(ip) {
	const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip ?? '');
	if (!m) return false;
	const [a, b, c, d] = m.slice(1).map(Number);
	if ([a, b, c, d].some((x) => x > 255) || d === 0 || d === 255) return false;
	return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

const SEG = /^[\p{L}\p{N} _()+,.'-]{1,80}$/u;
/** Zielordner auf dem Plotter, z. B. „SD1“ oder „SD1/Routes“; '' = erster Ordner, den der Plotter auflistet */
export const cleanDir = (d) => {
	const segs = String(d ?? '').trim().split('/').filter(Boolean);
	return segs.every((s) => SEG.test(s) && !s.startsWith('.')) ? segs.join('/') : null;
};

export function cleanPlotter(c) {
	const ip = String(c?.ip ?? '').trim();
	const dir = cleanDir(c?.dir);
	if ((ip && !isLanIp(ip)) || dir == null) return null;
	return { ip, dir };
}

/** Dateiname aus dem Routennamen (Plotter zeigen ihn in der Dateiliste) */
export const gpxName = (name) => (String(name ?? '').replace(/[^\p{L}\p{N} _()+,-]/gu, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'route') + '.gpx';

/** Ordner aus einer FTP-LIST-Antwort (Unix-Format „drwxr-xr-x … Name“; DOS-Format „… <DIR> Name“) */
export function parseDirs(list) {
	const out = [];
	for (const l of String(list).split(/\r?\n/)) {
		let m = /^d\S{9}\s+(?:\S+\s+){7}(.+)$/.exec(l);
		if (!m) m = /<DIR>\s+(.+)$/i.exec(l);
		if (m && m[1] !== '.' && m[1] !== '..') out.push(m[1].trim());
	}
	return out;
}

/** FTP-URL; Ordner enden mit „/“ (curl listet sie dann auf) */
export const url = (ip, rel, dir = false) => {
	const p = rel.split('/').filter(Boolean).map(encodeURIComponent).join('/');
	return `ftp://${ip}/${p}${dir && p ? '/' : ''}`;
};

function curl(args, input) {
	return new Promise((resolve, reject) => {
		const p = execFile('curl', ['-sS', '--connect-timeout', '5', '--max-time', '30', '--user', 'anonymous:', ...args], { timeout: 40000, maxBuffer: 1e6 }, (err, out, e) =>
			err ? reject(new Error((e || err.message).trim().replace(/^curl: \(\d+\)\s*/, '') || 'FTP failed')) : resolve(out)
		);
		if (input != null) p.stdin.end(input);
	});
}

/** Ordner im FTP-Wurzelverzeichnis des Plotters (Verbindungstest) */
export const listDirs = async (ip) => parseDirs(await curl([url(ip, '', true)]));

/** GPX hochladen; liefert den tatsächlich benutzten Zielpfad */
export async function sendGpx(cfg, file, gpx) {
	if (!isLanIp(cfg?.ip)) throw new Error('no plotter IP set');
	let dir = cfg.dir;
	if (!dir) {
		dir = (await listDirs(cfg.ip))[0];
		if (!dir) throw new Error('the plotter lists no folder (is an SD card inserted?)');
	}
	await curl(['-T', '-', url(cfg.ip, `${dir}/${file}`)], gpx);
	return `${dir}/${file}`;
}
