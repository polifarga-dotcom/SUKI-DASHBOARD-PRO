// Shelly Gen2 (Plus 1 u. a.) im Bord-LAN direkt per HTTP-RPC: Geräte im /24 suchen, Schaltzustand lesen, schalten.
// Geräte werden per Shelly-ID gemerkt; ändert sich die IP (DHCP), findet der nächste Suchlauf sie wieder.

/** Antwort von /shelly → Gerät oder null (nur Gen2+, ohne Passwortschutz) */
export function parseInfo(ip, j) {
	if (!j || typeof j.id !== 'string' || !(j.gen >= 2) || j.auth_en) return null;
	return { id: j.id, ip, name: String(j.name || j.id).replace(/^Shelly\s+/i, ''), model: j.app ?? j.model ?? '' };
}

/** Switch.GetStatus → { on, w } */
export const parseStatus = (j) => (j && typeof j.output === 'boolean' ? { on: j.output, w: typeof j.apower === 'number' ? j.apower : null } : null);

/**
 * @param {string} prefix z. B. '192.168.0.' (Suchbereich .1–.254)
 * @param {{ load: () => Promise<object[]>, save: (d: object[]) => Promise<void> }} io gemerkte Geräte
 */
export function shellyStore(prefix, io, fetchImpl = fetch) {
	let devs = []; // { id, ip, name, model }
	const st = new Map(); // id → { on, w, ok, t }
	let scanAt = 0, scanning = null, loaded = false;
	const get = async (ip, p, ms = 1500) => {
		const r = await fetchImpl(`http://${ip}${p}`, { signal: AbortSignal.timeout(ms) }).catch(() => null);
		return r?.ok ? r.json().catch(() => null) : null;
	};
	async function load() {
		if (loaded) return;
		loaded = true;
		devs = (await io.load().catch(() => [])) ?? [];
	}
	async function scan() {
		if (scanning) return scanning;
		scanning = (async () => {
			const found = (await Promise.all(Array.from({ length: 254 }, (_, i) => get(prefix + (i + 1), '/shelly').then((j) => parseInfo(prefix + (i + 1), j))))).filter(Boolean);
			const byId = new Map(devs.map((d) => [d.id, d]));
			for (const d of found) byId.set(d.id, d); // neue IP / neuer Name gewinnt, verschwundene bleiben gemerkt
			devs = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
			scanAt = Date.now();
			await io.save(devs).catch(() => {});
			return devs;
		})().finally(() => (scanning = null));
		return scanning;
	}
	async function refresh() {
		await Promise.all(
			devs.map(async (d) => {
				const s = parseStatus(await get(d.ip, '/rpc/Switch.GetStatus?id=0'));
				st.set(d.id, s ? { ...s, ok: true, t: Date.now() } : { ...(st.get(d.id) ?? { on: null, w: null }), ok: false });
			})
		);
	}
	/** Liste für die App; sucht beim ersten Mal und wenn ein Gerät nicht antwortet (höchstens alle 10 min) */
	async function list() {
		await load();
		if (!devs.length && !scanAt) await scan();
		await refresh();
		if (devs.some((d) => !st.get(d.id)?.ok) && Date.now() - scanAt > 10 * 60e3) scan().then(refresh).catch(() => {});
		return { scanAt: scanAt || null, devices: devs.map((d) => ({ id: d.id, name: d.name, model: d.model, ...(st.get(d.id) ?? { on: null, w: null, ok: false }) })) };
	}
	/** nur bekannte Geräte, nur true/false */
	async function set(id, on) {
		await load();
		const d = devs.find((x) => x.id === id);
		if (!d || typeof on !== 'boolean') return null;
		const j = await get(d.ip, `/rpc/Switch.Set?id=0&on=${on}`, 3000);
		if (!j) return false;
		st.set(d.id, { ...(st.get(d.id) ?? { w: null }), on, ok: true, t: Date.now() });
		return true;
	}
	return { list, set, scan: () => scan().then(list) };
}
