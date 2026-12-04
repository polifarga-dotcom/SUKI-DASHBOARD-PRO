import { describe, it, expect } from 'vitest';
import { anchGpx, anchCsv, vcard } from './anchorExport';

const a = { id: '1', lat: 36.5, lon: 14.25, name: 'Cala <A> & "B"', note: 'sand, good', bottom: 'Sand', depth: 5, shelter: ['N', 'NE'], rating: 4, t: 0 };
const v = [{ id: 'v', anch: '1', from: Date.parse('2026-12-01T10:00Z'), to: null, lat: 0, lon: 0, rad: 50, depth: 5, boats: [{ m: '1', nm: 'X', ty: '', len: null, cs: '', from: 0, to: 0 }], met: [] }];

describe('anchorExport', () => {
	it('GPX escaped, CSV quoted, vCard', () => {
		const g = anchGpx([a], v);
		expect(g).toContain('<name>Cala &lt;A&gt; &amp; &quot;B&quot;</name>');
		expect(g).toContain('1 visits, last 2026-12-01');
		const c = anchCsv([a], v).split('\n');
		expect(c[1]).toBe('"Cala <A> & ""B""",36.500000,14.250000,4,5,Sand,N NE,1,2026-12-01,1,"sand, good"');
		const vc = vcard({ name: 'SUKI', crew: 'Anna; Ben', phone: '+49 1', email: '', web: '' }, '211000000');
		expect(vc).toContain('FN:Anna\\; Ben');
		expect(vc).not.toContain('EMAIL');
		expect(vc).toContain('NOTE:MMSI 211000000');
	});
});
