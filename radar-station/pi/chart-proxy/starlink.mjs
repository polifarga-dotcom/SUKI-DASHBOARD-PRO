// Starlink-Datenzähler + Online-Status (rein informativ, löst nichts aus).
// Antenne: gRPC-web http://192.168.100.1:9201, Request.get_history (1007) → Response.dish_get_history (2006):
//   current (1, Sekundenzähler), pop_ping_drop_rate (1001), pop_ping_latency_ms (1002),
//   downlink_throughput_bps (1003), uplink_throughput_bps (1004) – je 900 Werte, Ringpuffer (Index = Zähler % 900).
// Feldnummern per gRPC-Reflection an der SUKI-Antenne ermittelt (API 44, 2026-11).

/** Protobuf ohne Schema lesen: Map Feldnummer → Liste der Rohwerte (varint als BigInt, length-delimited als Buffer) */
export function pb(buf) {
	const out = new Map();
	let p = 0;
	const varint = () => {
		let v = 0n, s = 0n, b;
		do {
			b = buf[p++];
			v |= BigInt(b & 0x7f) << s;
			s += 7n;
		} while (b & 0x80);
		return v;
	};
	while (p < buf.length) {
		const tag = Number(varint()), f = tag >>> 3, wt = tag & 7;
		let v;
		if (wt === 0) v = varint();
		else if (wt === 1) (v = buf.subarray(p, p + 8)), (p += 8);
		else if (wt === 2) {
			const n = Number(varint());
			v = buf.subarray(p, p + n);
			p += n;
		} else if (wt === 5) (v = buf.subarray(p, p + 4)), (p += 4);
		else throw new Error(`protobuf wire type ${wt}`);
		if (!out.has(f)) out.set(f, []);
		out.get(f).push(v);
	}
	return out;
}
const floats = (b) => (b ? Array.from({ length: b.length >> 2 }, (_, i) => b.readFloatLE(i * 4)) : []);

/** gRPC-web-Antwort (Frames: 0x00 Daten, 0x80 Trailer) → Verlauf */
export function parseHistory(body) {
	let p = 0, msg = null;
	while (p + 5 <= body.length) {
		const flag = body[p], n = body.readUInt32BE(p + 1);
		if (flag === 0) msg = body.subarray(p + 5, p + 5 + n);
		p += 5 + n;
	}
	if (!msg) throw new Error('no grpc-web data frame');
	const h = pb(pb(msg).get(2006)?.[0] ?? Buffer.alloc(0));
	return {
		current: Number(h.get(1)?.[0] ?? 0n),
		drop: floats(h.get(1001)?.[0]),
		lat: floats(h.get(1002)?.[0]),
		dl: floats(h.get(1003)?.[0]),
		ul: floats(h.get(1004)?.[0])
	};
}

export async function fetchHistory(host = '192.168.100.1:9201') {
	const r = await fetch(`http://${host}/SpaceX.API.Device.Device/Handle`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/grpc-web+proto', 'X-Grpc-Web': '1' },
		body: Buffer.from([0, 0, 0, 0, 3, 0xfa, 0x3e, 0x00]), // Request { get_history: {} }
		signal: AbortSignal.timeout(5000)
	});
	if (!r.ok) throw new Error(`dish HTTP ${r.status}`);
	return parseHistory(Buffer.from(await r.arrayBuffer()));
}

/** Neue Sekunden seit dem letzten Abruf aufsummieren (Bytes je Tag). st = { last, days: { 'YYYY-MM-DD': { dl, ul } } } */
export function accumulate(st, h, day) {
	const n = h.dl.length;
	if (!n) return 0;
	// Neustart der Antenne (Zähler kleiner) → nur, was seitdem im Puffer liegt; Lücke > Puffer geht verloren
	const from = st.last == null || h.current < st.last ? h.current - Math.min(h.current, n) : st.last;
	const k = Math.min(h.current - from, n);
	let dl = 0, ul = 0;
	for (let c = h.current - k + 1; c <= h.current; c++) {
		dl += (h.dl[c % n] || 0) / 8;
		ul += (h.ul[c % n] || 0) / 8;
	}
	st.last = h.current;
	const d = (st.days[day] ??= { dl: 0, ul: 0 });
	d.dl += dl;
	d.ul += ul;
	return k;
}

/** Online, wenn in den letzten 10 s die Pings zur Bodenstation überwiegend ankamen */
export function liveStatus(h) {
	const n = h.dl.length;
	if (!n) return { online: false };
	const idx = Array.from({ length: Math.min(10, h.current) }, (_, i) => (h.current - i) % n);
	const avg = (a, f = () => true) => {
		const v = idx.filter(f).map((i) => a[i]);
		return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
	};
	const drop = avg(h.drop);
	return { online: drop != null && drop < 0.5, drop, latencyMs: avg(h.lat, (i) => h.drop[i] < 1), dlBps: avg(h.dl), ulBps: avg(h.ul) };
}
