import { describe, it, expect } from 'vitest';
import { parseVitals, VITALS_CMD } from './vitals.mjs';

describe('vitals', () => {
	it('liest die Ausgabe des Vitalwerte-Befehls', () => {
		const out = [
			'T 41381',
			'L 0.52 0.40 0.31 2/412 12345',
			'U 345600.12 1300000.00',
			'N 4',
			'M Mem: 8000000000 3000000000 1000000000 50000000 4000000000 5000000000',
			'D /dev/nvme0n1p2 234000000000 131000000000 98000000000 58% /',
			'H throttled=0x50000',
			'V EXT5V_V volt(24)=5.06386000V',
			'F 2'
		].join('\n');
		expect(parseVitals(out)).toEqual({ tempC: 41.4, load1: 0.52, load5: 0.4, cpus: 4, memPct: 38, diskPct: 56, diskFreeGB: 98, uptimeS: 345600, throttled: 0x50000, volt5v: 5.06386, failed: 2 });
	});
	it('fehlende Werte (kein vcgencmd, kein Sensor) bleiben null', () => {
		expect(parseVitals('T\nH\nN 4\nV\nF')).toMatchObject({ tempC: null, throttled: null, cpus: 4, memPct: null, volt5v: null, failed: null });
	});
	it('Befehl passt in eine authorized_keys-Zeile', () => {
		expect(VITALS_CMD).not.toContain('"');
	});
});
