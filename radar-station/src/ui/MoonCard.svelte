<script lang="ts">
	// Mond & Sonne am Schiffsort: Phase, Auf-/Untergänge, Mondlicht in der kommenden Nacht, Solunar-Zeiten, 24-h-Streifen
	import { moonPhase, phaseName, nextPhase, skyEvents, solunar, nightLight, sunAlt, moonAlt } from '../lib/astro';
	import { t, isDe } from '../lib/i18n.svelte';
	import { showTz } from '../watch/watch.svelte';
	import { dec } from '../lib/geo';
	import Icon from './Icon.svelte';

	let now = $state(Date.now());
	$effect(() => {
		const iv = setInterval(() => (now = Date.now()), 60e3);
		return () => clearInterval(iv);
	});
	// Bootsposition immer direkt aus SignalK (REST über den Pi), nicht aus dem Live-Stream oder Simulator; alle 10 min,
	// letzte bekannte Position im Browser gemerkt. Auf 0,1° gerundet, damit die Rechnung nicht bei jedem Fix neu läuft.
	type P = { lat: number; lon: number };
	const KEY = 'suki.moonPos';
	let pos = $state<P | null>(null);
	try {
		pos = JSON.parse(localStorage.getItem(KEY) ?? 'null');
	} catch {
		/* kein Speicher */
	}
	async function loadPos() {
		try {
			const v = (await (await fetch('/signalk/v1/api/vessels/self/navigation/position', { cache: 'no-store' })).json())?.value;
			if (!Number.isFinite(v?.latitude) || !Number.isFinite(v?.longitude)) return;
			pos = { lat: Math.round(v.latitude * 10) / 10, lon: Math.round(v.longitude * 10) / 10 };
			try {
				localStorage.setItem(KEY, JSON.stringify(pos));
			} catch {
				/* egal */
			}
		} catch {
			/* offline: letzte Position behalten */
		}
	}
	$effect(() => {
		loadPos();
		const iv = setInterval(loadPos, 600e3);
		return () => clearInterval(iv);
	});

	const W = 300, H = 70, SPAN = 24 * 3600e3, STEP = 15 * 60e3;
	const t0 = $derived(now - 2 * 3600e3);
	const ph = $derived(moonPhase(now));
	const full = $derived(nextPhase(now, 0.5));
	const nw = $derived(nextPhase(now, 0));
	const ev = $derived(pos ? skyEvents(t0 - 12 * 3600e3, t0 + SPAN + 12 * 3600e3, pos.lat, pos.lon) : []);
	const nextOf = (k: string) => ev.find((e) => e.kind === k && e.t > now)?.t ?? null;
	const night = $derived(pos ? nightLight(now, pos.lat, pos.lon) : null);
	const sol = $derived(solunar(ev).filter((p) => p.to > t0 && p.from < t0 + SPAN));
	const solNext = $derived(solunar(ev).filter((p) => p.to > now).slice(0, 4));

	const x = (tm: number) => Math.max(0, Math.min(W, ((tm - t0) / SPAN) * W));
	const yM = (h: number) => 34 - (h / 90) * 30; // Horizont bei y = 34
	const samples = $derived.by(() => {
		const p = pos;
		return p ? Array.from({ length: SPAN / STEP + 1 }, (_, i) => t0 + i * STEP).map((tm) => ({ tm, s: sunAlt(tm, p.lat, p.lon), m: moonAlt(tm, p.lat, p.lon) })) : [];
	});
	const moonPath = $derived(samples.map((p, i) => `${i ? 'L' : 'M'}${x(p.tm).toFixed(1)} ${yM(Math.max(-15, p.m)).toFixed(1)}`).join(' '));

	// Mondscheibe: helle Seite rechts bei zunehmendem Mond (Nordhalbkugel), Terminator als Halbellipse
	const R = 16;
	const discPath = (p: { phase: number; frac: number }) => {
		const sw = p.phase < 0.5 ? 1 : 0, rx = Math.abs(1 - 2 * p.frac) * R, term = p.frac > 0.5 ? sw : 1 - sw;
		return `M0 ${-R} A${R} ${R} 0 0 ${sw} 0 ${R} A${rx} ${R} 0 0 ${term} 0 ${-R} Z`;
	};
	const disc = $derived(discPath(ph));

	// Vorschau: die nächsten 4 Tage, je ab Mittag Bordzeit (Phase zur folgenden Mitternacht, Nacht danach, Auf-/Untergänge des Tages)
	const days4 = $derived.by(() => {
		const off = Date.parse(new Date(now).toLocaleString('en-US', { timeZone: showTz() }) + ' UTC') - Math.floor(now / 60e3) * 60e3;
		const noon = Math.floor((now + off) / 864e5) * 864e5 + 12 * 3600e3 - off;
		return [1, 2, 3, 4].map((k) => {
			const n = noon + k * 864e5, p = moonPhase(n + 12 * 3600e3);
			const e = pos ? skyEvents(n - 12 * 3600e3, n + 12 * 3600e3, pos.lat, pos.lon) : [];
			return {
				t: n,
				p,
				rise: e.find((x) => x.kind === 'moonrise')?.t ?? null,
				set: e.find((x) => x.kind === 'moonset')?.t ?? null,
				level: pos ? (nightLight(n, pos.lat, pos.lon)?.level ?? null) : null
			};
		});
	});
	const SHORT: Record<string, string> = { bright: 'Bright', moderate: 'Some', dim: 'Little', dark: 'Dark' };

	const loc = () => (isDe() ? 'de-DE' : 'en-GB');
	const hm = (ms: number | null) => (ms == null ? '–' : new Date(ms).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit', timeZone: showTz() }));
	const wd = (ms: number) => new Date(ms).toLocaleDateString(loc(), { weekday: 'short', timeZone: showTz() });
	const day = (ms: number | null) => (ms == null ? '–' : new Date(ms).toLocaleDateString(loc(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: showTz() }));
	const whm = (ms: number | null) => (ms == null ? '–' : (wd(ms) !== wd(now) ? wd(ms) + ' ' : '') + hm(ms));
	const LEVEL: Record<string, string> = { bright: 'Bright moonlight', moderate: 'Some moonlight', dim: 'Little moonlight', dark: 'Dark night' };
</script>

<!-- kompakt: Titel, Phase und heutige Nacht; alles Weitere zum Ausklappen -->
<details class="moon">
	<summary class="ph">
		<svg viewBox="-18 -18 36 36" class="sdisc" aria-hidden="true">
			<circle r={R} fill="var(--line)" />
			<path d={disc} fill="var(--text)" />
		</svg>
		<b>{t('Moon & night visibility')}</b>
		<span class="num small">{Math.round(ph.frac * 100)} %</span>
		{#if night}<span class="lvl {night.level}">{t(SHORT[night.level])}</span>{/if}
		<span class="chev"><Icon name="chevronRight" size={14} /></span>
	</summary>
	<div class="num small">{t(phaseName(ph.phase))}</div>
	<div class="top">
		<svg viewBox="-18 -18 36 36" class="disc" role="img" aria-label={t(phaseName(ph.phase))}>
			<circle r={R} fill="var(--line)" />
			<path d={disc} fill="var(--text)" />
			<circle r={R} fill="none" stroke="var(--muted)" stroke-width="0.8" />
		</svg>
		<div class="grid small">
			<span class="muted">{t('Full moon')}</span><span class="num">{day(full)}</span>
			<span class="muted">{t('New moon')}</span><span class="num">{day(nw)}</span>
			{#if pos}
				<span class="muted">{t('Moonrise / set')}</span><span class="num">{whm(nextOf('moonrise'))} / {whm(nextOf('moonset'))}</span>
				<span class="muted">{t('Sunrise / set')}</span><span class="num">{whm(nextOf('sunrise'))} / {whm(nextOf('sunset'))}</span>
			{/if}
		</div>
	</div>
	<div class="days">
		{#each days4 as d (d.t)}
			<div class="day">
				<span class="small"><b>{wd(d.t)}</b></span>
				<svg viewBox="-18 -18 36 36" class="mini" role="img" aria-label={t(phaseName(d.p.phase))}>
					<circle r={R} fill="var(--line)" />
					<path d={discPath(d.p)} fill="var(--text)" />
					<circle r={R} fill="none" stroke="var(--muted)" stroke-width="1" />
				</svg>
				<span class="num small">{Math.round(d.p.frac * 100)} %</span>
				{#if d.level}<span class="lvl {d.level}">{t(SHORT[d.level])}</span>{/if}
				{#if pos}<span class="muted num tiny" title={t('Moonrise / set')}>↑{hm(d.rise)} ↓{hm(d.set)}</span>{/if}
			</div>
		{/each}
	</div>
	{#if !pos}
		<div class="muted small">{t('No position – rise and set times and night visibility need the boat position.')}</div>
	{:else}
		{#if night}
			<div class="vis {night.level}">
				<b>{t(LEVEL[night.level])}</b>
				<span class="small">
					{night.moonFrom != null
						? t('Moon up {a}–{b} during darkness ({h} h)', { a: hm(night.moonFrom), b: hm(night.moonTo), h: dec(night.moonHours, 1) })
						: t('No moon during darkness')}
				</span>
				<span class="muted small num">{t('Dark {a}–{b}', { a: whm(night.from), b: whm(night.to) })}</span>
			</div>
		{:else}
			<div class="muted small">{t('No darkness in the next 24 h.')}</div>
		{/if}
		<svg viewBox="0 0 {W} {H}" class="strip" role="img" aria-label={t('Sun, moon and solunar times, next 24 h')}>
			{#each samples as p, i (p.tm)}
				{#if i && p.s < -0.833}<rect x={x(samples[i - 1].tm)} y="0" width={x(p.tm) - x(samples[i - 1].tm) + 0.5} height="48" fill="var(--line)" opacity={p.s < -6 ? 0.9 : 0.45} />{/if}
			{/each}
			<line x1="0" x2={W} y1={yM(0)} y2={yM(0)} stroke="var(--muted)" stroke-width="0.5" stroke-dasharray="2 2" />
			<path d={moonPath} fill="none" stroke="var(--accent)" stroke-width="2" />
			{#each sol as p (p.at)}
				<rect x={x(p.from)} y={p.major ? 51 : 54} width={x(p.to) - x(p.from)} height={p.major ? 8 : 5} rx="2" fill="var(--warn)" opacity={p.major ? 0.9 : 0.55} />
			{/each}
			{#each [0, 6, 12, 18, 24] as hh (hh)}<text x={Math.min(W - 12, Math.max(12, x(t0 + hh * 3600e3)))} y={H - 1} class="el">{hm(t0 + hh * 3600e3)}</text>{/each}
			<line x1={x(now)} x2={x(now)} y1="0" y2="60" stroke="var(--warn)" stroke-width="1.5" />
		</svg>
		<div class="ext small">
			{#each solNext as p (p.at)}
				<div><b>{p.major ? t('Major') : t('Minor')}</b> <span class="num">{whm(p.from)}–{hm(p.to)}</span></div>
			{/each}
		</div>
		<div class="muted small">{t('Curve: moon height, shaded: night. Solunar bars: major periods around moon overhead / underfoot (±1 h), minor around moonrise / moonset (±30 min).')}</div>
	{/if}
</details>

<style>
	.moon { padding: 8px 10px; background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; display: flex; flex-direction: column; gap: 6px; }
	.ph { display: flex; align-items: center; gap: 8px; cursor: pointer; list-style-position: outside; }
	.ph b { flex: 1; }
	.ph::-webkit-details-marker { display: none; }
	.ph { list-style: none; }
	.chev { display: grid; color: var(--muted); transition: transform 0.15s; }
	details[open] .chev { transform: rotate(90deg); }
	.sdisc { width: 20px; height: 20px; flex: none; }
	details.moon:not([open]) { gap: 0; }
	.small { font-size: 12px; }
	.top { display: flex; gap: 12px; align-items: center; }
	.disc { width: 44px; height: 44px; flex: none; }
	.grid { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; }
	.grid .num { white-space: nowrap; }
	.vis { display: flex; flex-direction: column; gap: 1px; padding: 5px 8px; border-radius: 8px; border-left: 3px solid var(--muted); background: var(--panel); }
	.vis.bright { border-left-color: var(--accent); }
	.vis.moderate { border-left-color: var(--ok, var(--accent)); }
	.vis.dark { border-left-color: var(--warn); }
	.days { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
	.day { display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 4px 2px; border-radius: 8px; background: var(--panel); }
	.mini { width: 26px; height: 26px; }
	.tiny { font-size: 10px; white-space: nowrap; }
	.lvl { font-size: 11px; padding: 0 5px; border-radius: 6px; border: 1px solid var(--muted); }
	.lvl.bright { border-color: var(--accent); color: var(--accent); }
	.lvl.moderate { border-color: var(--ok); color: var(--ok); }
	.lvl.dark { border-color: var(--warn); color: var(--warn); }
	.strip { width: 100%; height: auto; }
	.el { font-size: 9px; fill: var(--muted); text-anchor: middle; }
	.ext { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 10px; }
</style>
