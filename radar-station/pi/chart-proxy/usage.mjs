// Verbrauchsstatistik aus dem Node-RED-Zustand (alle 10 s): Tanks in Litern, Haupt- und weitere Batterien (z. B. Motor) in Wh/Ah, Solarertrag in kWh, je Kalendertag (Bordzeit).
// Tanks: geglätteter Füllstand (Mittel der mittleren Hälfte, 5 min) mit Totband; fallend = Verbrauch, steigend = Tanken / Wassermacher.
// Zusammenhängendes Steigen wird als Ereignis gemerkt (Menge, Dauer → l/h). Fäkalientanks werden nicht erfasst.

export const USAGE = { smoothMs: 5 * 60e3, minDeadL: 2, deadPct: 1, eventGapMs: 30 * 60e3, minEventL: 5, minEventPct: 3, maxDtS: 60, keepEvents: 100 }; // Tage: laufendes und voriges Kalenderjahr; Jahressummen dauerhaft

/** Kalendertag in der Bordzeitzone (IANA, z. B. Europe/Rome), sonst UTC */
export function dayKey(t, tz) {
	try {
		return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
	} catch {
		return new Date(t).toISOString().slice(0, 10);
	}
}

export const emptyUsage = () => ({ v: 1, days: {}, years: {}, trip: {}, tk: {}, ev: [], bt: 0 });
/** Mittel der mittleren Hälfte: robust gegen Schwappen und Ausreißer */
const midMean = (a) => {
	const s = [...a].sort((x, y) => x - y), q = s.length >> 2, m = s.slice(q, s.length - q);
	return m.reduce((x, y) => x + y, 0) / m.length;
};
const r2 = (v) => Math.round(v * 100) / 100;

/** ein Abtastschritt; s = Node-RED-Zustand, verändert st */
export function usageStep(st, s, now = Date.now()) {
	if (!s) return st;
	const day = dayKey(now, s.tz);
	const d = (st.days[day] ??= {});
	const y = ((st.years ??= {})[day.slice(0, 4)] ??= {});
	// ── Tanks ──
	for (const tk of Array.isArray(s.tanks) ? s.tanks : []) {
		if (!tk?.name || tk.kind === 'black' || tk.l == null || !Number.isFinite(tk.l)) continue; // Fäkalientanks: zu ungenau, keine Statistik
		const k = tk.name, dir = 1; // Ereignis = Auffüllen (Tanken, Wassermacher)
		const x = (st.tk[k] ??= { ref: null, buf: [], ep: null });
		x.buf = [...x.buf.filter((b) => now - b[0] < USAGE.smoothMs), [now, tk.l]];
		if (now - x.buf[0][0] < USAGE.smoothMs * 0.5) continue; // erst mit halbem Glättungsfenster (Start, nach Lücken)
		const lvl = midMean(x.buf.map((b) => b[1]));
		if (x.ref == null) {
			x.ref = lvl;
			st.trip[k] ??= { since: now, u: 0, a: 0 };
			continue;
		}
		const dead = Math.max(USAGE.minDeadL, ((tk.cap ?? 0) * USAGE.deadPct) / 100);
		const diff = lvl - x.ref;
		if (Math.abs(diff) < dead) {
			if (x.ep && now - x.ep.t1 > USAGE.eventGapMs) closeEvent(st, k, x, tk.cap);
			continue;
		}
		x.ref = lvl;
		const t = (d.t ??= {});
		const c = (t[k] ??= { u: 0, a: 0 });
		const tr = (st.trip[k] ??= { since: now, u: 0, a: 0 });
		for (const o of [c, tr, (y[k] ??= { u: 0, a: 0 })]) diff < 0 ? (o.u = r2(o.u - diff)) : (o.a = r2(o.a + diff));
		if (Math.sign(diff) === dir) {
			if (x.ep) (x.ep.t1 = now), (x.ep.l = r2(x.ep.l + Math.abs(diff)));
			else x.ep = { t0: now, t1: now, l: r2(Math.abs(diff)) };
		} // Gegenrichtung (z. B. Wasser verbrauchen während der Wassermacher läuft) beendet das Ereignis nicht
	}
	// ── Hauptbatterie und Solar: Energie über die Zeit ──
	const e = s.energy;
	const dt = st.bt ? (now - st.bt) / 1000 : 0;
	st.bt = e?.ok ? now : 0;
	if (e?.ok && dt > 0 && dt <= USAGE.maxDtS) {
		const b = (d.b ??= { cin: 0, cout: 0, ain: 0, aout: 0, pv: 0, smin: null, smax: null });
		const tr = (st.trip.battery ??= { since: now, cin: 0, cout: 0, ain: 0, aout: 0, pv: 0 });
		const h = dt / 3600, w = e.bat?.w, a = e.bat?.a, pv = e.pv?.w;
		for (const o of [b, tr, (y.battery ??= { cin: 0, cout: 0, ain: 0, aout: 0, pv: 0 })]) {
			if (Number.isFinite(w)) w > 0 ? (o.cin += w * h) : (o.cout -= w * h);
			if (Number.isFinite(a)) a > 0 ? (o.ain += a * h) : (o.aout -= a * h);
			if (Number.isFinite(pv) && pv > 0) o.pv += pv * h;
		}
		const soc = e.bat?.soc;
		if (Number.isFinite(soc)) (b.smin = b.smin == null ? soc : Math.min(b.smin, soc)), (b.smax = b.smax == null ? soc : Math.max(b.smax, soc));
		// weitere Batterien (Motorbatterie …): Schlüssel 'bat:<Name>', Tageswerte unter d.bx[Name], Leistung = U × I
		for (const x of Array.isArray(e.bats) ? e.bats : []) {
			if (!x?.n) continue;
			const k = 'bat:' + x.n, z = () => ({ cin: 0, cout: 0, ain: 0, aout: 0 });
			const bd = ((d.bx ??= {})[x.n] ??= { ...z(), smin: null, smax: null });
			const xw = Number.isFinite(x.v) && Number.isFinite(x.a) ? x.v * x.a : null;
			for (const o of [bd, (st.trip[k] ??= { since: now, ...z() }), (y[k] ??= z())]) {
				if (xw != null) xw > 0 ? (o.cin += xw * h) : (o.cout -= xw * h);
				if (Number.isFinite(x.a)) x.a > 0 ? (o.ain += x.a * h) : (o.aout -= x.a * h);
			}
			if (Number.isFinite(x.soc)) (bd.smin = bd.smin == null ? x.soc : Math.min(bd.smin, x.soc)), (bd.smax = bd.smax == null ? x.soc : Math.max(bd.smax, x.soc));
		}
	}
	// ── Solar: Zuwachs der Cerbo-Tageszähler (gesamt und je MPPT, kWh) auf den Bord-Tag buchen; Spitzenleistung ──
	// Zuwachs statt Tageswert: der Cerbo setzt zu seiner eigenen Mitternacht zurück (kann von der Bordzeit abweichen)
	const pv = e?.ok ? e.pv : null;
	if (pv) {
		const sd = (d.s ??= { y: 0, peak: 0, m: {} });
		const ys = (y.solar ??= { y: 0, peak: 0, m: {} });
		const ts = (st.trip.solar ??= { since: now, y: 0 });
		const first = !st.pvLast; // allererster Lauf: heutigen Ertrag bis jetzt einmal übernehmen
		const last = (st.pvLast ??= { y: null, m: {} });
		const inc = (v, prev) => (prev == null ? (first ? v : 0) : v >= prev ? v - prev : v); // kleiner = Zähler zurückgesetzt
		if (Number.isFinite(pv.today)) {
			const i = inc(pv.today, last.y);
			last.y = pv.today;
			if (i > 0) (sd.y = r2(sd.y + i)), (ys.y = r2(ys.y + i)), (ts.y = r2(ts.y + i));
		}
		if (Number.isFinite(pv.w)) (sd.peak = Math.max(sd.peak, Math.round(pv.w))), (ys.peak = Math.max(ys.peak, Math.round(pv.w)));
		for (const m of Array.isArray(pv.mppts) ? pv.mppts : []) {
			if (!m?.n || !Number.isFinite(m.kwh)) continue;
			const i = inc(m.kwh, last.m[m.n]);
			last.m[m.n] = m.kwh;
			if (i > 0) (sd.m[m.n] = r2((sd.m[m.n] ?? 0) + i)), (ys.m[m.n] = r2((ys.m[m.n] ?? 0) + i));
		}
	}
	// Tage vor dem 1.1. des Vorjahres weg (Jahressummen bleiben)
	const keep = `${+day.slice(0, 4) - 1}-01-01`;
	for (const k of Object.keys(st.days)) if (k < keep) delete st.days[k];
	return st;
}

function closeEvent(st, k, x, cap) {
	const ep = x.ep;
	x.ep = null;
	if (ep.l >= Math.max(USAGE.minEventL, ((cap ?? 0) * USAGE.minEventPct) / 100)) st.ev = [...st.ev, { k, ...ep }].slice(-USAGE.keepEvents);
}

/** Tageszähler zurücksetzen (Trip) für einen Tank-Namen, 'battery', 'solar' oder 'bat:<Name>' */
export function usageReset(st, key, now = Date.now()) {
	if (key === 'battery') st.trip.battery = { since: now, cin: 0, cout: 0, ain: 0, aout: 0, pv: 0 };
	else if (key === 'solar') st.trip.solar = { since: now, y: 0 };
	else if (typeof key === 'string' && key.startsWith('bat:') && st.trip[key]) st.trip[key] = { since: now, cin: 0, cout: 0, ain: 0, aout: 0 };
	else if (typeof key === 'string' && st.tk[key]) st.trip[key] = { since: now, u: 0, a: 0 };
	else return false;
	return true;
}

/** Fäkalientanks aus älteren Dateien entfernen */
export function dropBlack(st) {
	const black = (k) => /^BLACK/.test(k);
	for (const o of [st.tk, st.trip, ...Object.values(st.years ?? {}), ...Object.values(st.days).map((d) => d.t ?? {})]) for (const k of Object.keys(o)) if (black(k)) delete o[k];
	st.ev = st.ev.filter((e) => !black(e.k));
	return st;
}

/** Jahressummen aus vorhandenen Tagen aufbauen (Datei von vor den Jahressummen) */
export function backfillYears(st) {
	if (st.years && Object.keys(st.years).length) return st;
	st.years = {};
	for (const [day, d] of Object.entries(st.days)) {
		const y = (st.years[day.slice(0, 4)] ??= {});
		for (const [k, v] of Object.entries(d.t ?? {})) {
			const o = (y[k] ??= { u: 0, a: 0 });
			(o.u = r2(o.u + v.u)), (o.a = r2(o.a + v.a));
		}
		if (d.b) {
			const o = (y.battery ??= { cin: 0, cout: 0, ain: 0, aout: 0, pv: 0 });
			for (const f of ['cin', 'cout', 'ain', 'aout', 'pv']) o[f] += d.b[f];
		}
	}
	return st;
}

/** Jahressumme eines Tanks / der Batterie löschen */
export function usageDeleteYear(st, year, key) {
	const y = st.years?.[year];
	if (!y || !(key in y)) return false;
	delete y[key];
	if (!Object.keys(y).length) delete st.years[year];
	return true;
}

/** für die App: Tage, Trip-Zähler, Ereignisse (ohne Glättungspuffer); offene Ereignisse mit */
export const usageView = (st, tz) => ({
	tz: tz || 'UTC',
	days: st.days,
	years: st.years ?? {},
	trip: st.trip,
	ev: [...st.ev, ...Object.entries(st.tk).filter(([, x]) => x.ep).map(([k, x]) => ({ k, ...x.ep, open: true }))]
});
