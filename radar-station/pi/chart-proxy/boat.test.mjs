import { describe, it, expect } from 'vitest';
import { cleanBoat, validPolar, BOAT_DEF } from './boat.mjs';

describe('boat', () => {
	it('übernimmt gültige Werte, verwirft ungültige', () => {
		const b = cleanBoat({ name: ' Blue Sky ', mmsi: '211000001', callsign: 'db1ab', loa: '14.3', beam: 8.2, airDraft: '23.5', hull: 'tri', hosts: { opencpn: '192.168.0.99', starlink: 'dish.local:9201', cortex: '10.0.0.7' } });
		expect(b.pis).toEqual([{ name: 'OpenCPN Pi', host: '192.168.0.99', user: 'admin' }]); // alte Form wird übernommen
		expect(b).toMatchObject({ name: 'Blue Sky', mmsi: '211000001', callsign: 'DB1AB', loa: 14.3, beam: 8.2, airDraft: 23.5, hull: 'tri', hosts: { starlink: 'dish.local:9201', cortex: '10.0.0.7' } });
		const bad = cleanBoat({ name: '<script>', mmsi: '123', callsign: 'a b', loa: 500, airDraft: 200, hull: 'raft', pis: [{ name: 'X', host: 'x; rm -rf /' }, { host: '-oProxy' }] }, b);
		expect(bad.pis).toEqual([]);
		delete bad.pis;
		delete b.pis;
		expect(bad).toEqual(b);
		expect(cleanBoat(null)).toEqual(BOAT_DEF);
	});
	it('Polare erkennen', () => {
		expect(validPolar('twa/tws\t6\t8\n6\t52\t5.1\t150\t4.2')).toBe(true);
		expect(validPolar('hello')).toBe(false);
	});
});
