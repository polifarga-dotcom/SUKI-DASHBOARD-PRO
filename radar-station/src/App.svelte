<script lang="ts">
	import { onMount } from 'svelte';
	import { settings } from './lib/settings.svelte';
	import { connectSignalK, reconnectSignalK, signalKSilence, own, sk, pruneVessels, ownFresh } from './data/signalk.svelte';
	import { connectMayara, resumeMayara, radar } from './data/mayara.svelte';
	import { computeTargets, ui } from './collision/targets.svelte';
	import { evaluateAlarms, alarms, ackAll, ackAlarm, muteFor, watch, confirmWatch, setWatch } from './alarms/alarms.svelte';
	import { unlockAudio } from './alarms/audio';
	import { startAlarmSync } from './alarms/alarmsync.svelte';
	import { startNodeRed, nr, mobSet } from './data/nodered.svelte';
	import { startAnchorLog } from './chart/anchorlog.svelte';
	import { startStarlink, slUsage } from './data/starlink.svelte';
	import StarlinkData from './ui/StarlinkData.svelte';
	import StatusPop from './ui/StatusPop.svelte';
	import { startCoastWatch } from './data/coastwatch.svelte';
	import { startSeaWarn } from './data/seawarn.svelte';
	import { startAnomaly } from './data/anomaly.svelte';
	import { startVitals } from './data/vitals.svelte';
	import { loadMapBoxes } from './data/devprefs.svelte';
	import MapBoxes from './ui/MapBoxes.svelte';
	import SteerCross from './ui/SteerCross.svelte';
	import { loadBoat, boat, boatName } from './data/boat.svelte';
	import { startSim } from './sim/simulator';
	import { tools, addMarker } from './radar/tools.svelte';
	import { fmtDeg, fmtSpeed, fmtLat, fmtLon, dec } from './lib/geo';
	import RadarPane from './ui/RadarPane.svelte';
	import TargetsTab from './ui/TargetsTab.svelte';
	import RadarTab from './ui/RadarTab.svelte';
	import AlarmsTab from './ui/AlarmsTab.svelte';
	import SetupScreen from './ui/SetupScreen.svelte';
	import SystemScreen from './ui/SystemScreen.svelte';
	import InventoryScreen from './ui/InventoryScreen.svelte';
	import { inv, loadInventory, itemState } from './data/inventory.svelte';
	import LayersTab from './ui/LayersTab.svelte';
	import RadioTab from './ui/RadioTab.svelte';
	import InstrumentsTab from './ui/InstrumentsTab.svelte';
	import WatchTab from './ui/WatchTab.svelte';
	import LogTab from './ui/LogTab.svelte';
	import RoutesTab from './ui/RoutesTab.svelte';
	import { startRoutes } from './chart/routes.svelte';
	import { startNav } from './chart/nav.svelte';
	import WatchCalendar from './ui/WatchCalendar.svelte';
	import { wp, startWatchPlan, showTz } from './watch/watch.svelte';
	import { watchNow, hhmm } from '../pi/chart-proxy/watch.mjs';
	import Icon from './ui/Icon.svelte';
	import AlarmBar from './ui/AlarmBar.svelte';
	import { loadProviders, loadPresets } from './chart/layers.svelte';
	import { loadWxModels, tickWx, ensureWx } from './chart/weather.svelte';
	import { ensureAnchorages, loadOwn } from './chart/anchorages.svelte';
	import { ensureCoast } from './chart/coast.svelte';
	import { chartCfg } from './chart/layers.svelte';
	import { nextTheme, nextThemeLabel } from './lib/themeCycle';
	import { t, timeFmt } from './lib/i18n.svelte';

	let clock = $state(new Date());
	/** neuere App-Version auf dem Pi (version.txt ≠ eigene Build-Kennung) */
	let updateReady = $state(false);
	// Status-Tafel über der Karte zum angetippten Kopfzeilen-Chip (nochmal tippen oder X schließt)
	let pop = $state<null | 'sk' | 'gps' | 'rdr' | 'sl' | 'ais' | 'sum'>(null);
	const togglePop = (k: 'sk' | 'gps' | 'rdr' | 'sl' | 'ais' | 'sum') => (pop = pop === k ? null : k);

	$effect(() => {
		document.documentElement.dataset.theme = settings.theme;
	});

	onMount(() => {
		connectSignalK();
		connectMayara();
		loadProviders().then(loadPresets);
		loadWxModels();
		loadOwn();
		loadBoat();
		const stopSync = startAlarmSync();
		const stopNr = startNodeRed();
		const stopWatch = startWatchPlan();
		const stopRoutes = startRoutes();
		const stopNav = startNav();
		const stopStarlink = startStarlink();
		const stopCoast = startCoastWatch();
		const stopSea = startSeaWarn();
		const stopAnom = startAnomaly();
		const stopVitals = startVitals();
		loadMapBoxes();
		const stopAnchLog = startAnchorLog();
		if (settings.sim) setTimeout(startSim, 1500);
		const t1 = setInterval(() => computeTargets(), 500);
		const t2 = setInterval(() => {
			evaluateAlarms();
			tickWx();
			if (settings.chart) ensureWx(own.pos, tools.viewBBox); // Position ist nicht tief reaktiv → hier regelmäßig prüfen (billig)
			if (settings.chart && chartCfg.layers.some((l) => l.id === 'anch' && l.on)) ensureAnchorages(tools.viewBBox);
			if (settings.chart && chartCfg.layers.some((l) => l.id === 'coast' && l.on)) ensureCoast(tools.viewBBox);
			clock = new Date();
		}, 1000);
		// Kielspur vom Pi
		// Kielspur: einmal komplett, danach nur neue Punkte anhängen (spart Daten und Rechenzeit)
		let trackHours = 0;
		const loadTrack = async () => {
			if (settings.trackHours <= 0) return (tools.track = []);
			const full = trackHours !== settings.trackHours || !tools.track.length;
			const last = tools.track.at(-1)?.[0] ?? 0;
			try {
				const r = await fetch(full ? `/tiles/api/track?hours=${settings.trackHours}` : `/tiles/api/track?since=${last}`, { cache: 'no-store' });
				if (!r.ok) return;
				const pts: [number, number, number][] = await r.json();
				trackHours = settings.trackHours;
				// letzter Punkt der Antwort ist ggf. die aktuelle Position (nicht gespeichert) → vorher entfernen
				const cut = Date.now() - settings.trackHours * 3600e3;
				const base = full ? [] : tools.track.slice(0, -1);
				tools.track = [...base, ...pts].filter((p) => p[0] >= cut);
			} catch {
				/* offline */
			}
		};
		loadTrack();
		// Update-Erkennung: alle 5 min und beim Zurückkommen aus dem Hintergrund
		const checkVersion = async () => {
			try {
				const r = await fetch('/version.txt', { cache: 'no-store' });
				if (r.ok) updateReady = (await r.text()).trim() !== __BUILD__;
			} catch {
				/* offline */
			}
		};
		checkVersion();
		const t5 = setInterval(checkVersion, 300000);
		document.addEventListener('visibilitychange', () => !document.hidden && checkVersion());
		const t4 = setInterval(loadTrack, 15000);
		const t3 = setInterval(() => {
			pruneVessels();
			loadProviders();
		}, 60000);
		window.addEventListener('pointerdown', unlockAudio, { once: false, passive: true });
		window.addEventListener('keydown', onKey);
		// iPad/Safari: nach Hintergrund oder Display-aus sind Verbindungen oft tot → alles frisch verbinden
		let hiddenAt = 0;
		const onVis = () => {
			if (document.hidden) hiddenAt = Date.now();
			else if (Date.now() - hiddenAt > 10000 || signalKSilence() > 10) {
				// SignalK nur neu verbinden, wenn wirklich nichts mehr kommt (Neuverbindung = ~2 MB Startdaten)
				setTimeout(() => {
					if (signalKSilence() > 3) reconnectSignalK();
				}, 3000);
				resumeMayara();
				tools.resume++;
				loadProviders();
			}
		};
		document.addEventListener('visibilitychange', onVis);
		window.addEventListener('pageshow', onVis);
		window.addEventListener('online', onVis);
		return () => {
			clearInterval(t1);
			clearInterval(t2);
			clearInterval(t3);
			clearInterval(t4);
			clearInterval(t5);
			stopSync();
			stopNr();
			stopWatch();
			stopRoutes();
			stopNav();
			stopStarlink();
			stopCoast();
			stopSea();
			stopAnom();
			stopVitals();
			stopAnchLog();
			window.removeEventListener('keydown', onKey);
			document.removeEventListener('visibilitychange', onVis);
			window.removeEventListener('pageshow', onVis);
			window.removeEventListener('online', onVis);
		};
	});

	function onKey(e: KeyboardEvent) {
		if ((e.target as HTMLElement)?.closest('input, select, textarea')) return;
		const k = e.key;
		if (k === ' ') {
			ackAll();
			e.preventDefault();
		} else if (k === 'm' || k === 'M') muteFor(5);
		else if (k === 'o' || k === 'O') settings.orientation = settings.orientation === 'head' ? 'north' : settings.orientation === 'north' ? 'course' : 'head';
		else if (k === 'p' || k === 'P') settings.motion = settings.motion === 'center' ? 'lookahead' : settings.motion === 'lookahead' ? 'custom' : 'center';
		else if (k === 'a' || k === 'A') tools.tapMode = tools.tapMode === 'acquire' ? 'select' : 'acquire';
		else if (k === 'c' || k === 'C') document.querySelector<HTMLButtonElement>('.pane button[data-act="center-ship"]')?.click();
		else if (k === 'e' || k === 'E') tools.tapMode = tools.tapMode === 'ebl' ? 'select' : 'ebl';
		else if (k === '1' || k === '2') {
			tools.activeEbl = Number(k) - 1;
			tools.ebl[tools.activeEbl].on = !tools.ebl[tools.activeEbl].on;
		} else if (k === 'Escape') {
			tools.tapMode = 'select';
			tools.align = null;
			tools.measure = null;
			tools.menu = null;
			tools.cursor = null;
			ui.selected = null;
		} else if (k === 'n' || k === 'N') cycleTheme();
		else if (k === 'Tab') {
			settings.sidePanel = !settings.sidePanel;
			e.preventDefault();
		} else if (k === '+' || k === '=' || k === '-') {
			// an das erste Radarfenster weiterreichen
			document.querySelector<HTMLButtonElement>(`.pane button[data-act="${k === '-' ? 'range-in' : 'range-out'}"]`)?.click();
		}
	}

	const unacked = $derived(alarms.active.filter((a) => !a.acked).length);
	const ackedOnly = $derived(!unacked && alarms.active.length > 0); // quittiert, noch aktiv → gelbe Glocke statt Banner
	// Handy (schmal): Kopfzeile mit Sammelstatus und Mehr-Menü statt aller Knöpfe
	const NARROW = '(max-width: 700px)';
	let narrow = $state(typeof matchMedia !== 'undefined' && matchMedia(NARROW).matches);
	let menuOpen = $state(false);
	$effect(() => {
		const mq = matchMedia(NARROW);
		const on = () => ((narrow = mq.matches), (menuOpen = false));
		mq.addEventListener('change', on);
		return () => mq.removeEventListener('change', on);
	});
	/** schlechtester Zustand der Statusfelder; Radar aus zählt nicht (vor Anker normal) */
	const sumLvl = $derived.by(() => {
		if (!sk.connected || !nav.pos) return 'bad';
		const ax = nr.ok ? nr.aistx : null;
		if (!nav.fresh || (ax && ax.iss.length) || (slUsage.u && !slUsage.u.online)) return 'warn';
		return 'ok';
	});
	const nav = $derived.by(() => {
		clock;
		const depthFresh = own.depth != null && Date.now() - own.depthT < 15000;
		return { pos: own.pos, hdg: own.hdg, cog: own.cog, sog: own.sog, fresh: ownFresh(), depth: depthFresh ? own.depth : null, shallow: depthFresh && settings.shallowAlarm > 0 && own.depth! < settings.shallowAlarm };
	});

	// MOB: gedrückt halten (0,8 s), damit es nicht versehentlich auslöst
	let mobTimer: ReturnType<typeof setTimeout> | undefined;
	let mobHold = $state(false);
	function mobDown() {
		mobHold = true;
		mobTimer = setTimeout(() => {
			mobHold = false;
			// bordweit über Node-RED (Mini Dash, Cabin Watch, Piezo, alle Geräte); ohne Verbindung nur hier
			if (own.pos) {
				const p = { ...own.pos };
				mobSet(p).then((ok) => ok || addMarker(p, 'mob'));
			}
			settings.sidePanel = true;
			settings.sideTab = 'alarms';
		}, 800);
	}
	function mobUp() {
		mobHold = false;
		clearTimeout(mobTimer);
	}
	// Mond-/Sonnenknopf: Tag → Dämmerung → Nacht → Tag (Sonne, sobald es dunkel ist)
	// Küsten-Ebenen für den Nacht-Zyklus; beim Wechsel in die Nacht gemerkt und am Tag wiederhergestellt
	const COASTS = ['coast_offline', 'coast'];
	const coastLayers = () => chartCfg.layers.filter((l) => COASTS.includes(l.id));
	const coastOn = () => coastLayers().some((l) => l.on);
	let coastBefore: string[] | null = null;
	const cycleTheme = () => {
		const n = nextTheme(settings.theme, coastOn());
		if (n.coast === 'on') {
			coastBefore = coastLayers().filter((l) => l.on).map((l) => l.id);
			if (!coastOn()) { const c = coastLayers().find((l) => l.id === 'coast_offline') ?? coastLayers()[0]; if (c) c.on = true; }
		} else if (n.coast === 'off') for (const l of coastLayers()) l.on = false;
		else if (n.coast === 'restore' && coastBefore) {
			for (const l of coastLayers()) l.on = coastBefore.includes(l.id);
			coastBefore = null;
		}
		settings.theme = n.theme;
	};
	const themeNext = $derived(nextThemeLabel(settings.theme, coastOn()));
	const dualRadar = $derived(settings.dualRange && radar.list.length > 1);
	// Karten-Split: Bild B ohne Radar, eigener Ebenen-Satz (Radar-Split hat Vorrang)
	const chartSplit = $derived(!dualRadar && settings.chart && settings.chartSplit === 'split');
	const dual = $derived(dualRadar || chartSplit);
	const swipeOn = $derived(!dual && settings.chart && settings.chartSplit === 'swipe');
	/** Split-Knopf: Aus → Karte A/B → Wischvergleich → Radar A/B (bei zwei Radaren) → Aus */
	/** Ansicht der Kartenecke: Vollbild, Split (Karte A/B), Swipe-Vergleich, Radar A/B (nur mit 2 Radaren) */
	const viewMode = $derived(dualRadar ? 'radar' : chartSplit ? 'split' : swipeOn ? 'swipe' : 'full');
	function setView(m: 'full' | 'split' | 'swipe' | 'radar') {
		settings.dualRange = m === 'radar';
		settings.chartSplit = m === 'split' || m === 'swipe' ? m : 'off';
		if (m === 'split' || m === 'swipe') settings.chart = true;
	}
	// Split an → Seitenleiste zu (mehr Platz für zwei Radarbilder), Split aus → wieder auf; danach frei umschaltbar
	let prevDual = settings.dualRange;
	$effect(() => {
		const d = settings.dualRange;
		if (d !== prevDual) settings.sidePanel = !d;
		prevDual = d;
	});
	const wNow = $derived(wp.doc ? watchNow(wp.doc, clock.getTime()) : null);
	const chipAt = $derived(wNow?.at != null ? hhmm(wNow.at, showTz()) : ''); // Ortszeit, Plan in UTC
	const chipNext = $derived(wNow?.next?.label ?? '');
	/** voller Name als Tooltip, wo das Tab-Label gekürzt ist */
	const TAB_FULL: Record<string, string> = { instruments: 'Instruments', settings: 'Settings', radio: 'Fusion radio', log: 'Logbook' };
	const tabs = [
		['instruments', 'gauge', 'Instr.'], // kurz: 9 Tabs à ~38 px
		['targets', 'list', 'Targets'],
		['radar', 'radar', 'Radar'],
		['layers', 'layers', 'Layers'],
		['routes', 'route', 'Routes'],
		['alarms', 'bell', 'Alarms'],
		['watch', 'users', 'Watch'],
		['log', 'book', 'Log'],
		['radio', 'radio', 'Radio']
	] as const;
	// Setup liegt im großen Kartenbereich (zu lang für die Seitenleiste)
	let setupOpen = $state(false);
	let systemOpen = $state(false); // Batterien, Solar, Tanks, Shelly – ebenfalls im Kartenbereich
	let invOpen = $state(false); // Lagerhaltung, ebenfalls im Kartenbereich
	let invAt = $state<string | null>(null);
	loadInventory();
	/** NFC-Tag an Kiste/Schrank: Link …#inv=<id> öffnet die Lagerhaltung mit diesem Ort */
	function invFromHash() {
		const m = /^#inv=([\w-]{4,40})$/.exec(location.hash);
		if (!m) return;
		history.replaceState(null, '', location.pathname + location.search);
		invAt = m[1];
		invOpen = true;
		setupOpen = systemOpen = false;
	}
	invFromHash();
	const invFlags = $derived(inv.items.filter((a) => itemState(a).flag).length);
	if ((settings.sideTab as string) === 'settings') settings.sideTab = 'instruments'; // alte gespeicherte Auswahl
</script>

<svelte:window onhashchange={invFromHash} />
<div class="app">
		{#snippet chips()}
			<button class="pill chipbtn" aria-pressed={pop === 'sk'} onclick={() => togglePop('sk')} class:ok={sk.connected} title={sk.connected ? t('SignalK connected') : t('SignalK disconnected')}>SK</button>
			<button class="pill chipbtn" aria-pressed={pop === 'gps'} onclick={() => togglePop('gps')} class:ok={nav.fresh} class:warn={!nav.fresh && !!nav.pos} title={nav.fresh ? t('GPS position current') : nav.pos ? t('GPS position outdated') : t('No GPS position')}>GPS</button>
			<button class="pill chipbtn" aria-pressed={pop === 'rdr'} onclick={() => togglePop('rdr')} class:ok={radar.list.length > 0} title={radar.list.length ? t('Radar connected') : t('No radar connected')}>RDR</button>
			{#if nr.ok && nr.aistx}{@const ax = nr.aistx}<button class="pill chipbtn" class:ok={!!ax.data && !ax.iss.length} class:warn={ax.iss.length > 0} aria-pressed={pop === 'ais'} onclick={() => togglePop('ais')} title={ax.iss.length ? t('AIS transmitter problem') : ax.data ? t('AIS transmitter OK') : t('No AIS transmitter status')}>AIS</button>{/if}
			{#if slUsage.u}<button class="pill chipbtn" class:ok={slUsage.u.online} class:warn={slUsage.u.reachable && !slUsage.u.online} aria-pressed={pop === 'sl'} onclick={() => togglePop('sl')} title={slUsage.u.online ? t('Starlink online · {ms} ms', { ms: Math.round(slUsage.u.latencyMs ?? 0) }) : slUsage.u.reachable ? t('Starlink offline') : t('Starlink dish not reachable')}>SL</button>{/if}
			{#if settings.sim}<span class="pill sim">SIM</span>{/if}
		{/snippet}
		<!-- Wachalarm: eingeschaltet = Bestätigen mit Countdown + Aus-Knopf (auf dem Handy immer in der Kopfzeile) -->
		{#snippet watchGrp()}
			{@const left = Math.round((watch.last + settings.watchMin * 60e3 - clock.getTime()) / 1000)}
			<span class="watchgrp">
				<button class="watchbtn num" class:due={left <= Math.min(60, settings.watchMin * 20)} class:over={left <= 0} onclick={confirmWatch} title={t('Confirm the watch')}>
					<Icon name="eye" /> {narrow ? '' : t('Watch OK')} {left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : ''}
				</button>
				<button class="watchoff" onclick={() => setWatch(false)} title={t('Switch watch alarm off')} aria-label={t('Switch watch alarm off')}><Icon name="x" /></button>
			</span>
		{/snippet}
		<!-- Werkzeuge: Desktop als Symbolknöpfe in der Zeile, Handy beschriftet im Mehr-Menü -->
		{#snippet toolBtns(lbl: boolean)}
			{#if lbl && updateReady}<button class="update" onclick={() => location.reload()}>{t('Update available')}</button>{/if}
			{#if wNow?.on}
				<button class="wchip num" class:soon={wNow.soon} onclick={() => (wp.calendar = true)} title={t('Watch calendar')}>
					<Icon name="users" size={16} />
					{#if wNow.soon}{t('Change {t} → {n}', { t: chipAt, n: chipNext })}{:else}{wNow.now?.label || '—'} <span class="muted">{t('until {t}', { t: chipAt })}</span>{/if}
				</button>
			{/if}
			{#if !settings.watchOn}
				<button onclick={() => setWatch(true)} title={t('Switch watch alarm on ({m} min)', { m: settings.watchMin })} aria-label={t('Switch watch alarm on ({m} min)', { m: settings.watchMin })}><Icon name="eye" />{#if lbl}<span>{t('Switch watch alarm on ({m} min)', { m: settings.watchMin })}</span>{/if}</button>
			{:else if !narrow}
				{@render watchGrp()}
			{/if}
			<button class:on={settings.theme === 'night'} onclick={cycleTheme} title={t(themeNext)} aria-label={t(themeNext)}><Icon name={settings.theme === 'day' ? 'moon' : 'sun'} />{#if lbl}<span>{t(themeNext)}</span>{/if}</button>
			{#if settings.alarmPreset === 'off' && nr.src !== 'cortex'}<button class="aisoff" onclick={() => { settings.sidePanel = true; settings.sideTab = 'alarms'; }} title={t('AIS collision alarms are off – tap to change')}>{t('AIS ALARM OFF')}</button>{/if}
		{/snippet}
		{#snippet mute(lbl = false)}
			<button class="mutebtn" class:muted={!settings.alarmSound} onclick={() => { unlockAudio(); settings.alarmSound = !settings.alarmSound; }} title={settings.alarmSound ? t('Mute all alarm sounds') : t('Switch alarm sounds on')} aria-label={settings.alarmSound ? t('Mute all alarm sounds') : t('Switch alarm sounds on')} aria-pressed={!settings.alarmSound}>
				<Icon name={settings.alarmSound ? 'volume' : 'volumeOff'} />{#if !settings.alarmSound && !narrow}<span>{t('MUTED')}</span>{:else if lbl}<span>{t('Mute all alarm sounds')}</span>{/if}
			</button>
		{/snippet}
		{#snippet bell()}
			<button class="alarmbtn" class:hot={unacked > 0} class:quiet={ackedOnly} onclick={() => { settings.sidePanel = true; settings.sideTab = 'alarms'; }} aria-label={t('Alarms')}>
				<Icon name="bell" />{#if unacked}<span class="badge">{unacked}</span>{/if}
			</button>
		{/snippet}
		{#snippet panelSetup(lbl: boolean)}
			<button class:on={systemOpen} onclick={() => ((systemOpen = !systemOpen), (setupOpen = invOpen = false))} title={t('System: batteries, solar, tanks, switches')} aria-label={t('System')} aria-pressed={systemOpen}><Icon name="battery" />{#if lbl}<span>{t('System')}</span>{/if}</button>
			<button class:on={invOpen} class="invbtn" onclick={() => ((invOpen = !invOpen), (setupOpen = systemOpen = false))} title={t('Inventory: stores and spare parts on board')} aria-label={t('Inventory')} aria-pressed={invOpen}><Icon name="box" />{#if invFlags}<span class="badge" title={t('Items below minimum stock or expiring')}>{invFlags}</span>{/if}{#if lbl}<span>{t('Inventory')}</span>{/if}</button>
			<button class:on={setupOpen} onclick={() => ((setupOpen = !setupOpen), (systemOpen = invOpen = false))} title={t('Settings')} aria-label={t('Settings')} aria-pressed={setupOpen}><Icon name="gear" />{#if lbl}<span>{t('Settings')}</span>{/if}</button>
			<button class:on={settings.sidePanel} onclick={() => (settings.sidePanel = !settings.sidePanel)} title={t('Side panel (Tab)')} aria-label={t('Side panel')}><Icon name="panel" />{#if lbl}<span>{t('Side panel')}</span>{/if}</button>
		{/snippet}
		{#snippet mob()}
			<button class="mob" class:hold={mobHold} onpointerdown={mobDown} onpointerup={mobUp} onpointerleave={mobUp} onpointercancel={mobUp} title={t('Man overboard – hold')} aria-label={t('Man overboard – hold')}>MOB</button>
		{/snippet}

	<header class="top">
		<div class="brand"><Icon name="radar" size={20} /> <b>{boat.p ? boatName() : ''}</b></div>
		<div class="nav num">
			<span><i>HDG</i> {fmtDeg(nav.hdg)}</span>
			<span><i>COG</i> {fmtDeg(nav.cog)}</span>
			<span><i>SOG</i> {fmtSpeed(nav.sog)}</span>
			<span class:shallow={nav.shallow}><i>{t('DPT')}</i> {nav.depth != null ? `${dec(nav.depth, 1)} m` : '—'}</span>
			<span class="pos" class:stale={!nav.fresh}><span>{fmtLat(nav.pos?.lat)}</span> <span>{fmtLon(nav.pos?.lon)}</span></span>
		</div>
		{#if narrow}
			<!-- Handy: nur MOB, Sammelstatus, laufende Wache, Stumm (wenn aus), Glocke; der Rest im Mehr-Menü -->
			<div class="status">
				{@render mob()}
				<button class="pill chipbtn" class:ok={sumLvl === 'ok'} class:warn={sumLvl === 'warn'} aria-pressed={pop === 'sum'} onclick={() => togglePop('sum')} title={t('Status')}>{t('STATUS')}</button>
				{#if settings.watchOn}{@render watchGrp()}{/if}
				{#if !settings.alarmSound}{@render mute()}{/if}
				{@render bell()}
				<button class:on={menuOpen} onclick={() => (menuOpen = !menuOpen)} aria-label={t('More')} aria-expanded={menuOpen} title={t('More')}><Icon name="list" />{#if updateReady}<span class="badge sm">!</span>{/if}</button>
			</div>
		{:else}
			<div class="status">
				{#if updateReady}<button class="update" onclick={() => location.reload()} title={t('A newer version is on the Pi – tap to load it')}>{t('Update available')}</button>{/if}
				{@render mob()}
				{@render chips()}
				<span class="num clock">{timeFmt(clock)}</span>
				{@render toolBtns(false)}
				{@render mute()}
				{@render bell()}
				{@render panelSetup(false)}
			</div>
		{/if}
	</header>

	<main class:withside={settings.sidePanel}>
		<div class="screens">
			<AlarmBar now={clock.getTime()} />
			{#if narrow && menuOpen}
				<button class="menuback" aria-label={t('Close')} onclick={() => (menuOpen = false)}></button>
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
				<div class="moremenu" onclick={() => (menuOpen = false)}>
					{@render toolBtns(true)}
					{#if settings.alarmSound}{@render mute(true)}{/if}<!-- stumm geschaltet: Knopf steht in der Kopfzeile -->
					{@render panelSetup(true)}
				</div>
			{/if}
			{#if pop === 'sl'}<div class="slpop"><StarlinkData onclose={() => (pop = null)} /></div>
			{:else if pop === 'sum'}<div class="slpop sumpop"><b>{t('Status')}</b><div class="sumchips">{@render chips()}</div><span class="muted small">{t('Tap a field for details')}</span></div>
			{:else if pop}<div class="slpop" class:wide={pop === 'gps'}><StatusPop kind={pop} onclose={() => (pop = null)} /></div>{/if}
			<button class="sidetoggle" onclick={() => (settings.sidePanel = !settings.sidePanel)} title={t('Side panel (Tab)')} aria-label={t('Side panel')} aria-expanded={settings.sidePanel}>
				<Icon name={settings.sidePanel ? 'chevronRight' : 'chevronLeft'} size={18} />
			</button>
			{#if setupOpen}<SetupScreen onclose={() => (setupOpen = false)} />{/if}
			{#if systemOpen}<SystemScreen onclose={() => (systemOpen = false)} />{/if}
			{#if invOpen}<InventoryScreen at={invAt} onclose={() => ((invOpen = false), (invAt = null))} />{/if}
			<div class="panes" class:dual>
				{#key settings.radarBase}
					<RadarPane radarId={settings.radarId} pane={0} label={dual ? 'A' : ''} covered={setupOpen || systemOpen || invOpen} />
					{#if dual}{#key chartSplit}<RadarPane radarId={chartSplit ? '' : settings.radarIdB} pane={1} label="B" chartSet={chartSplit ? 1 : 0} covered={setupOpen || systemOpen || invOpen} />{/key}{/if}
				{/key}
			</div>
			{#if !setupOpen && !systemOpen && !invOpen && !(narrow && settings.sidePanel)}<!-- Handy: Seitenleiste liegt über der Karte -->
				<div class="viewsw" role="toolbar" aria-label={t('View')}>
					<button class:on={settings.chart} onclick={() => (settings.chart = !settings.chart)} title={t('Chart overlay')} aria-pressed={settings.chart}><Icon name="map" size={13} /> {t('Chart')}</button>
					<div class="seg">
						<button class:on={viewMode === 'full'} onclick={() => setView('full')} title={t('Full screen')}><Icon name="maximize" size={12} /> <span class="lbl">{t('Full')}</span></button>
						<button class:on={viewMode === 'split'} onclick={() => setView('split')} title={t('Split screen: chart A/B')}><Icon name="split" size={12} /> <span class="lbl">{t('Split')}</span></button>
						<button class:on={viewMode === 'swipe'} onclick={() => setView('swipe')} title={t('Split screen: swipe compare')}><Icon name="swipe" size={12} /> <span class="lbl">{t('Swipe')}</span></button>
						{#if radar.list.length > 1}<button class:on={viewMode === 'radar'} onclick={() => setView('radar')} title={t('Split screen: radar A/B')}><Icon name="radar" size={12} /> <span class="lbl">{t('Radar A/B')}</span></button>{/if}
					</div>
				</div>
			{/if}
			{#if settings.steerCrossLayer && !setupOpen && !systemOpen && !invOpen}<SteerCross big />{/if}
			{#if !setupOpen && !systemOpen && !invOpen}<MapBoxes />{/if}
		</div>
		{#if settings.sidePanel}
			<aside class="side">
				<nav class="tabs">
					{#each tabs as [id, icon, txt]}
						<button class:on={settings.sideTab === id} onclick={() => (settings.sideTab = id)} title={t(TAB_FULL[id] ?? txt)}><Icon name={icon} size={16} /> {t(txt)}{#if id === 'alarms' && unacked}<span class="badge sm">{unacked}</span>{/if}</button>
					{/each}
				</nav>
				<div class="tabbody">
					{#if settings.sideTab === 'instruments'}<InstrumentsTab />
					{:else if settings.sideTab === 'targets'}<TargetsTab />
					{:else if settings.sideTab === 'radar'}<RadarTab radarId={settings.radarId} />
					{:else if settings.sideTab === 'layers'}<LayersTab />
					{:else if settings.sideTab === 'routes'}<RoutesTab />
					{:else if settings.sideTab === 'alarms'}<AlarmsTab />
					{:else if settings.sideTab === 'radio'}<RadioTab />
					{:else if settings.sideTab === 'log'}<LogTab />
					{:else}<WatchTab now={clock.getTime()} />{/if}
				</div>
			</aside>
		{/if}
	</main>
	{#if wp.calendar}<WatchCalendar now={clock.getTime()} />{/if}
</div>

<style>
	.app { display: flex; flex-direction: column; height: 100%; padding: env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left); }
	.top { display: flex; align-items: center; gap: 16px; padding: 6px 12px; background: var(--panel); border-bottom: 1px solid var(--line); min-height: 50px; }
	.brand { display: flex; align-items: center; gap: 6px; font-size: 16px; color: var(--accent); }
	.brand b { color: var(--text); letter-spacing: 1px; }
	.nav { display: flex; gap: 18px; font-size: 15px; flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; }
	.nav i { font-style: normal; color: var(--muted); font-size: 11px; margin-right: 3px; }
	.pos { color: var(--muted); }
	.shallow { color: var(--alarm); font-weight: 700; }
	.mob { background: #c81e1e; border-color: #ff6b6b; color: #fff; font-weight: 800; letter-spacing: 1px; min-width: 58px; position: relative; overflow: hidden; }
	.mob.hold { background: #ff2a2a; box-shadow: 0 0 0 3px #ff2a2a66; }
	:global([data-theme='night']) .mob { background: #5a0b04; border-color: #ff3b1f; color: #ff6a4a; }
	.pos.stale { color: var(--warn); }
	.status { display: flex; align-items: center; gap: 6px; }
	/* Statusfelder kräftig: grün = ok, orange = veraltet, rot = fehlt */
	.pill { font-size: 11px; font-weight: 800; letter-spacing: 0.3px; padding: 4px 7px; border-radius: 6px; background: var(--pill-bad); color: var(--pill-bad-fg); }
	@media (pointer: coarse) {
		:global(body) .pill { min-height: 32px; padding: 4px 9px; }
		:global(body) .sidetoggle { width: 30px; }
	}
	.pill.ok, .pill.warn { color: var(--pill-fg); }
	.pill.ok { background: var(--pill-ok); }
	.pill.warn { background: var(--pill-warn); }
	.chipbtn { border: 0; min-height: 0; cursor: pointer; font-family: inherit; }
	.chipbtn[aria-pressed='true'] { outline: 2px solid var(--text); outline-offset: 1px; }
	.sumpop { padding: 10px 12px; background: color-mix(in srgb, var(--panel) 94%, transparent); border: 1px solid var(--line); border-radius: 12px; display: flex; flex-direction: column; gap: 8px; }
	.sumchips { display: flex; flex-wrap: wrap; gap: 8px; }
	.sumchips :global(.pill) { min-height: 36px; padding: 6px 12px; font-size: 13px; }
	.menuback { position: fixed; inset: 0; z-index: 39; background: transparent; border: 0; border-radius: 0; min-height: 0; }
	.moremenu { position: absolute; top: 6px; right: 8px; z-index: 40; display: flex; flex-direction: column; gap: 6px; padding: 8px; min-width: 230px; max-width: calc(100% - 16px); background: var(--panel); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 8px 28px rgb(0 0 0 / 45%); }
	.moremenu :global(button) { justify-content: flex-start; gap: 10px; width: 100%; min-height: 44px; }
	.moremenu :global(.watchgrp) { display: none; }
	.slpop { position: absolute; top: 96px; right: 30px; z-index: 36; width: min(420px, calc(100% - 46px)); }
	.slpop.wide { width: min(600px, calc(100% - 46px)); max-height: calc(100% - 110px); overflow: auto; }
	.pill.sim { background: var(--sim-bg); color: var(--sim-fg); }
	.clock { margin: 0 6px; color: var(--muted); }
	.aisoff { background: var(--pill-warn); border-color: var(--pill-warn); color: var(--pill-fg); font-weight: 800; }
	.watchgrp { display: inline-flex; gap: 2px; }
	.watchbtn { gap: 6px; font-weight: 700; }
	.watchbtn.due { background: var(--pill-warn); border-color: var(--pill-warn); color: var(--pill-fg); }
	.watchbtn.over { background: var(--pill-bad); border-color: var(--pill-bad); color: var(--pill-bad-fg); animation: mutepulse 1s ease-in-out infinite; }
	.alarmbtn, .invbtn { position: relative; }
	.invbtn .badge { background: var(--warn); }
	.wchip { gap: 6px; font-weight: 700; max-width: 260px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.wchip.soon { background: var(--pill-warn); border-color: var(--pill-warn); color: var(--pill-fg); }
	.wchip.soon .muted { color: inherit; }
	.update { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 800; font-size: 12px; }
	/* Stummschalter: aktiv = auffällig orange und blinkend, damit es nicht vergessen wird */
	.mutebtn.muted { background: var(--pill-warn); border-color: var(--pill-warn); color: var(--pill-fg); font-weight: 800; animation: mutepulse 1.6s ease-in-out infinite; }
	@keyframes mutepulse { 50% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--pill-warn) 45%, transparent); } }
	.alarmbtn.hot { color: var(--alarm); border-color: var(--alarm); }
	.alarmbtn.quiet { color: var(--warn); border-color: var(--warn); }
	.badge { position: absolute; top: -5px; right: -5px; background: var(--alarm); color: var(--on-accent); font-size: 10px; font-weight: 700; border-radius: 9px; min-width: 17px; height: 17px; display: grid; place-items: center; padding: 0 4px; }
	.badge.sm { position: static; margin-left: 2px; }
	main { flex: 1; display: grid; grid-template-columns: 1fr; min-height: 0; }
	main.withside { grid-template-columns: 1fr minmax(340px, 400px); }
	.screens { container: screens / inline-size; position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--radar-bg); }
	.panes { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr; }
	.panes.dual { grid-template-columns: 1fr 1fr; gap: 2px; background: var(--line); }
	/* Hochformat (Tablet hochkant): zwei Bilder übereinander statt zwei schmale Streifen nebeneinander */
	@media (orientation: portrait) { .panes.dual { grid-template-columns: 1fr; grid-template-rows: 1fr 1fr; } }
	/* Griff am rechten Rand des Radarbereichs: Seitenleiste ein-/ausklappen */
	/* Ansichtsschalter oben rechts im Kartenbereich, bewusst auffällig */
	.viewsw { position: absolute; top: 8px; right: 12px; z-index: 34; display: flex; gap: 4px; padding: 3px; border-radius: 9px; background: color-mix(in srgb, var(--panel) 92%, transparent); border: 1px solid var(--accent); box-shadow: 0 2px 10px #0006; backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
	.viewsw button { min-height: 26px; padding: 2px 7px; font-weight: 700; font-size: 10px; display: flex; align-items: center; gap: 4px; white-space: nowrap; }
	.viewsw button.on { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
	.viewsw .seg { display: flex; }
	.viewsw .seg button { border-radius: 0; margin-left: -1px; }
	.viewsw .seg button:first-child { border-radius: 6px 0 0 6px; }
	.viewsw .seg button:last-child { border-radius: 0 6px 6px 0; }
	.panes :global(.hud.tr) { top: 40px; } /* Radarstatus unter die Ansichtsschalter */
	@container screens (max-width: 520px) { .viewsw .seg .lbl { display: none; } .viewsw button { padding: 2px 6px; } } /* Handy: Ansicht nur als Symbole */
	.sidetoggle { position: absolute; right: 0; top: 50%; transform: translateY(-50%); z-index: 35; width: 22px; min-height: 64px; padding: 0; border-radius: 8px 0 0 8px; border-right: 0; background: color-mix(in srgb, var(--panel) 85%, transparent); }
	.side { display: flex; flex-direction: column; min-height: 0; background: var(--panel); border-left: 1px solid var(--line); }
	.tabs { display: grid; grid-template-columns: repeat(9, 1fr); border-bottom: 1px solid var(--line); }
	.tabs button { border: 0; border-radius: 0; background: transparent; font-size: 10.5px; padding: 6px 2px 5px; min-height: 48px; border-bottom: 2px solid transparent; flex-direction: column; gap: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; position: relative; }
	.tabs .badge.sm { position: absolute; top: 3px; right: 6px; }
	.tabs button.on { background: transparent; color: var(--accent); border-bottom-color: var(--accent); }
	.tabbody { flex: 1; min-height: 0; }
	@media (max-width: 1100px) {
		.clock { display: none; }
		/* Position bleibt sichtbar: zweizeilig und kleiner statt ausgeblendet */
		.nav { gap: 12px; font-size: 14px; }
		.nav .pos { display: flex; flex-direction: column; font-size: 11.5px; line-height: 1.15; justify-content: center; }
		main.withside { grid-template-columns: 1fr 340px; }
	}
	/* Schmale Bildschirme (Handy, geteiltes Tablet): Seitenleiste legt sich über die Karte statt sie auf wenige px zu quetschen */
	@media (max-width: 700px) {
		.top { gap: 8px; padding: 6px 8px; }
		.nav { display: none; }
		.brand b { display: none; }
		.status { margin-left: auto; }
		.slpop { top: 6px; right: 8px; width: calc(100% - 16px); z-index: 41; } /* über Alarmleiste und Seitenleiste */
		.slpop.wide { width: calc(100% - 16px); max-height: calc(100% - 12px); }
		main.withside { grid-template-columns: 1fr; position: relative; }
		main.withside .side { position: absolute; top: 0; right: 0; bottom: 0; width: min(340px, calc(100% - 48px)); z-index: 30; box-shadow: -6px 0 18px rgb(0 0 0 / 35%); }
		main.withside .sidetoggle { right: min(340px, calc(100% - 48px)); }
	}
</style>
