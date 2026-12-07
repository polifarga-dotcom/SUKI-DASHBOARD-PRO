// Fusion-Radio über das SignalK-Plugin signalk-fusion-stereo: Zustand aus dem SignalK-Baum lesen,
// App-Befehle in SignalK-PUTs übersetzen. Nur die Befehle dieser Liste gehen auf den NMEA-2000-Bus.
export const FUSION = 'entertainment.device.fusion1';
const ZONES = ['zone1', 'zone2', 'zone3', 'zone4'];

/** App-Befehl → { path, value } für den PUT, null bei allem anderen */
export function fusionCmd(c) {
	const z = c?.zone ?? 'zone1';
	if (!ZONES.includes(z)) return null;
	switch (c?.cmd) {
		case 'power':
			return typeof c.value === 'boolean' ? { path: `${FUSION}.state`, value: c.value ? 'on' : 'off' } : null;
		case 'playPause':
		case 'next':
		case 'prev':
			return { path: `${FUSION}.${c.cmd}`, value: true };
		case 'volume':
			return Number.isInteger(c.value) && c.value >= 0 && c.value <= 24 ? { path: `${FUSION}.output.${z}.volume.master`, value: c.value } : null;
		case 'mute': // das Plugin schaltet alle Zonen stumm
			return typeof c.value === 'boolean' ? { path: `${FUSION}.output.zone1.isMuted`, value: c.value } : null;
		case 'source':
			return Number.isInteger(c.value) && c.value >= 0 && c.value <= 15 ? { path: `${FUSION}.output.zone1.source`, value: c.value } : null;
	}
	return null;
}

const v = (o) => o?.value ?? null;
const num = (id) => Number(String(id).replace(/^.*source/, ''));

/** SignalK-Baum unter entertainment.device.fusion1 → kompakter Zustand für die App (null ohne Radio) */
export function fusionState(t) {
	if (!t || !t.state) return null;
	const cur = v(t.output?.zone1?.source); // 'entertainment.device.fusion1.avsource.source3'
	const key = cur ? String(cur).split('.').pop() : null;
	const s = key ? t.avsource?.[key] : null;
	const tr = s?.track;
	return {
		on: v(t.state) === 'on',
		t: Date.parse(t.state.timestamp) || null,
		source: key ? num(key) : null,
		sources: Object.entries(t.avsource ?? {})
			.filter(([id]) => /^source\d+$/.test(id))
			.map(([id, x]) => ({ id: num(id), name: v(x.name) ?? id }))
			.sort((a, b) => a.id - b.id),
		playing: v(s?.playbackState),
		track: tr ? { name: v(tr.name), artist: v(tr.artistName), album: v(tr.albumName), elapsed: v(tr.elapsedTime), length: v(tr.length) } : null,
		station: v(s?.tuner?.stationName),
		freq: v(s?.tuner?.frequency),
		zones: ZONES.filter((z) => t.output?.[z]).map((z) => ({ id: z, name: v(t.output[z].name), vol: v(t.output[z].volume?.master), muted: v(t.output[z].isMuted) }))
	};
}
