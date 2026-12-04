import { describe, it, expect } from 'vitest';
import { radioCall, spell } from './radiocall';

describe('radioCall', () => {
	it('buchstabiert Rufzeichen nach ITU', () => {
		expect(spell('db9x')).toBe('Delta Bravo Niner X-ray');
	});
	it('AIS-Ziel mit Name, Rufzeichen und Lage', () => {
		const l = radioCall({ name: 'Blue Horizon', callsign: 'MB3', pos: { lat: 36.5, lon: -14.999999 }, cog: Math.PI / 2, sog: 3.0866, range: 1852 * 1.24, bearing: Math.PI / 4 }, 'Suki', '211234567');
		expect(l[0]).toBe('BLUE HORIZON, BLUE HORIZON, BLUE HORIZON');
		expect(l[1]).toBe('Call sign Mike Bravo Tree');
		expect(l[2]).toBe('This is SUKI, SUKI, SUKI');
		expect(l[3]).toBe('MMSI 2 1 1 2 3 4 5 6 7');
		expect(l[4]).toBe('You are in position 36 degrees 30.0 minutes North, 015 degrees 0.0 minutes West, course 090 degrees, speed 6.0 knots.');
		expect(l[5]).toBe('I am 1.2 nautical miles, bearing 225 degrees from you.');
		expect(l.at(-1)).toBe('Over.');
	});
	it('Platzhalter-Rufzeichen DATAHUB weglassen', () => {
		expect(radioCall({ name: 'X', callsign: 'DataHub' }, 'SUKI')[1]).toBe('This is SUKI, SUKI, SUKI');
	});
	it('ARPA ohne Namen: Schiff über Position beschreiben', () => {
		const l = radioCall({ pos: { lat: 0, lon: 0 }, sog: 0 }, 'Suki');
		expect(l[0]).toBe('Vessel in position 00 degrees 0.0 minutes North, 000 degrees 0.0 minutes East');
		expect(l[1]).toBe('This is SUKI, SUKI, SUKI');
	});
});
