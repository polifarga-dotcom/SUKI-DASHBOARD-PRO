// Alarmengine: wertet Ziele, Guard Zones und Sensorzustand aus; quittieren, stummschalten, Protokoll.
import { settings } from '../lib/settings.svelte';
import { fmtDist, norm2pi, NM, bearingOf, toLocal, dec, gcDist as gcDistM, gcBearing, R2D, KN as KN_ } from '../lib/geo';
const gcBearingDeg = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => gcBearing(a, b) * R2D;
import { own, sk, ownFresh } from '../data/signalk.svelte';
import { radar, isLive, isTransmitting, ctlValue } from '../data/mayara.svelte';
import { targets, type Target } from '../collision/targets.svelte';
import { tools } from '../radar/tools.svelte';
import { squallEncounter, pruneSqualls } from '../collision/squall';
import type { Situation } from '../collision/cpa';
import { playAlarm, playWarning } from './audio';
import { t, t as tr, dateFmt } from '../lib/i18n.svelte';
import { nr, nrAck } from '../data/nodered.svelte';
import { starlink, ackStarlink } from '../data/starlink.svelte';
import { coastw } from '../data/coastwatch.svelte';
import { navNow } from '../chart/nav.svelte';
import { nearWarnings } from '../data/seawarn.svelte';
import { anomaly } from '../data/anomaly.svelte';
import { piVitals } from '../data/vitals.svelte';
import { piIssues, type PiIssue } from '../lib/vitals';
import { boatName } from '../data/boat.svelte';
import { openMeets, ackMeet, openFriends, ackNotice } from '../chart/anchorlog.svelte';

export type Level = 'alarm' | 'warning';

export type Category = 'collision' | 'guard' | 'sart' | 'lost' | 'system' | 'mob' | 'depth' | 'watch' | 'squall' | 'rig' | 'gps' | 'coast' | 'social' | 'nav' | 'seawx' | 'anomaly' | 'anchor';

export interface Alarm {
	id: string;
	level: Level;
	category: Category;
	/** Zielname bzw. Kurzbezeichnung */
	title: string;
	/** ein verständlicher Satz, was los ist */
	detail: string;
	/** was zu tun ist (KVR-Hinweis), optional */
	advice?: string;
	since: number;
	acked: boolean;
	targetKey?: string;
	/** zuletzt erfüllt (für den Nachlauf) */
	seen: number;
}

const CATEGORY_LABEL: Record<Category, string> = {
	collision: 'Collision risk',
	guard: 'Guard zone',
	sart: 'Distress beacon',
	lost: 'Target lost',
	system: 'System',
	mob: 'Man overboard',
	depth: 'Shallow water',
	watch: 'Watch alarm',
	squall: 'Squall',
	rig: 'Rig load',
	gps: 'GPS',
	coast: 'Coast',
	social: 'Anchorage',
	nav: 'Navigation',
	seawx: 'Sea warning',
	anomaly: 'Unusual',
	anchor: 'Anchor'
};
export const categoryLabel = (c: Category) => t(CATEGORY_LABEL[c]);

export interface LogEntry {
	t: number;
	id: string;
	level: Level;
	text: string;
	event: 'raised' | 'acked' | 'cleared';
}

export const alarms = $state({
	active: [] as Alarm[],
	log: [] as LogEntry[],
	mutedUntil: 0,
	guardHit: [false, false] as [boolean, boolean]
});

/** Wachalarm: letzte Bestätigung */
export const watch = $state({ last: Date.now() });
export function confirmWatch() {
	watch.last = Date.now();
}
/** Wachalarm ein-/ausschalten; beim Einschalten läuft die Zeit ab jetzt */
export function setWatch(on: boolean) {
	settings.watchOn = on;
	confirmWatch();
}
/** Alarme, die sofort enden (kein Nachlauf) und deren Quittung nicht gemerkt wird */
const NO_HOLD = new Set<Category>(['system', 'watch', 'nav', 'seawx', 'anomaly']);

const wasDangerous = new Map<string, number>();
/** lokal quittierte Node-RED-Alarme, bis die nächste Abfrage die Quittung bestätigt */
const nrAckPending = new Map<string, number>();
/** Alarm bleibt so lange nach Wegfall der Bedingung stehen (kein Flackern an der Grenze) */
const HOLD_MS = 20000;
/** quittierte Alarme, die in dieser Zeit wiederkommen, bleiben quittiert */
const ACK_MEMORY_MS = 3 * 60 * 1000;
const ackedAt = new Map<string, number>();
/** quittierte Warnungen überleben ein Neuladen der Seite, solange sie aktiv bleiben (echte Alarme melden sich nach Neuladen bewusst neu) */
const ACK_KEY = 'suki-acked';
const ACK_KEEP_MS = 12 * 3600e3; // shortcut: endet ein Alarm bei geschlossener App, verfällt seine Quittung erst nach 12 h
const loadIds = (k: string): Record<string, number> => { try { return JSON.parse(localStorage.getItem(k) ?? '{}'); } catch { return {}; } };
function storeId(k: string, m: Record<string, number>, id: string, on: boolean) {
	if (on) m[id] = Date.now(); else if (id in m) delete m[id]; else return;
	try { localStorage.setItem(k, JSON.stringify(m)); } catch { /* privater Modus */ }
}
const keptAcks = loadIds(ACK_KEY);
const keepAck = (id: string, on: boolean) => storeId(ACK_KEY, keptAcks, id, on);
/** gelöschte Alarme: ausgeblendet, bis die Bedingung endet (Warnungen auch über Neuladen, wie Quittungen) */
const DISMISS_KEY = 'suki-dismissed';
const dismissed = loadIds(DISMISS_KEY);
const keepDismiss = (id: string, on: boolean) => storeId(DISMISS_KEY, dismissed, id, on);
const isDismissed = (id: string, level: Level, now: number) => now - (dismissed[id] ?? 0) < (level === 'warning' ? ACK_KEEP_MS : now - appStart);
const appStart = Date.now();
/** Anlaufzeit für Systemwarnungen: erst melden, wenn der Zustand so lange anhält */
const SYS_GRACE = 15000;
let skUpSince = 0; // seit wann SignalK verbunden ist
let skOkAt = Date.now(); // zuletzt verbunden gesehen
let lastSound = 0;
let lastWarnSound = 0;

function log(a: Alarm, event: LogEntry['event']) {
	alarms.log.unshift({ t: Date.now(), id: a.id, level: a.level, text: `${categoryLabel(a.category)}: ${a.title} — ${a.detail}`, event });
	if (alarms.log.length > 200) alarms.log.length = 200;
}

const ADVICE: Record<Situation, string> = {
	'head-on': 'Head-on: both vessels alter course to starboard.',
	'crossing-give-way': 'Crossing from starboard: you give way – alter course to starboard or slow down.',
	'crossing-stand-on': 'Crossing from port: keep course and speed, watch the other vessel.',
	overtaking: 'You are overtaking: keep well clear of this vessel.',
	overtaken: 'You are being overtaken: keep course and speed.',
	none: ''
};

const mins = (sec: number) => (sec < 90 ? `${Math.round(sec)} s` : `${Math.round(sec / 60)} min`);
/** MOB: geschätzte Abdrift nach Lee (nur Wind, ohne Strom) vom Pi */
function mobDrift(id: number | string) {
	const d = coastw.s?.mob?.find((x) => String(x.id) === String(id));
	if (!d || !(d.driftKn > 0)) return '';
	return ' ' + tr('Estimated leeway {k} kn downwind (wind only, no current){l}.', { k: dec(d.driftKn, 1), l: d.min != null ? tr(', reaches land in about {t}', { t: mins(d.min * 60) }) : '' });
}

function collisionText(tg: Target) {
	const e = tg.enc!;
	let txt = t('Passes {d} from you in {t}.', { d: fmtDist(e.cpa), t: mins(e.tcpa) });
	if (e.bcr != null && e.bct != null && e.bct < settings.tcpaLimit)
		txt +=
			' ' +
			t(e.bcr >= 0 ? 'Crosses {d} ahead of your bow in {t}.' : 'Crosses {d} astern of you in {t}.', { d: fmtDist(Math.abs(e.bcr)), t: mins(e.bct) });
	return txt;
}

/** Ist ein Ziel in einer Guard Zone (relativ zum Bug)? */
export function inGuard(t: Target, z: number): boolean {
	const g = settings.guard[z];
	if (!g.enabled || t.range < g.inner || t.range > g.outer) return false;
	const hdg = own.hdg ?? own.cog ?? 0;
	const rel = norm2pi(t.bearing - hdg);
	const w = norm2pi(g.end - g.start);
	if (w < 1e-6) return true;
	return norm2pi(rel - g.start) <= w;
}

/** Einmal pro Sekunde aufrufen */
export function evaluateAlarms(now = Date.now()) {
	const want = new Map<string, Omit<Alarm, 'since' | 'acked' | 'seen'>>();
	// AIS-Kollisionsalarme kommen aus Node-RED (siehe unten); „AIS-Alarme aus“ schaltet zusätzlich AIS-Zonenalarme ab.
	// Notsignale (SART/MOB/EPIRB) bleiben immer.
	const aisOff = settings.alarmPreset === 'off' && nr.src !== 'cortex'; // Cortex-Modus: dessen Profil entscheidet

	for (const t of targets.list) {
		if (t.kind === 'arpa' && (t as any).fusedTo) continue;
		if (t.aisClass === 'SART') {
			const kind = /^972/.test(t.vessel?.mmsi ?? '') ? 'AIS MOB' : /^974/.test(t.vessel?.mmsi ?? '') ? 'AIS EPIRB' : 'AIS SART';
			want.set('sart:' + t.key, { id: 'sart:' + t.key, level: 'alarm', category: 'sart', title: `${kind} ${t.label}`, detail: tr('Distress signal {d} away, bearing {b}°.', { d: fmtDist(t.range), b: Math.round((t.bearing * 180) / Math.PI) }), advice: tr('Possible person or vessel in distress – check and report (VHF 16).'), targetKey: t.key });
			continue;
		}
		if (aisOff && t.kind === 'ais') continue;
		if ((t.kind === 'arpa' || t.sim) && t.danger === 'dangerous' && !t.lost) { // AIS: Node-RED; Simulator-Ziele kennt Node-RED nicht
			wasDangerous.set(t.key, now);
			want.set('cpa:' + t.key, { id: 'cpa:' + t.key, level: 'alarm', category: 'collision', title: t.label, detail: collisionText(t), advice: ADVICE[t.situation] ? tr(ADVICE[t.situation]) : '', targetKey: t.key });
		}
		if ((t.kind === 'arpa' || t.sim) && t.lost && settings.lostTargetAlarm && now - (wasDangerous.get(t.key) ?? 0) < settings.lostTargetMin * 60e3) {
			want.set('lost:' + t.key, { id: 'lost:' + t.key, level: 'warning', category: 'lost', title: t.label, detail: tr('A dangerous target stopped reporting. Last seen {d} away.', { d: fmtDist(t.range) }), advice: tr('Look out visually and on radar.'), targetKey: t.key });
		}
		if (settings.aisGuard && !t.lost && !t.moored) {
			for (let z = 0; z < 2; z++)
				if (inGuard(t, z) && t.aisClass !== 'ATON' && t.aisClass !== 'BASE')
					want.set(`gz${z}:${t.key}`, { id: `gz${z}:${t.key}`, level: 'alarm', category: 'guard', title: t.label, detail: tr('Vessel inside guard zone {z}, {d} away.', { z: z + 1, d: fmtDist(t.range) }), targetKey: t.key });
		}
	}
	for (const [k, t] of wasDangerous) if (now - t > Math.max(15, settings.lostTargetMin) * 60e3) wasDangerous.delete(k);

	// AIS-Kollisionsalarme aus Node-RED (gleiche Alarme wie Piezo, Mini Dash, Cabin Watch)
	for (const n of nr.aisAlarms) {
		const tg = targets.list.find((x) => x.kind === 'ais' && x.vessel?.mmsi === n.mmsi);
		const id = 'nr:' + n.key;
		want.set(id, {
			id,
			level: 'alarm',
			category: 'collision',
			title: tg?.label ?? n.name,
			detail: t('Passes {d} from you in {t}.', { d: fmtDist(n.cpa), t: mins(n.tcpa) }),
			advice: tg && ADVICE[tg.situation] ? tr(ADVICE[tg.situation]) : '',
			targetKey: tg?.key
		});
	}

	// Rigg-Last zu hoch: Alarm rechnet Node-RED (Cyclops-Sensoren, gleiche Grenze wie Mini Dash / Cabin Watch)
	for (const n of nr.rigAlarms) {
		const id = 'nr:' + n.key;
		want.set(id, {
			id,
			level: 'alarm',
			category: 'rig',
			title: n.side === 'port' ? t('Port shroud') : t('Starboard shroud'),
			detail: t('Rig load {v} t, alarm above {a} t.', { v: n.tons != null ? dec(n.tons, 2) : '—', a: nr.rig?.alarm != null ? dec(nr.rig.alarm, 1) : '?' }),
			advice: t('Ease the sails (reef, ease sheets) and check the rig.')
		});
	}

	// Starlink: nach einer Fahrt weit draußen (offNm) wieder in Küstennähe (backNm) → Ocean Mode zurückstellen (Pi prüft alle 5 min)
	if (starlink.warn)
		want.set('starlink', {
			id: 'starlink',
			level: 'warning',
			category: 'system',
			title: t('Starlink Ocean Mode still on?'),
			detail: t('{b} was more than {o} nm from land and is now within {d} nm of the coast.', { b: boatName(), o: starlink.offNm, d: starlink.distNm != null ? dec(starlink.distNm, 1) : starlink.backNm }),
			advice: t('Switch Starlink back from Ocean Mode in the Starlink app – otherwise data is billed per GB. Acknowledge here once done.')
		});

	// Ankerplatz-Logbuch: ein Boot aus einem früheren Ankerplatz liegt seit 1 h in der Nähe
	for (const { visit, meet } of openMeets()) {
		const where = meet.prev.map((p) => `${p.name || t('unknown anchorage')} (${dateFmt(p.from)})`).join(', ');
		want.set(`meet:${visit.id}:${meet.m}`, { id: `meet:${visit.id}:${meet.m}`, level: 'warning', category: 'social', title: meet.nm || meet.m, detail: t('Anchored near us again. Met before at: {w}.', { w: where }), advice: t('Details in Routes → Anchorages.') });
	}

	for (const n of openFriends())
		want.set(`friend:${n.id}`, { id: `friend:${n.id}`, level: 'warning', category: 'social', title: n.nm || n.m, detail: n.d != null ? t('Friend in AIS range, {d} away.', { d: fmtDist(n.d * NM) }) : t('Friend in AIS range.'), advice: t('Details in Routes → Anchorages → Boats.') });

	// Küstenwache (Pi, alle 10 s): Korridor-Alarm bordweit über Node-RED quittiert, Warnungen nur hier
	const cs = coastw.ok ? coastw.s : null;
	const cc = cs?.corridor;
	if (cc && cc.level !== 'ok' && cc.min != null && cc.m != null) {
		const id = cc.level === 'alarm' ? 'nr:coast' : 'coast:warn';
		want.set(id, {
			id,
			level: cc.level === 'alarm' ? 'alarm' : 'warning',
			category: 'coast',
			title: cc.kind === 'shallow' ? t('Shallow water ahead') : t('Land ahead'),
			detail: t('Reached in {m} min ({d}) on the current course and speed.', { m: Math.max(0, Math.round(cc.min)), d: fmtDist(cc.m) }),
			advice: t('Check chart, depth and radar and alter course. Entering a harbour? “Approach” (Instruments → Passage) silences it for 30 min.')
		});
	}
	if (cs?.lee)
		want.set('coast:lee', { id: 'coast:lee', level: 'warning', category: 'coast', title: t('Lee shore'), detail: t('Wind {w} kn blowing onto the coast {d} downwind.', { w: Math.round(cs.lee.tws), d: fmtDist(cs.lee.m) }), advice: t('Check anchor and swing room, keep an anchor watch and be ready to leave.') });
	if (cs?.anchorCirc)
		want.set('coast:anchor', {
			id: 'coast:anchor',
			level: 'warning',
			category: 'coast',
			title: t('Anchor circle near shore'),
			detail: cs.anchorCirc.clear >= 0 ? t('The swing circle (radius {r} m) comes within {c} m of the shore.', { r: cs.anchorCirc.rad, c: cs.anchorCirc.clear }) : t('The swing circle (radius {r} m) reaches over the shoreline.', { r: cs.anchorCirc.rad }),
			advice: t('Shorten the chain or re-anchor further out. Coastline accuracy is limited – check visually.')
		});
	if (cs?.drift)
		want.set('coast:drift', {
			id: 'coast:drift',
			level: 'warning',
			category: 'coast',
			title: cs.drift.kind === 'shallow' ? t('Drifting toward shallow water') : t('Drifting toward land'),
			detail: t('At the current drift ({s} kn) it is reached in {m} min.', { s: dec(cs.sog ?? 0, 1), m: Math.round(cs.drift.min) }),
			advice: t('Start the engine or anchor in time.')
		});

	// GPS-Überwachung aus Node-RED: Position verloren bzw. Positionssprung (Störung/Spoofing)
	const SPOOF: Record<string, (v: any) => string> = {
		src: (v) => t('GPS receivers {m} m apart', { m: v }),
		time: (v) => t('GPS time off by {s} s', { s: v }),
		cog: (v) => t('course over ground {d}° off the compass', { d: v }),
		spd: (v) => t('track speed {a} kn, SOG {b} kn', { a: v[0], b: v[1] })
	};
	for (const k of nr.gpsAlarms) {
		const id = 'nr:' + k;
		if (k === 'gps_spoof') {
			want.set(id, { id, level: 'alarm', category: 'gps', title: t('GPS spoofing suspected'), detail: (nr.gps?.spoof ?? []).map((x) => SPOOF[x.k]?.(x.v) ?? x.k).join(' · '), advice: t('Do not trust the chart position: cross-check with radar, depth and bearings.') });
			continue;
		}
		want.set(id, {
			id,
			level: 'alarm',
			category: 'gps',
			title: k === 'gps_lost' ? t('GPS position lost') : t('GPS position jump'),
			detail: k === 'gps_lost' ? t('No valid GPS position for {s} s.', { s: nr.gps?.age ?? '?' }) : t('Position jumped {m} m – possibly jamming or spoofing.', { m: nr.gps?.jumpM ?? '?' }),
			advice: k === 'gps_lost' ? t('Note the last position and time, steer by compass and log; check GPS antenna and SignalK.') : t('Do not trust the chart position: cross-check with radar, depth and bearings.')
		});
	}

	// Ankeralarm vom Pi: Node-RED prüft die Drift jede Sekunde mit der eigenen GPS-Position, auch ohne Internet
	const anc = nr.anchor;
	if (anc?.alarming)
		want.set('anchor', {
			id: 'anchor',
			level: 'alarm',
			category: 'anchor',
			title: t('Anchor alarm'),
			detail: anc.dist != null && anc.rad != null ? t('Boat is {d} from the anchor, radius {r}.', { d: fmtDist(anc.dist), r: fmtDist(anc.rad) }) : t('The anchor watch reports drift.'),
			advice: t('Check position and anchor, start the engine if needed.')
		});

	// Radar-Echos in Guard Zones (Zählung im Spoke-Worker)
	const rid = settings.radarId;
	const r = radar.byId[rid];
	const tx = r && isLive(rid);
	const hit: [boolean, boolean] = [false, false];
	for (let z = 0; z < 2; z++) {
		const g = settings.guard[z];
		if (!g.enabled || !tx) continue;
		if ((r?.guardCounts[z] ?? 0) >= g.sensitivity) {
			hit[z] = true;
			want.set(`gzr${z}`, { id: `gzr${z}`, level: 'alarm', category: 'guard', title: tr('Zone {n}', { n: z + 1 }), detail: tr('Radar echo inside guard zone {z} ({a}–{b}).', { z: z + 1, a: fmtDist(g.inner), b: fmtDist(g.outer) }), advice: tr('Check the radar picture. If it is sea clutter, raise the echo sensitivity in Alarms.') });
		}
	}
	for (const a of want.values()) {
		const m = a.id.match(/^gz(\d):/);
		if (m) hit[Number(m[1])] = true;
	}
	alarms.guardHit = hit;

	// MOB: bleibt aktiv, bis der MOB-Marker gelöscht wird
	if (own.pos)
		for (const m of tools.markers) {
			if (m.kind !== 'mob') continue;
			const [x, y] = toLocal(own.pos, m.pos);
			const id = m.shared ? `nr:mob_${m.id}` : `mob:${m.id}`; // bordweit: Quittung über Node-RED
			want.set(id, {
				id,
				level: 'alarm',
				category: 'mob',
				title: 'MOB',
				detail:
					tr('Bearing {b}°, distance {d}, {t} ago.', { b: Math.round((bearingOf(x, y) * 180) / Math.PI), d: fmtDist(Math.hypot(x, y)), t: mins((now - m.t) / 1000) }) +
					mobDrift(m.id),
				advice: tr('Keep visual contact, point at the person, call MAYDAY on VHF 16. Delete the MOB marker when recovered.')
			});
		}

	// Flachwasser (mit 0,3 m Hysterese)
	const lim = settings.shallowAlarm;
	const fresh = own.depth != null && now - own.depthT < 15000;
	if (lim > 0 && fresh && (own.depth! < lim || (alarms.active.some((a) => a.id === 'depth') && own.depth! < lim + 0.3)))
		want.set('depth', {
			id: 'depth',
			level: 'alarm',
			category: 'depth',
			title: tr('Depth {d} m', { d: dec(own.depth!, 1) }),
			detail: tr('Below the shallow-water limit of {l} m ({w}).', { l: dec(lim, 1), w: tr(own.depthKeel ? 'below keel' : 'below transducer') }),
			advice: tr('Slow down and check the chart.')
		});

	// Wachalarm (Totmann): Bestätigung alle n Minuten, 1 min vorher Vorwarnung
	if (settings.watchOn && settings.watchMin > 0) {
		const left = watch.last + settings.watchMin * 60e3 - now;
		if (left <= 0)
			want.set('watch', { id: 'watch', level: 'alarm', category: 'watch', title: tr('Watch check'), detail: tr('No watch confirmation for {t}.', { t: mins((now - watch.last) / 1000) }), advice: tr('Look around, check radar and AIS, then press “Watch OK”.') });
		else if (left <= Math.min(60e3, (settings.watchMin * 60e3) / 3)) // Vorwarnung (bei kurzen Intervallen kürzer)
			want.set('watch-pre', { id: 'watch-pre', level: 'warning', category: 'watch', title: tr('Watch check'), detail: tr('Confirm the watch within {t}.', { t: mins(left / 1000) }) });
	}

	// Squalls (markierte Regenzellen)
	if (tools.squalls.length) {
		const kept = pruneSqualls(tools.squalls, now);
		if (kept.length !== tools.squalls.length) tools.squalls = kept;
	}
	if (own.pos)
		tools.squalls.forEach((s, i) => {
			const e = squallEncounter(s, own.pos!, { course: own.cog, speed: own.sog }, now);
			if (e && e.tcpa > 0 && e.tcpa < settings.squallTcpaMin * 60 && e.cpa < settings.squallCpa)
				want.set(`squall:${s.id}`, { id: `squall:${s.id}`, level: 'warning', category: 'squall', title: `SQ${i + 1}`, detail: tr('Squall passes {d} from you in {t}.', { d: fmtDist(e.cpa), t: mins(e.tcpa) }), advice: tr('Reef early, secure the deck, close hatches.') });
		});

	// Aktive Navigation: Ankunft am Wegpunkt, Kursversatz (nur in Fahrt)
	const n = navNow();
	if (n) {
		const key = n.route ? `${n.route.id}:${n.idx}` : 'goto';
		if (n.c.dtw < settings.navArrive)
			want.set(`nav:arr:${key}`, {
				id: `nav:arr:${key}`, level: 'warning', category: 'nav', title: n.name,
				detail: n.last ? tr('Destination reached ({d} away).', { d: fmtDist(n.c.dtw) }) : tr('Arriving at the waypoint ({d}). Next: {b}°T for {n}.', { d: fmtDist(n.c.dtw), b: Math.round((gcBearingDeg(n.to, n.next!))), n: fmtDist(gcDistM(n.to, n.next!)) }),
				advice: n.last ? tr('Stop the navigation in the Routes tab.') : ''
			});
		if (n.c.xte != null && Math.abs(n.c.xte) > settings.navXte && (own.sog ?? 0) > 1 * KN_)
			want.set('nav:xte', {
				id: 'nav:xte', level: 'warning', category: 'nav', title: tr('Off course'),
				detail: tr('{d} {s} of the course line to {w}.', { d: fmtDist(Math.abs(n.c.xte)), s: tr(n.c.xte > 0 ? 'starboard' : 'port'), w: n.name }),
				advice: tr(n.c.xte > 0 ? 'Steer to port back to the line – or restart the navigation from here.' : 'Steer to starboard back to the line – or restart the navigation from here.')
			});
	}

	// Anomalie-Erkennung (Pi): Abweichung von gelernten Normalwerten, nur Hinweis
	for (const a of anomaly.alerts) {
		const id = 'anom:' + a.id;
		if (a.kind === 'waterFlow') { // bordweit über Node-RED (Taste quittiert überall)
			want.set('nr:water', { id: 'nr:water', level: 'alarm', category: 'anomaly', title: tr('Fresh water running out'), detail: tr('Tank drops {f} l/min (an open tap gives about {t} l/min). {l} l left – empty in about {m} min.', { f: dec(a.lpm, 1), t: dec(a.flow, 1), l: a.l, m: a.min }), advice: tr('Close all taps, check the shower, hoses and the water pump. Switch the pump off if unsure.') });
			continue;
		}
		const w = (title: string, detail: string, advice: string) => want.set(id, { id, level: 'warning', category: 'anomaly', title: tr(title), detail, advice: tr(advice) });
		if (a.kind === 'eng')
			w(a.dir === 'hi' ? 'Engine warmer than usual' : 'Engine cooler than usual', tr('{v} °C at {r} rpm – usually {b} °C at this speed.', { v: a.temp, r: a.rpm, b: a.base }),
				a.dir === 'hi' ? 'Check raw-water flow at the exhaust, strainer and impeller; reduce rpm.' : 'Thermostat may be stuck open – check when convenient.');
		else if (a.kind === 'dc')
			w(a.dir === 'hi' ? 'Power use higher than usual' : 'Power use lower than usual', tr('{v} W on average {h}:00–{h2}:00 – usually {b} W at this time.', { v: a.w, b: a.base, h: a.h, h2: (a.h + 1) % 24 }),
				a.dir === 'hi' ? 'Something may be left on or running constantly (pump, fridge, heater).' : 'A regular consumer may have stopped (fridge, freezer, watermaker).');
		else if (a.kind === 'rig')
			w(a.dir === 'lo' ? 'Rig tension lower than usual' : 'Rig tension higher than usual', tr('{v} t per shroud at rest – usually {b} t.', { v: dec(a.t, 2), b: dec(a.base, 2) }), 'Inspect shrouds, chainplates and turnbuckles.');
		else if (a.kind === 'water') w('Fresh water dropping at night', tr('{l} l used since 01:00 while the boat was at rest.', { l: a.l }), 'Check for leaks and whether the water pump keeps running.');
		else if (a.kind === 'waterFast') w('Fresh water dropping fast', tr('{l} l used within the last hour.', { l: a.l }), 'Check for open taps, a burst hose or leaks and whether the water pump keeps running.');
		else if (a.kind === 'fuel') w('Diesel dropping with engine off', tr('{l} l less than after the engine was stopped.', { l: a.l }), 'Check for diesel in the bilge and whether a heater or generator was running. Can also be the tank sensor.');
	}

	// Offizielle Seewetter-Warnungen (WMO/GMDSS) für Seegebiete in Bootsnähe
	for (const w of nearWarnings())
		want.set(`seawx:${w.area}`, {
			id: `seawx:${w.area}`, level: w.bft >= settings.seaAlarmBft ? 'alarm' : 'warning', category: 'seawx', title: tr('Weather warning for {b}', { b: boatName() }),
			// Gebietsname (z. B. „BOOT“ = Seegebiet vor Kalabrien) in den Text, nicht als Überschrift; ganze Warnung samt Wetterlage direkt in der Box
			detail: (w.nm ? tr('Sea area {a}, Beaufort {b}, {d} away:', { a: w.area, b: w.bft, d: fmtDist(w.nm * NM) }) : tr('Your sea area {a}, Beaufort {b}:', { a: w.area, b: w.bft })) + `\n${w.text.trim()}\n\n${w.pre}`
		});

	// System
	const sys = (id: string, level: Level, title: string, detail: string) => want.set(id, { id, level, category: 'system', title: tr(title), detail });
	if (sk.connected) {
		skOkAt = now;
		if (!skUpSince) skUpSince = now;
	} else skUpSince = 0;
	// beim Start / nach Neuverbindung erst die Daten abwarten, statt sofort zu warnen
	if (!sk.connected && now - skOkAt > SYS_GRACE && now - appStart > SYS_GRACE)
		sys('sys:sk', 'warning', 'SignalK disconnected', tr('No AIS and no own position – collision alarms are not working.'));
	else if (sk.connected && skUpSince && now - skUpSince > SYS_GRACE && !ownFresh())
		sys('sys:gps', 'warning', 'No GPS position', tr('Own position is missing – CPA and AIS alarms are not working.'));
	if (r) {
		if (Number(ctlValue(rid, 'power')) === 4) sys('sys:fault', 'alarm', 'Radar fault', tr('{r} reports a fault.', { r: r.name }));
		if (isTransmitting(rid) && now - r.lastSpoke > 8000 && now - appStart > 10000) sys('sys:spokes', 'warning', 'No radar image', tr('The radar is transmitting but no picture arrives.'));
		if (tx && (own.hdg == null || now - own.hdgT > 10000)) sys('sys:hdg', 'warning', 'No heading', tr('Radar picture is not stabilised, ARPA tracking is degraded.'));
	} else if (radar.error) sys('sys:radar', 'warning', 'Radar server offline', tr('No connection to the radar server on the Pi.'));
	// SignalK-Pi (dieser Server): Unterspannung, Drosselung, Hitze, Speicher, Platte, Dauerlast
	const pv = piVitals.self;
	const pc = nr.piCfg ?? { on: true, tempC: 75, memPct: 90, diskPct: 90, loadPerCpu: 1.5 }; // Node-RED nicht erreichbar: Vorgaben
	if (pc.on && pv?.v && now - pv.t < 10 * 60e3) {
		const v = pv.v;
		const iss = piIssues(v, pc);
		const TXT: Record<PiIssue, string> = {
			undervolt: tr('undervoltage – check power supply and cable'),
			throttled: tr('CPU is being throttled'),
			templimit: tr('temperature limit reached'),
			hot: tr('{v} °C (limit {l} °C)', { v: dec(v.tempC ?? 0, 0), l: pc.tempC }),
			mem: tr('memory {v} % used', { v: v.memPct ?? '?' }),
			disk: tr('disk {v} % full ({f} GB free)', { v: v.diskPct ?? '?', f: v.diskFreeGB ?? '?' }),
			load: tr('load {v} on {c} cores', { v: dec(v.load5 ?? 0, 1), c: v.cpus ?? '?' })
		};
		if (iss.length)
			want.set('sys:pi', { id: 'sys:pi', level: 'warning', category: 'system', title: tr('SignalK Pi problem'), detail: iss.map((k) => TXT[k]).join(' · '), advice: tr('Radar, AIS, Node-RED and this app run on this Pi. Check ventilation, power supply and free disk space (Setup → System).') });
	}
	// eigener AIS-Sender (Cortex): Node-RED bewertet nach den bordweiten Einstellungen
	const ax = nr.aistx;
	if (nr.ok && ax?.on && ax.iss.length)
		want.set('sys:aistx', { id: 'sys:aistx', level: 'warning', category: 'system', title: tr('AIS transmitter problem'), detail: ax.iss.map((k) => tr(k)).join(' · '), advice: tr(ax.iss.length === 1 && ax.iss[0] === 'antenna worse than usual' ? 'The antenna value is clearly above normal for SUKI: check plugs, cable (water, corrosion) and antenna before the Cortex reports a fault.' : 'Other boats may not see SUKI. Check the Cortex: silent mode, antenna and cable, GPS (tap AIS in the header).') });
	// AIS fehlt auf dem NMEA-2000-Bus, der Cortex hört aber Schiffe → MFD ohne AIS (Node-RED bewertet bordweit)
	const ab = nr.aisbus;
	if (nr.ok && ab?.on && ab.warn) {
		const n = Math.max(ab.feed?.rawTargets ?? 0, ab.cxTargets);
		const viaCortex = ab.feed?.source === 'cortex';
		want.set('sys:aisbus', { id: 'sys:aisbus', level: 'warning', category: 'system', title: tr('AIS missing on NMEA 2000 bus'), detail: tr('The Cortex receives {n} ships, but no AIS position has arrived on the NMEA 2000 bus for {m} min. The plotter (MFD) shows no AIS.', { n, m: ab.min }) + ' ' + tr(viaCortex ? 'This app now takes AIS directly from the Cortex.' : 'This app has no AIS either.'), advice: tr('Check the NMEA 2000 connection of the Cortex (cable, power, NMEA 2000 output in the Cortex settings) and the AIS display on the plotter.') });
	}
	if (settings.alarmPreset !== 'off' && now - Math.max(nr.t, appStart) > 3 * SYS_GRACE)
		sys('sys:nr', 'warning', 'AIS alarm offline', tr('No connection to the AIS alarm on the Pi (Node-RED) – AIS collision alarms are not working.'));

	// Abgleich aktiv ↔ gewünscht
	const next: Alarm[] = [];
	for (const a of alarms.active) {
		const w = want.get(a.id);
		if (w) {
			if (a.acked && now - (keptAcks[a.id] ?? now) > 3600e3) keepAck(a.id, true); // Langläufer: Quittung auffrischen
			next.push({ ...a, ...w, seen: now });
			want.delete(a.id);
		} else if (!NO_HOLD.has(a.category) && now - a.seen < HOLD_MS) next.push(a); // Nachlauf: kurz weg ≠ vorbei (System/Wache enden sofort)
		else {
			log(a, 'cleared');
			keepAck(a.id, false);
			if (a.acked && !NO_HOLD.has(a.category)) ackedAt.set(a.id, now);
		}
	}
	for (const id in dismissed) if (!want.has(id) && !next.some((a) => a.id === id) && now - appStart > 120e3) { keepDismiss(id, false); keepAck(id, false); } // Bedingung vorbei → beim nächsten Mal wieder melden
	for (const [id, w] of want) if (dismissed[id] && isDismissed(id, w.level, now)) want.delete(id);
	for (const w of want.values()) {
		const acked = now - (ackedAt.get(w.id) ?? 0) < ACK_MEMORY_MS || (w.level === 'warning' && now - (keptAcks[w.id] ?? 0) < ACK_KEEP_MS);
		const a: Alarm = { ...w, since: now, acked, seen: now };
		next.push(a);
		if (!acked) log(a, 'raised');
	}
	for (const [k, t] of ackedAt) if (now - t > ACK_MEMORY_MS) ackedAt.delete(k);
	// Quittung der Node-RED-Alarme gilt so, wie Node-RED sie meldet (läuft dort nach ackMinutes ab)
	for (const [k, t] of nrAckPending) if (now - t > 5000) nrAckPending.delete(k);
	for (const a of next) {
		if (a.id.startsWith('nr:')) a.acked = nr.acked.includes(a.id.slice(3)) || nrAckPending.has(a.id);
	}
	next.sort((a, b) => (a.level === b.level ? b.since - a.since : a.level === 'alarm' ? -1 : 1));
	alarms.active = next;

	// Ton
	if (!settings.alarmSound || now < alarms.mutedUntil) return;
	const unackedAlarm = next.some((a) => a.level === 'alarm' && !a.acked);
	const unackedWarn = next.some((a) => a.level === 'warning' && !a.acked);
	if (unackedAlarm && now - lastSound > 1100) {
		lastSound = now;
		const escalate = next.some((a) => a.category === 'watch' && a.level === 'alarm' && !a.acked && now - a.since > settings.watchEscalateMin * 60e3);
		playAlarm(escalate ? 1 : settings.alarmVolume);
	} else if (!unackedAlarm && unackedWarn && now - lastWarnSound > 15000) {
		lastWarnSound = now;
		playWarning(settings.alarmVolume);
	}
}

export function ackAlarm(id: string) {
	const a = alarms.active.find((x) => x.id === id);
	if (a && !a.acked) {
		a.acked = true;
		log(a, 'acked');
		if (a.level === 'warning') keepAck(a.id, true);
	}
	if (a?.category === 'watch') confirmWatch();
	if (a?.id.startsWith('nr:')) ackNr();
	if (id === 'starlink') ackStarlink();
	if (id.startsWith('meet:')) ackMeet(id.split(':')[1], id.split(':')[2]);
	if (id.startsWith('friend:')) ackNotice(id.slice(7));
}

/** Node-RED quittiert alle dort aktiven Alarme auf einmal (wie die Taste am Mini Dash) */
function ackNr() {
	const now = Date.now();
	for (const a of alarms.active) if (a.id.startsWith('nr:')) nrAckPending.set(a.id, now);
	nrAck();
}

/** Alarm/Warnung ganz ausblenden (quittiert dabei, z. B. Wache bestätigen); kommt erst nach Ende der Bedingung wieder */
export function dismissAlarm(id: string) {
	ackAlarm(id);
	keepDismiss(id, true);
	alarms.active = alarms.active.filter((a) => a.id !== id);
}

export function ackAll() {
	for (const a of alarms.active) {
		if (!a.acked) {
			a.acked = true;
			log(a, 'acked');
			if (a.level === 'warning') keepAck(a.id, true);
		}
		if (a.category === 'watch') confirmWatch();
		if (a.id.startsWith('meet:')) ackMeet(a.id.split(':')[1], a.id.split(':')[2]);
		if (a.id.startsWith('friend:')) ackNotice(a.id.slice(7));
	}
	if (alarms.active.some((a) => a.id.startsWith('nr:'))) ackNr();
}

export function muteFor(min: number) {
	alarms.mutedUntil = Date.now() + min * 60000;
}

export const GUARD_DEFAULT_OUTER = 0.75 * NM;
