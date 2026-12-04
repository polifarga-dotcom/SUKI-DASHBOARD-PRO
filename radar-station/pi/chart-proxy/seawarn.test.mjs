import { describe, it, expect } from 'vitest';
import { parseBulletins, forPosition, metareaFor } from './seawarn.mjs';

const c = (a) => Object.fromEntries(a.map((l, i) => [String(i + 1), l]));
const j = {
	bulletin: [
		{ label: 'EAST / HIGH SEAS WARNING', content: c(['WWME22 LGAT 031330', 'GALE WARNING ON METAREA 3', 'HNMS', 'WARNING NR 519 - THURSDAY', 'GENERAL SYNOPSIS 03-12-26/09 UTC', 'LOW 1015 OVER TAURUS', 'MELITA', 'CONTINUING AT LEAST TO 04/04 UTC', 'NORTH 7 OR 8', 'WEST KRITIKO', 'EAST OF 23.20', 'NORTHWEST 8']) },
		{ label: 'WEST / HIGH SEAS FORECAST', content: c(['FQMQ54 LFPW', 'Weather bulletin on METAREA 3', 'METEO-FRANCE', 'Part 1 : Gale warning nr 12.', 'LION, PROVENCE.', 'Northwest 8 to 9 until 05 at 12 UTC.', 'Part 2 : General synopsis']) },
		{ label: 'EAST / HIGH SEAS FORECAST', content: c(['FQME26', 'X', 'Y', 'Part 1 : NO WARNING.', 'Part 2 : synopsis', 'MELITA', 'NORTH 8']) }
	]
};

describe('seawarn', () => {
	it('Gebietswarnungen mit Windstärke und Nähe zum Boot', () => {
		const p = forPosition(parseBulletins(j), 35.9, 14.5); // Malta
		expect(p).toHaveLength(2);
		const [gr, fr] = p;
		expect(gr.areas.map((a) => a.area)).toEqual(['MELITA', 'WEST KRITIKO']); // TAURUS aus der Wetterlage fällt weg
		expect(gr.areas[0]).toMatchObject({ bft: 8, near: true, nm: 0 });
		expect(gr.areas[1].near).toBe(false);
		expect(fr.areas.map((a) => [a.area, a.bft])).toEqual([['LION', 9], ['PROVENCE', 9]]);
	});
	it('METAREA je Position', () => {
		expect(metareaFor(38, 13)).toBe(3);
		expect(metareaFor(15, -61)).toBe(4);
		expect(metareaFor(-30, 0)).toBe(null);
	});
});
