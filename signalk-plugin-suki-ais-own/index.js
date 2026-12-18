// SUKI: gibt nur AIS aus, das unsere eigenen Funkempfänger (Vesper) per NMEA2000 liefern, als AIVDM auf ein
// eigenes Ereignis aus. Der ais-forwarder hört auf dieses Ereignis → Internet-AIS (PredictWind DataHub,
// Rufzeichen DATAHUB) wird nicht an MarineTraffic & Co. zurückgespeist. Lokal (nmea0183out) bleibt alles.
// Zusätzlich: eigene Position als Klasse-B-Meldung (der Vesper legt keine eigenen AIS-Meldungen auf den Bus).
// v1.3.0: bevorzugt die unveränderten Funk-Rohsätze vom Vesper Cortex (TCP 39150: Kanal A/B, Typ 1, echte Sekunde);
// nur wenn von dort 60 s nichts kommt, wird wie bisher aus N2K umgerechnet.
const path = require('path');
const fs = require('fs');
const net = require('net');

/** gültiger empfangener AIS-Satz (!AIVDM, Prüfsumme stimmt) → Satz ohne Zeilenende, sonst null */
function rawAis(line) {
	const m = /^!AIVDM,[^*]*\*([0-9A-F]{2})$/i.exec(String(line).trim());
	if (!m) return null;
	const body = m[0].slice(1, m[0].indexOf('*'));
	let x = 0;
	for (let i = 0; i < body.length; i++) x ^= body.charCodeAt(i);
	return x === parseInt(m[1], 16) ? m[0] : null;
}

const DEFAULT_CAN_NAMES = ['c078c3003f1132ba']; // Vesper Marine

// v1.4.0: Cortex-Adresse zentral aus dem Bootsprofil der Radar-App (Setup → Netzwerk), kein fester Wert im Code.
// AIS-Fallback: Liefert der Bus 90 s keine AIS-Position vom eigenen Empfänger, gehen die Cortex-Rohsätze direkt
// nach SignalK; der Zustand steht in ais-feed.json (App: Quelle anzeigen, Node-RED: bordweite Warnung).
const DATA_DIR = '/home/admin/chart-proxy-data';
const CORTEX_NMEA_PORT = 39150; // NMEA-0183-Ausgang des Vesper Cortex
const BUS_STALE_MS = 90e3;
const SEEN_MS = 5 * 60e3; // Zielzahl: verschiedene MMSI der letzten 5 min

/** Cortex-Adresse [host, port]: rawSource-Option (host:port) vor Bootsprofil hosts.cortex (IP oder IP:Port); leer = aus */
function cortexAddr(rawSource, boatFile) {
	let v = String(rawSource || '').trim();
	if (!v) {
		try {
			v = String(JSON.parse(fs.readFileSync(boatFile, 'utf8')).hosts?.cortex || '').trim();
		} catch {
			v = '';
		}
	}
	if (!v) return [];
	const [host, port] = v.split(':');
	return [host, Number(port) || CORTEX_NMEA_PORT];
}

/** MMSI aus einem einteiligen bzw. ersten AIVDM-Teil (Bits 8–37 der Nutzlast) */
function mmsiOf(sentence) {
	const p = String(sentence).split(',')[5] || '';
	let bits = '';
	for (const ch of p.slice(0, 7)) {
		let v = ch.charCodeAt(0) - 48;
		if (v > 40) v -= 8;
		bits += v.toString(2).padStart(6, '0');
	}
	return bits.length >= 38 ? parseInt(bits.slice(8, 38), 2) : null;
}

module.exports = (app) => {
	// Kodierung vom Server-Plugin signalk-n2kais-to-nmea0183 wiederverwenden (exportiert convert())
	const n2kaisPath = require.resolve('signalk-n2kais-to-nmea0183', { paths: [path.dirname(require.main.filename), '/usr/lib/node_modules/signalk-server'] });
	const n2kais = require(n2kaisPath);
	const { AisEncode } = require(require.resolve('ggencoder', { paths: [path.dirname(n2kaisPath)] }));
	let cb;
	let timer;
	let allowed = new Set();
	let sent = 0;
	let ownTimer;
	let lastPos = 0;
	let lastStatic = 0;
	let ownSent = 0;
	let mode = 'all'; // off | own | all, aus der Radar-App (chart-proxy) – fehlt die Datei, bleibt alles wie bisher
	let modeFile;
	let sock;
	let rawTimer;
	let rawLast = 0; // letzter gültiger Rohsatz vom Cortex
	let rawSent = 0;
	let stopped = false;
	// Bus-Überwachung und Fallback
	let busLast = 0; // letzte AIS-Position vom eigenen Empfänger über den Bus
	let fbSent = 0;
	let fbSince = 0;
	let feedTimer;
	let busCb;
	let host = '';
	const busSeen = new Map();
	const rawSeen = new Map();
	let parser = null;
	const busStale = () => Date.now() - busLast > BUS_STALE_MS;
	const rawOk = () => Date.now() - rawLast < 60e3;
	const count = (m) => {
		const now = Date.now();
		for (const [k, t] of m) if (now - t > SEEN_MS) m.delete(k);
		return m.size;
	};
	function writeFeed() {
		const now = Date.now();
		const fb = busStale() && rawOk();
		if (fb && !fbSince) fbSince = now;
		if (!fb) fbSince = 0;
		const feed = { t: now, host, source: fb ? 'cortex' : busStale() ? 'none' : 'bus', fallbackSince: fbSince || null, busLast: busLast || null, rawLast: rawLast || null, busTargets: count(busSeen), rawTargets: count(rawSeen), fbSent };
		fs.writeFile(path.join(DATA_DIR, 'ais-feed.json'), JSON.stringify(feed), () => {});
	}
	/** Fallback: Rohsatz über den NMEA-0183-Parser des Servers als eigene Quelle einspeisen (nur Fremdschiffe) */
	function inject(sentence) {
		if (!parser) {
			const P = require(require.resolve('@signalk/nmea0183-signalk', { paths: [path.dirname(require.main.filename), '/usr/lib/node_modules/signalk-server'] }));
			parser = new P({});
		}
		let d;
		try {
			d = parser.parse(sentence);
		} catch {
			return;
		}
		if (!d || !d.context || d.context === app.selfContext || !Array.isArray(d.updates)) return;
		for (const u of d.updates) u.source = { label: 'cortex-0183', type: 'NMEA0183', talker: 'AI', sentence: 'VDM' };
		fbSent++;
		app.handleMessage(plugin.id, d);
	}

	const val = (p) => {
		const v = app.getSelfPath(p);
		return v && typeof v === 'object' && 'value' in v ? v.value : v;
	};
	const deg = (rad) => (rad == null ? undefined : ((rad * 180) / Math.PI).toFixed(0));

	/** Eigene Klasse-B-Meldungen (18 = Position, 24 A/B = Stammdaten) aus SignalK-Selbstdaten */
	function ownSentences(mmsi, withStatic) {
		const pos = app.getSelfPath('navigation.position');
		if (!pos || !pos.value || Date.now() - Date.parse(pos.timestamp) > 30000) return []; // keine alte Position melden
		const sog = val('navigation.speedOverGround');
		const msgs = [{ aistype: 18, repeat: 0, mmsi, sog: sog == null ? undefined : sog * 1.9438444924574, accuracy: 1, lon: pos.value.longitude, lat: pos.value.latitude, cog: deg(val('navigation.courseOverGroundTrue')), hdg: deg(val('navigation.headingTrue') ?? (val('navigation.headingMagnetic') != null ? val('navigation.headingMagnetic') + (val('navigation.magneticVariation') ?? 0) : null)) }];
		if (withStatic) {
			const len = val('design.length')?.overall;
			const beam = val('design.beam');
			const bow = val('sensors.gps.fromBow') ?? (len ? len / 2 : undefined);
			const dims = len && beam ? { dimA: Math.round(bow), dimB: Math.round(len - bow), dimC: Math.round(beam / 2), dimD: Math.round(beam / 2) } : {};
			msgs.push({ aistype: 24, repeat: 0, part: 0, mmsi, shipname: val('name') });
			msgs.push({ aistype: 24, repeat: 0, part: 1, mmsi, cargo: val('design.aisShipType')?.id ?? 36, callsign: val('communication.callsignVhf'), ...dims });
		}
		return msgs.map((m) => new AisEncode(m).nmea).filter(Boolean);
	}

	const plugin = {
		id: 'suki-ais-own',
		name: 'SUKI: own radio AIS only (for AIS forwarding)',
		description: 'Converts N2K AIS from the listed receivers only (CAN name) to AIVDM on its own event'
	};
	plugin.schema = {
		type: 'object',
		properties: {
			canNames: { type: 'array', title: 'CAN names of own AIS receivers', items: { type: 'string' }, default: DEFAULT_CAN_NAMES },
			event: { type: 'string', title: 'Output event (set the same in ais-forwarder)', default: 'ais-own' },
			ownPosition: { type: 'boolean', title: 'Also send own position (class B, every 1 min underway / 3 min below 2 kn)', default: true },
			modeFile: { type: 'string', title: 'Switch file from the SUKI Radar app (off / own / all)', default: '/home/admin/chart-proxy-data/aisfwd.json' },
			rawSource: { type: 'string', title: 'Override: raw AIVDM over TCP (host:port). Empty = Cortex address from the boat profile (Radar app → Setup → Network)', default: '' }
		}
	};

	// Busadressen können sich bei Neuvergabe ändern → aus den SignalK-Quellen (CAN-Name → Adresse) neu lesen
	function refresh(names) {
		const sources = app.signalk.retrieve().sources || {};
		const s = new Set();
		for (const prov of Object.values(sources))
			if (prov && typeof prov === 'object')
				for (const [addr, x] of Object.entries(prov)) if (x && x.n2k && names.includes(x.n2k.canName)) s.add(Number(x.n2k.src ?? addr));
		allowed = s;
		try {
			const m = JSON.parse(fs.readFileSync(modeFile, 'utf8')).mode;
			mode = ['off', 'own', 'all'].includes(m) ? m : 'all';
		} catch {
			mode = 'all';
		}
		const raw = Date.now() - rawLast < 60e3;
		app.setPluginStatus(`Forwarding: ${mode}. Source: ${raw ? 'raw from Cortex' : `N2K from address ${[...s].join(', ') || '— (none found)'}`}; ${rawSent} raw + ${sent} converted sentences, ${ownSent} own reports sent. AIS into SignalK: ${busStale() ? (rawOk() ? `FALLBACK Cortex ${host} (${fbSent} sentences)` : 'none') : 'bus'}`);
	}

	plugin.start = (opt) => {
		const names = opt.canNames && opt.canNames.length ? opt.canNames : DEFAULT_CAN_NAMES;
		const event = opt.event || 'ais-own';
		const self = app.getSelfPath('mmsi');
		modeFile = opt.modeFile || '/home/admin/chart-proxy-data/aisfwd.json';
		refresh(names);
		timer = setInterval(() => refresh(names), 30000);
		cb = (msg) => {
			if (mode !== 'all' || Date.now() - rawLast < 60e3 || !allowed.has(Number(msg.src))) return;
			const enc = n2kais.convert(app, { sendSelf: true }, self, msg);
			if (enc && enc.nmea) {
				sent++;
				app.emit(event, enc.nmea);
			}
		};
		app.on('N2KAnalyzerOut', cb);
		// Bus liefert AIS, wenn vom eigenen Empfänger eine Positionsmeldung mit gültiger Position kommt
		busCb = (msg) => {
			if (![129038, 129039, 129041].includes(msg.pgn) || !allowed.has(Number(msg.src))) return;
			const la = msg.fields?.latitude, lo = msg.fields?.longitude;
			if (typeof la !== 'number' || typeof lo !== 'number' || Math.abs(la) > 90 || Math.abs(lo) > 180) return;
			busLast = Date.now();
			if (msg.fields.userId) busSeen.set(msg.fields.userId, busLast);
		};
		app.on('N2KAnalyzerOut', busCb);
		feedTimer = setInterval(writeFeed, 10e3);
		stopped = false;
		const boatFile = path.join(DATA_DIR, 'boat.json');
		const connect = () => {
			if (stopped) return;
			// Adresse bei jedem Verbindungsversuch neu lesen → Änderung im Setup greift ohne Neustart
			const [h, port] = cortexAddr(opt.rawSource, boatFile);
			host = h || '';
			if (!host) {
				rawTimer = setTimeout(connect, 30e3);
				return;
			}
			let buf = '';
			sock = net.connect(Number(port), host);
			sock.setTimeout(60e3); // nichts mehr gehört → neu verbinden
			sock.on('data', (d) => {
				buf += d.toString('latin1');
				const lines = buf.split('\n');
				buf = lines.pop().slice(-1000);
				for (const l of lines) {
					const ais = rawAis(l);
					if (!ais) continue;
					rawLast = Date.now();
					const mm = mmsiOf(ais);
					if (mm) rawSeen.set(mm, rawLast);
					if (busStale()) inject(ais);
					if (mode !== 'all') continue;
					rawSent++;
					app.emit(event, ais);
				}
			});
			sock.on('timeout', () => sock.destroy());
			sock.on('error', () => {});
			sock.on('close', () => {
				if (!stopped) rawTimer = setTimeout(connect, 10e3);
			});
		};
		connect();
		if (opt.ownPosition !== false && self)
			ownTimer = setInterval(() => {
				if (mode === 'off') return;
				const now = Date.now();
				const moving = (val('navigation.speedOverGround') ?? 0) > 1; // > ~2 kn
				if (now - lastPos < (moving ? 60e3 : 180e3)) return;
				const withStatic = now - lastStatic > 360e3;
				const out = ownSentences(self, withStatic);
				if (!out.length) return;
				lastPos = now;
				if (withStatic) lastStatic = now;
				ownSent++;
				for (const s of out) app.emit(event, s);
			}, 10e3);
	};
	plugin.stop = () => {
		clearInterval(timer);
		clearInterval(ownTimer);
		clearInterval(feedTimer);
		if (busCb) app.removeListener('N2KAnalyzerOut', busCb);
		busCb = undefined;
		stopped = true;
		clearTimeout(rawTimer);
		if (sock) sock.destroy();
		if (cb) app.removeListener('N2KAnalyzerOut', cb);
		cb = undefined;
	};
	return plugin;
};
module.exports.rawAis = rawAis;
module.exports.cortexAddr = cortexAddr;
module.exports.mmsiOf = mmsiOf;
