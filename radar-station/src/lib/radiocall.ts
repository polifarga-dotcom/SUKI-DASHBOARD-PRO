// UKW-Anruf an ein Ziel nach Standard-Funkverfahren (immer Englisch, wie international üblich).
// Gerufene Station 3×, „this is“, eigener Name 3×; ohne Namen (ARPA) wird das Schiff über Position/Kurs beschrieben.
const R2D = 180 / Math.PI;
const KN = 1852 / 3600;
const PHON: Record<string, string> = {
	A: 'Alfa', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel', I: 'India', J: 'Juliett',
	K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar', P: 'Papa', Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango',
	U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu',
	'0': 'Zero', '1': 'One', '2': 'Two', '3': 'Tree', '4': 'Fower', '5': 'Fife', '6': 'Six', '7': 'Seven', '8': 'Eight', '9': 'Niner'
};

/** Buchstabieren nach ITU (Ziffern in Seefunk-Aussprache) */
export const spell = (s: string) => [...s.toUpperCase()].map((c) => PHON[c]).filter(Boolean).join(' ');

const deg = (rad: number) => `${String(Math.round((((rad * R2D) % 360) + 360) % 360) % 360).padStart(3, '0')} degrees`;
/** sprechbar: „36 degrees 27.5 minutes North“ */
const ll = (v: number, w: number, pos: string, neg: string) => {
	const a = Math.abs(v);
	let d = Math.floor(a), m = Math.round((a - d) * 600) / 10;
	if (m >= 60) (d += 1), (m = 0);
	return `${String(d).padStart(w, '0')} degrees ${m.toFixed(1)} minutes ${v >= 0 ? pos : neg}`;
};
const ok = (x: number | null | undefined): x is number => x != null && isFinite(x);

export interface CallTarget {
	name?: string;
	callsign?: string;
	mmsi?: string;
	pos?: { lat: number; lon: number } | null;
	cog?: number | null; // rad
	sog?: number | null; // m/s
	range?: number | null; // m, von uns
	bearing?: number | null; // rad, von uns zum Ziel
}

/** liefert die Zeilen des Funkspruchs */
export function radioCall(tg: CallTarget, ownName: string, ownMmsi?: string): string[] {
	const me = (ownName || 'this vessel').toUpperCase();
	const nm = tg.name?.trim().toUpperCase();
	const where = [
		tg.pos ? `in position ${ll(tg.pos.lat, 2, 'North', 'South')}, ${ll(tg.pos.lon, 3, 'East', 'West')}` : '',
		ok(tg.cog) && ok(tg.sog) && tg.sog > 0.3 ? `course ${deg(tg.cog)}, speed ${(tg.sog / KN).toFixed(1)} knots` : ''
	].filter(Boolean).join(', ');
	const out: string[] = [];
	if (nm) out.push(`${nm}, ${nm}, ${nm}`);
	else out.push(`Vessel ${where || 'near my position'}`);
	const cs = tg.callsign?.trim();
	// „DATAHUB“ ist Platzhalter mancher AIS-Geräte, kein echtes Rufzeichen
	if (cs && !/^datahub$/i.test(cs)) out.push(`Call sign ${spell(cs)}`);
	out.push(`This is ${me}, ${me}, ${me}`);
	if (ownMmsi) out.push(`MMSI ${[...ownMmsi].join(' ')}`);
	if (nm && where) out.push(`You are ${where}.`);
	if (ok(tg.range) && ok(tg.bearing)) out.push(`I am ${(tg.range / 1852).toFixed(1)} nautical miles, bearing ${deg(tg.bearing + Math.PI)} from you.`);
	out.push('Over.');
	return out;
}
