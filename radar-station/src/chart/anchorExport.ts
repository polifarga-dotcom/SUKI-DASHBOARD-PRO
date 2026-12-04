// Export der eigenen Ankerplätze (GPX/CSV) und Visitenkarte (vCard für den QR-Code)
import type { OwnAnch } from './anchorages.svelte';
import type { Visit } from './anchorlog.svelte';

const xml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
const csv = (v: unknown) => (v == null ? '' : /[",;\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const day = (t?: number) => (t ? new Date(t).toISOString().slice(0, 10) : '');

function info(a: OwnAnch, vs: Visit[]) {
	const mine = vs.filter((v) => v.anch === a.id).sort((x, y) => y.from - x.from);
	return { n: mine.length, last: mine[0]?.from, boats: new Set(mine.flatMap((v) => v.boats.map((b) => b.nm || b.m))).size };
}

export function anchGpx(list: OwnAnch[], vs: Visit[]) {
	const wpts = list.map((a) => {
		const i = info(a, vs);
		const desc = [a.rating ? `${a.rating}/5` : '', a.depth != null ? `${a.depth} m` : '', a.bottom, i.n ? `${i.n} visits, last ${day(i.last)}` : '', a.note].filter(Boolean).join(' · ');
		return `  <wpt lat="${a.lat.toFixed(6)}" lon="${a.lon.toFixed(6)}"><name>${xml(a.name || 'Anchorage')}</name>${desc ? `<desc>${xml(desc)}</desc>` : ''}<sym>Anchor</sym></wpt>`;
	});
	return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Radar Station" xmlns="http://www.topografix.com/GPX/1/1">\n${wpts.join('\n')}\n</gpx>\n`;
}

export function anchCsv(list: OwnAnch[], vs: Visit[]) {
	const rows = [['name', 'lat', 'lon', 'rating', 'depth_m', 'bottom', 'shelter', 'visits', 'last_visit', 'boats', 'note']];
	for (const a of list) {
		const i = info(a, vs);
		rows.push([a.name, a.lat.toFixed(6), a.lon.toFixed(6), a.rating ?? '', a.depth ?? '', a.bottom, a.shelter.join(' '), i.n, day(i.last), i.boats, a.note].map(String));
	}
	return rows.map((r) => r.map(csv).join(',')).join('\n') + '\n';
}

export function vcard(c: { name: string; crew: string; phone: string; email: string; web: string }, mmsi: string) {
	const esc = (s: string) => s.replace(/[\\;,]/g, (x) => '\\' + x).replace(/\n/g, '\\n');
	return [
		'BEGIN:VCARD',
		'VERSION:3.0',
		`FN:${esc(c.crew || c.name)}`,
		`ORG:${esc('SY ' + c.name)}`,
		c.phone && `TEL:${esc(c.phone)}`,
		c.email && `EMAIL:${esc(c.email)}`,
		c.web && `URL:${esc(c.web)}`,
		mmsi && `NOTE:MMSI ${esc(mmsi)}`,
		'END:VCARD'
	]
		.filter(Boolean)
		.join('\r\n');
}

export function download(text: string, name: string, mime: string) {
	const url = URL.createObjectURL(new Blob([text], { type: mime }));
	Object.assign(document.createElement('a'), { href: url, download: name }).click();
	setTimeout(() => URL.revokeObjectURL(url), 10e3);
}
