import { describe, it, expect } from 'vitest';
import { fusionCmd, fusionState } from './fusion.mjs';

const V = (value) => ({ value, timestamp: '2026-12-07T20:00:00.000Z' });

describe('fusion', () => {
	it('lässt nur bekannte Befehle mit gültigen Werten durch', () => {
		expect(fusionCmd({ cmd: 'volume', zone: 'zone2', value: 12 })).toEqual({ path: 'entertainment.device.fusion1.output.zone2.volume.master', value: 12 });
		expect(fusionCmd({ cmd: 'power', value: false })).toEqual({ path: 'entertainment.device.fusion1.state', value: 'off' });
		expect(fusionCmd({ cmd: 'next' })?.path).toBe('entertainment.device.fusion1.next');
		expect(fusionCmd({ cmd: 'volume', value: 25 })).toBeNull();
		expect(fusionCmd({ cmd: 'volume', value: 3.5 })).toBeNull();
		expect(fusionCmd({ cmd: 'volume', zone: '../x', value: 3 })).toBeNull();
		expect(fusionCmd({ cmd: 'source', value: 'x' })).toBeNull();
		expect(fusionCmd({ cmd: 'outputAlarms', value: true })).toBeNull();
		expect(fusionCmd(null)).toBeNull();
	});
	it('liest Quelle, Titel und Zonen aus dem SignalK-Baum', () => {
		const s = fusionState({
			state: V('on'),
			output: { zone1: { source: V('entertainment.device.fusion1.avsource.source2'), volume: { master: V(10) }, isMuted: V(false), name: V('Salon') } },
			avsource: { source0: { name: V('AM') }, source2: { name: V('Bluetooth'), playbackState: V('Playing'), track: { name: V('Song'), artistName: V('Band') } } }
		});
		expect(s?.on).toBe(true);
		expect(s?.source).toBe(2);
		expect(s?.sources).toEqual([{ id: 0, name: 'AM' }, { id: 2, name: 'Bluetooth' }]);
		expect(s?.track?.artist).toBe('Band');
		expect(s?.zones).toEqual([{ id: 'zone1', name: 'Salon', vol: 10, muted: false }]);
		expect(fusionState({ outputAlarms: V(false) })).toBeNull();
	});
});
