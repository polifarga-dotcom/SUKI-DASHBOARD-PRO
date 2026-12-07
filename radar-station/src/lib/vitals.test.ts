import { describe, it, expect } from 'vitest';
import { piIssues, type Vitals } from './vitals';

const ok: Vitals = { tempC: 45, load1: 0.5, load5: 0.6, cpus: 4, memPct: 20, diskPct: 50, diskFreeGB: 100, uptimeS: 1000, throttled: 0x50000 };
const lim = { tempC: 75, memPct: 90, diskPct: 90, loadPerCpu: 1 };
describe('piIssues', () => {
	it('nur frühere Unterspannung (seit Start) ist kein aktuelles Problem', () => expect(piIssues(ok, lim)).toEqual([]));
	it('meldet Drosselung, Hitze, Speicher, Platte und Last', () => {
		expect(piIssues({ ...ok, throttled: 0x5000f, tempC: 81, memPct: 95, diskPct: 92, load5: 4.5 }, lim)).toEqual(['undervolt', 'throttled', 'templimit', 'hot', 'mem', 'disk', 'load']);
	});
});
