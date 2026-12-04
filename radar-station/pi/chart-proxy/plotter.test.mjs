import { describe, it, expect } from 'vitest';
import { isLanIp, cleanPlotter, gpxName, parseDirs, url } from './plotter.mjs';

describe('plotter', () => {
	it('nur Bordnetz-IPs, saubere Ordner', () => {
		for (const ok of ['192.168.0.111', '10.0.0.5', '172.16.1.2']) expect(isLanIp(ok)).toBe(true);
		for (const bad of ['8.8.8.8', '172.32.0.1', '192.168.0.255', '192.168.0.0', 'localhost', '192.168.0.1:21', '999.1.1.1']) expect(isLanIp(bad)).toBe(false);
		expect(cleanPlotter({ ip: '192.168.0.111', dir: ' SD1/Routes/ ' })).toEqual({ ip: '192.168.0.111', dir: 'SD1/Routes' });
		expect(cleanPlotter({ ip: '', dir: '' })).toEqual({ ip: '', dir: '' });
		expect(cleanPlotter({ ip: '1.2.3.4', dir: '' })).toBe(null);
		expect(cleanPlotter({ ip: '192.168.0.111', dir: '../etc' })).toBe(null);
	});
	it('Dateiname, URL, LIST-Antwort', () => {
		expect(gpxName('Malta → Sizilien / Tag 2')).toBe('Malta _ Sizilien _ Tag 2.gpx');
		expect(url('192.168.0.111', 'SD 1/a b.gpx')).toBe('ftp://192.168.0.111/SD%201/a%20b.gpx');
		expect(url('192.168.0.111', '', true)).toBe('ftp://192.168.0.111/');
		const unix = 'drwxr-xr-x 1 user group 0 Jan 1 00:00 SD1\r\n-rw-r--r-- 1 user group 12 Jan 1 00:00 x.txt\r\ndrwxr-xr-x 1 user group 0 Jan 1 00:00 SD Card 2\r\n';
		expect(parseDirs(unix)).toEqual(['SD1', 'SD Card 2']);
		expect(parseDirs('01-01-24  10:00AM       <DIR>          SD1\r\n')).toEqual(['SD1']);
	});
});
