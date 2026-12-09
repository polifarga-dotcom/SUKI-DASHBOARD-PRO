<script lang="ts">
	// Logbuch: zeichnet der Pi auf (stündlich + Ereignisse + Fahrten); hier suchen, filtern, sortieren, Notizen schreiben,
	// Einträge bearbeiten/löschen, drucken/PDF. Ein Datenfeed mit der Pro-App (Pi ↔ Supabase, Änderungen in beide Richtungen).
	import { t, isDe } from '../lib/i18n.svelte';
	import { dec, fmtLat, fmtLon } from '../lib/geo';
	import { wp, showTz } from '../watch/watch.svelte';
	import { watchNow, zoned, dayOf } from '../../pi/chart-proxy/watch.mjs';
	import Icon from './Icon.svelte';
	import { boatName } from '../data/boat.svelte';
	import LogTrips from './LogTrips.svelte';
	import LogEdit from './LogEdit.svelte';
	import { toEntry, matches, type Entry, type LogRow } from '../lib/logrow';

	let showTrips = $state(false);
	let editing = $state<Entry | null>(null);
	let q = $state(''); // Suche: ab 2 Zeichen im ganzen Logbuch
	let kinds = $state<'all' | 'n' | 'e' | 'h'>('all');
	let newest = $state(true);
	const API = '/tiles/api/log';
	let raw = $state<Entry[]>([]);
	const list = $derived.by(() => {
		const l = raw.filter((e) => (kinds === 'all' || e.k === kinds) && matches(q, text(e), e.by, e.sails));
		return newest ? l.reverse() : l;
	});
	let days = $state(1); // 0 = eigener Zeitraum von–bis
	const iso = (ms: number) => {
		const d = dayOf(ms, showTz());
		return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
	};
	let fromD = $state(iso(Date.now() - 7 * 864e5));
	let toD = $state(iso(Date.now()));
	/** Kalendertage in Bordzeit → [von, bis) in ms; bis = Ende des Tages */
	const at = (s: string, endOfDay = false) => {
		const [y, m, d] = s.split('-').map(Number);
		return y && m && d ? zoned(y, m, d, endOfDay ? 1440 : 0, showTz()) : NaN;
	};
	let note = $state('');
	let err = $state('');
	let busy = $state(false);

	async function load() {
		let from: number, to: number;
		if (days) [to, from] = [Date.now() + 60e3, Date.now() + 60e3 - days * 864e5];
		else [from, to] = [at(fromD), at(toD, true)];
		if (!(from < to)) return (err = t('Choose a start date before the end date.'));
		if (to - from > 400 * 864e5) return (err = t('At most 400 days at once.'));
		const search = q.trim().length >= 2;
		const r = await fetch(search ? `${API}/search?q=${encodeURIComponent(q.trim())}` : `${API}?from=${from}&to=${to}`).catch(() => null);
		if (!r?.ok) return (err = t('Logbook not reachable on the Pi.'));
		err = '';
		raw = ((await r.json()) as LogRow[]).map(toEntry); // ohne Trackpunkte (alle 2 min, in den Fahrten)
	}
	$effect(() => {
		void days, fromD, toD, q;
		load();
		const iv = setInterval(load, 60e3);
		return () => clearInterval(iv);
	});

	async function add() {
		const txt = note.trim();
		if (!txt) return;
		busy = true;
		const by = wp.doc ? (watchNow(wp.doc).now?.label ?? '') : '';
		const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ txt, by }) }).catch(() => null);
		busy = false;
		if (!r?.ok) return (err = t('Logbook not reachable on the Pi.'));
		note = '';
		load();
	}

	const tz = $derived(showTz());
	const fmt = (ms: number, o: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleString(isDe() ? 'de-DE' : 'en-GB', { timeZone: tz, ...o });
	const time = (ms: number) => fmt(ms, { hour: '2-digit', minute: '2-digit' });
	const day = (ms: number) => fmt(ms, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
	const n = (v: number | null, d = 1) => (v == null ? '—' : dec(v, d));
	const deg3 = (v: number | null) => (v == null ? '—' : String(v).padStart(3, '0') + '°');
	const text = (e: Entry) => (e.k === 'h' ? (e.txt ? `${t('Hourly entry')}: ${e.txt}` : t('Hourly entry')) : e.k === 'e' ? tEvent(e.txt ?? '') : (e.txt ?? ''));
	// Ereignistexte vom Pi sind englisch: bekannte Anfänge übersetzen, Rest (Namen, Werte) bleibt
	const EV: [RegExp, string][] = [[/^Alarm: /, 'Alarm: '], [/^Anchor set/, 'Anchor set'], [/^Anchor up/, 'Anchor up'], [/^Engine on/, 'Engine on'], [/^Engine off/, 'Engine off'], [/^Watch: /, 'Watch: '], [/^MAN OVERBOARD/, 'MAN OVERBOARD'], [/^Departed/, 'Departed'], [/^Arrived/, 'Arrived'], [/^Starlink: more than 12 nm from land – Ocean Mode may be needed/, 'Starlink: more than 12 nm from land – Ocean Mode may be needed'], [/^Starlink: back within 6 nm of land – switch Ocean Mode off/, 'Starlink: back within 6 nm of land – switch Ocean Mode off'], [/^Starlink: Ocean Mode reminder acknowledged/, 'Starlink: Ocean Mode reminder acknowledged']];
	function tEvent(s: string) {
		const m = EV.find(([re]) => re.test(s));
		return m ? s.replace(m[0], t(m[1])) : s;
	}
	const wind = (e: Entry) => (e.tws != null ? `${n(e.tws)} kn ${deg3(e.twd)}` : e.aws != null ? `${n(e.aws)} kn ${t('app.')}` : '—');

	/** druckbare Seite in neuem Fenster → Drucken bzw. „Als PDF sichern“ */
	function print() {
		const rows = [...list].reverse();
		const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
		let lastDay = '';
		const body = rows
			.map((e) => {
				const d = day(e.t);
				const head = d !== lastDay ? `<tr class="d"><td colspan="9">${esc(d)}</td></tr>` : '';
				lastDay = d;
				return `${head}<tr class="${e.k}"><td>${time(e.t)}</td><td>${esc(fmtLat(e.lat))}<br>${esc(fmtLon(e.lon))}</td><td>${deg3(e.cog)}</td><td>${n(e.sog)}</td><td>${esc(wind(e))}</td><td>${n(e.baro)}</td><td>${n(e.depth)}</td><td>${n(e.eng)}</td><td>${esc(text(e))}${e.by ? ` <i>(${esc(e.by)})</i>` : ''}</td></tr>`;
			})
			.join('');
		const w = window.open('', '_blank');
		if (!w) return;
		w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(t('Logbook'))} ${esc(boatName())}</title><style>
body{font:11px system-ui,sans-serif;margin:12mm}h1{font-size:16px}table{border-collapse:collapse;width:100%}
th,td{border-bottom:1px solid #ccc;padding:3px 5px;text-align:left;vertical-align:top}th{background:#eee}
tr.d td{background:#f6f6f6;font-weight:700;padding-top:8px}tr.n td:last-child{font-weight:600}tr.e td:last-child{color:#a40}
</style><h1>${esc(t('Logbook'))} ${esc(boatName())} · ${esc(day(rows[0]?.t ?? Date.now()))} – ${esc(day(rows.at(-1)?.t ?? Date.now()))} (${esc(tz)})</h1>
<table><tr><th>${esc(t('Time'))}</th><th>${esc(t('Position'))}</th><th>COG</th><th>SOG kn</th><th>${esc(t('Wind'))}</th><th>hPa</th><th>${esc(t('Depth'))} m</th><th>${esc(t('Engine h'))}</th><th>${esc(t('Entry'))}</th></tr>${body}</table>`);
		w.document.close();
		w.focus();
		w.print();
	}
</script>

<section>
	<div class="title">
		<b>{t('Logbook')}</b>
		<button class="mini" onclick={() => (showTrips = true)}><Icon name="route" size={14} /> {t('Trips')}</button>
		<button class="mini" onclick={print} disabled={!list.length} title={t('Print or save as PDF')}><Icon name="download" size={14} /> {t('Print / PDF')}</button>
	</div>
	<div class="muted small">{t('The Pi logs trips automatically (track every 2 min, an entry every hour while underway) and records alarms, anchor, engine, MOB and watch changes – even when no app is open. Same logbook as the Pro app.')}</div>
	<div class="noterow">
		<input bind:value={note} maxlength="500" placeholder={t('Note, e.g. reefed, sails, crew …')} onkeydown={(e) => e.key === 'Enter' && add()} />
		<button onclick={add} disabled={busy || !note.trim()}><Icon name="plus" size={14} /> {t('Add')}</button>
	</div>
	<div class="noterow">
		<Icon name="search" size={16} />
		<input type="search" bind:value={q} placeholder={t('Search the whole logbook …')} aria-label={t('Search')} />
		<button class="mini" onclick={() => (newest = !newest)} title={newest ? t('Newest first') : t('Oldest first')}><Icon name="sort" size={14} /> {newest ? t('Newest first') : t('Oldest first')}</button>
	</div>
	<div class="filters">
		{#if !q.trim()}
			<div class="seg">
				{#each [[1, '24 h'], [7, t('7 days')], [30, t('30 days')], [0, t('From–to')]] as [d, l] (d)}
					<button class:on={days === d} onclick={() => (days = d as number)}>{l}</button>
				{/each}
			</div>
		{/if}
		<div class="seg">
			{#each [['all', t('All')], ['n', t('Notes')], ['e', t('Events')], ['h', t('Hourly')]] as [k, l] (k)}
				<button class:on={kinds === k} onclick={() => (kinds = k as typeof kinds)}>{l}</button>
			{/each}
		</div>
	</div>
	{#if !days && !q.trim()}
		<div class="range">
			<label>{t('From')} <input type="date" bind:value={fromD} max={toD} /></label>
			<label>{t('To')} <input type="date" bind:value={toD} min={fromD} /></label>
		</div>
		<div class="muted small">{t('Calendar days in board time ({z}), up to 400 days; “Print / PDF” prints exactly this period.', { z: tz })}</div>
	{/if}
	{#if err}<div class="warn small">{err}</div>{/if}
</section>

{#if showTrips}<LogTrips onclose={() => (showTrips = false)} />{/if}
{#if editing}<LogEdit entry={editing} onclose={() => (editing = null)} onsaved={load} />{/if}

<section class="list">
	{#if q.trim().length >= 2}<div class="muted small">{t('{n} hits in the whole logbook', { n: list.length })}</div>{/if}
	{#each list as e (e.id)}
		<div class="e {e.k}">
			<div class="row">
				<span class="tm num" title={day(e.t)}>{q.trim() || days !== 1 ? `${fmt(e.t, { day: '2-digit', month: '2-digit' })} ` : ''}{time(e.t)}</span>
				<span class="tx">{text(e)}{#if e.by}<span class="muted"> · {e.by}</span>{/if}{#if e.sails}<span class="muted"> · {e.sails}</span>{/if}{#if e.sea != null}<span class="muted"> · {t('Sea state')} {e.sea}</span>{/if}</span>
				<button class="mini" onclick={() => (editing = e)} title={t('Edit entry')} aria-label={t('Edit entry')}><Icon name="edit" size={13} /></button>
			</div>
			<div class="muted small num">{fmtLat(e.lat)} {fmtLon(e.lon)} · {deg3(e.cog)} {n(e.sog)} kn · {t('Wind')} {wind(e)} · {n(e.baro)} hPa{#if e.depth != null} · {n(e.depth)} m{/if}{#if e.awa != null} · AWA {Math.abs(e.awa)}°{e.awa < 0 ? t('P') : t('S')}{/if}{#if e.air != null} · {t('Air')} {n(e.air)} °C{/if}{#if e.water != null} · {t('Water')} {n(e.water)} °C{/if}{#if e.soc != null} · SOC {e.soc} %{/if}{#if e.rpm != null} · {e.rpm} rpm{/if}{#if e.eng != null} · {n(e.eng)} h{/if}</div>
		</div>
	{:else}
		<div class="muted small">{t('No entries in this period yet.')}</div>
	{/each}
</section>

<style>
	section { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
	.title { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
	.small { font-size: 12px; }
	.mini { min-height: 28px; padding: 2px 8px; font-size: 12px; display: inline-flex; gap: 4px; align-items: center; }
	.noterow { display: flex; gap: 6px; align-items: center; }
	.noterow input { flex: 1; min-width: 0; font: inherit; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 5px 8px; min-height: 34px; }
	.seg { align-self: flex-start; }
	.range { display: flex; gap: 8px; flex-wrap: wrap; font-size: 13px; }
	.range label { display: flex; gap: 6px; align-items: center; }
	.range input { font: inherit; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 4px 6px; min-height: 32px; }
	.warn { color: var(--warn); }
	.list { gap: 0; }
	.e { padding: 6px 0; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 2px; }
	.row { display: flex; gap: 8px; align-items: baseline; }
	.tm { font-weight: 700; min-width: 44px; flex: none; }
	.filters { display: flex; gap: 8px; flex-wrap: wrap; }
	.tx { flex: 1; min-width: 0; font-size: 13px; }
	.e.h .tx { color: var(--muted); }
	.e.e .tx { color: var(--warn); font-weight: 600; }
	.e.n .tx { font-weight: 600; }
</style>
