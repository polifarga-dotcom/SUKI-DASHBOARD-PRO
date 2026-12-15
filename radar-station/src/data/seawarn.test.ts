import { describe, it, expect } from 'vitest';
import { preamble } from './seawarn.svelte';

describe('preamble', () => {
	const area = { text: '', bft: 8, nm: 36, near: true };
	it('Kopf bis zum ersten Gebiet', () => {
		const p = { src: '', head: 'HEAD', text: 'ISSUER\nNR 1\nSYNOPSIS\nBOOT\nNORTH 8\nKITHIRA SEA\nN 7', areas: [{ ...area, area: 'BOOT' }, { ...area, area: 'KITHIRA SEA' }] };
		expect(preamble(p)).toBe('ISSUER\nNR 1\nSYNOPSIS');
	});
	it('ohne erkennbares Gebiet die Kopfzeile', () => {
		expect(preamble({ src: '', head: 'HEAD', text: 'X\nY', areas: [{ ...area, area: 'Z' }] })).toBe('HEAD');
	});
});
