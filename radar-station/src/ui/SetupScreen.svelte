<script lang="ts">
	import { settings, resetSettings } from '../lib/settings.svelte';
	import { boat, saveBoat } from '../data/boat.svelte';
	import PolarEditor from './PolarEditor.svelte';
	import ChartFiles from './ChartFiles.svelte';
	import CoralImport from './CoralImport.svelte';
	import OfflineArea from './OfflineArea.svelte';
	import DeviceBackup from './DeviceBackup.svelte';
	import FullBackup from './FullBackup.svelte';
	import { own } from '../data/signalk.svelte';
	import { markdown } from '../lib/markdown';
	// eingebaute Hilfe: docs/help.md (bei jeder Programmänderung mit aktualisieren)
	import helpMd from '../../docs/help.md?raw';
	const helpHtml = markdown(helpMd);
	import { radar, reconnectMayara } from '../data/mayara.svelte';
	import { startSim, stopSim } from '../sim/simulator';
	import { tools } from '../radar/tools.svelte';
	import { dec } from '../lib/geo';
	import { piIssues, type VitalsRes } from '../lib/vitals';
	import { nr } from '../data/nodered.svelte';
	import { t } from '../lib/i18n.svelte';
	import { providers, putKey, testProvider } from '../chart/layers.svelte';
	import { wx, loadUsage } from '../chart/weather.svelte';
	import Icon from './Icon.svelte';
	import HelmButton from './HelmButton.svelte';
	import AisForward from './AisForward.svelte';
	import CoastWatch from './CoastWatch.svelte';

	// Kielspur: Anzeige-Länge in Stufen, Speicherung auf dem Pi (Tage, Größe, Löschen)
	const TRACK_STEPS = [0, 1, 2, 3, 6, 12, 24, 48, 72, 168, 336, 720, 2160, 8760];
	const trackIdx = $derived(Math.max(0, TRACK_STEPS.findIndex((h) => h >= settings.trackHours)));
	const trackLabel = (h: number) => (!h ? t('off') : h < 48 ? `${h} h` : t('{n} days', { n: h / 24 }));
	let trk: { days: number; bytes: number; files: number; first: string | null } | null = $state(null);
	const trackApi = async (init?: RequestInit) => {
		const r = await fetch('/tiles/api/track/info', { cache: 'no-store', ...init }).catch(() => null);
		if (r?.ok) trk = await r.json();
	};
	trackApi();
	const setTrackDays = (days: number) =>
		trackApi({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ days }) });
	async function clearTrack() {
		if (!confirm(t('Delete the whole recorded track?'))) return;
		await fetch('/tiles/api/track', { method: 'DELETE' }).catch(() => {});
		tools.track = [];
		trackApi();
	}

	function setServer(base: string) {
		if (settings.radarBase === base) return;
		settings.radarBase = base;
		reconnectMayara();
	}
	// Kartenanbieter-Schlüssel (zentral auf dem Pi)
	const keyed = $derived(providers.list.filter((p) => p.needsKey && !p.keyFrom));
	let keyInput: Record<string, string> = $state({});
	let keyMsg: Record<string, string> = $state({});
	async function saveKey(id: string) {
		keyMsg[id] = '…';
		const ok = await putKey(id, keyInput[id] ?? '');
		keyInput[id] = '';
		if (!ok) return (keyMsg[id] = t('Saving failed'));
		const r = await testProvider(id);
		keyMsg[id] = r.ok ? t('Key works') : t('Test failed: {e}', { e: t(r.error ?? '') });
	}
	async function removeKey(id: string) {
		await putKey(id, '');
		keyMsg[id] = t('Key removed');
		if (id === 'openmeteo') loadUsage();
	}
	$effect(() => {
		loadUsage();
	});
	// Open-Meteo-Schlüssel nicht testen: jeder Test kostet bezahlte Abrufe
	async function saveWxKey() {
		const ok = await putKey('openmeteo', keyInput.openmeteo ?? '');
		keyInput.openmeteo = '';
		keyMsg.openmeteo = ok ? t('Key saved – used only when the free quota is used up.') : t('Saving failed');
		loadUsage();
	}

	// Herunterfahren der Pis (OpenCPN-Pi .112, SignalK-/Radar-Pi .100 = dieser Server)
	let power: { pis: { i: number; name: string; host: string; up: boolean; vitals: VitalsRes }[]; self: VitalsRes; keyReady: boolean; rebootReady?: boolean } | null = $state(null);
	/** Vitalwerte als Zeile; warn = eine der Grenzen aus Alarme → SignalK-Pi überschritten oder Unterspannung/Drosselung jetzt */
	function vitalsLine(x: VitalsRes) {
		if (!x) return null;
		if (!x.v) return { txt: x.err === 'no key' ? t('Vitals key not set up on this computer') : x.err === 'offline' ? t('offline') : t('Vitals not readable: {e}', { e: x.err ?? '?' }), warn: false, notes: [] as string[] };
		const v = x.v;
		const up = v.uptimeS == null ? null : v.uptimeS >= 86400 ? `${Math.floor(v.uptimeS / 86400)} d` : `${Math.floor(v.uptimeS / 3600)} h`;
		const parts = [
			v.tempC != null && `${dec(v.tempC, 0)} °C`,
			v.load1 != null && t('load {l}', { l: dec(v.load1, 2) }) + (v.cpus ? ` / ${v.cpus}` : ''),
			v.memPct != null && `RAM ${v.memPct} %`,
			v.diskPct != null && t('disk {p} % ({f} GB free)', { p: v.diskPct, f: v.diskFreeGB ?? '?' }),
			up && t('up {u}', { u: up }),
			v.volt5v && `${dec(v.volt5v, 2)} V`
		].filter(Boolean);
		const th = v.throttled ?? 0;
		const notes = [
			th & 0x1 && t('Undervoltage now'),
			th & 0x6 && t('CPU throttled now'),
			th & 0x8 && t('Temperature limit now'),
			// Bits 16–19 = „seit dem Start“: bleiben bis zum Neustart gesetzt
			!(th & 0x1) && th & 0x10000 && t('Undervoltage since boot'),
			!(th & 0x6) && th & 0x60000 && t('CPU throttled since boot'),
			!(th & 0x8) && th & 0x80000 && t('Temperature limit since boot'),
			v.failed ? t('{n} services failed', { n: v.failed }) : ''
		].filter(Boolean) as string[];
		const warn = piIssues(v, nr.piCfg ?? { tempC: 75, memPct: 90, diskPct: 90, loadPerCpu: 1.5 }).length > 0;
		return { txt: parts.join(' · ') + ` · ${t('as of {t}', { t: new Date(x.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}`, warn, notes };
	}
	let powerMsg = $state('');
	/** SignalK-Pi = dieser Server: erreichbar, solange die Abfrage antwortet */
	let skOnline: boolean | null = $state(null);
	const powerApi = async () => {
		const r = await fetch('/tiles/api/power', { cache: 'no-store' }).catch(() => null);
		skOnline = !!r?.ok;
		power = r?.ok ? await r.json() : null; // ohne SignalK-Pi ist der OpenCPN-Status unbekannt
	};
	$effect(() => {
		powerApi();
		const iv = setInterval(powerApi, 5000);
		return () => clearInterval(iv);
	});
	const led = (on: boolean | null | undefined) => (on == null ? 'unknown' : on ? 'up' : 'down');
	const ledTitle = (on: boolean | null | undefined) => t(on == null ? 'unknown' : on ? 'online' : 'offline');
	/** target: 'pi/<i>' (weiterer Rechner), 'signalk' (dieser Pi) oder 'all' */
	async function powerOff(target: string, name = '', reboot = false) {
		const ask = reboot
			? target === 'signalk'
				? t('Restart the SignalK Pi now? Radar, AIS, Node-RED, ESP displays and this app are gone for about 2 minutes.')
				: target === 'all'
					? t('Restart all computers now? Radar, AIS, Node-RED, ESP displays and this app are gone for about 2 minutes.')
					: t('Restart {n} now?', { n: name })
			: target === 'signalk'
			? t('Shut down the SignalK Pi now? Radar, AIS, Node-RED, ESP displays and this app stop working until it is switched on again.')
			: target === 'all'
				? t('Shut down all computers now? Radar, AIS, Node-RED, ESP displays and this app stop working until they are switched on again.')
				: t('Shut down {n} now?', { n: name });
		if (!confirm(ask)) return;
		powerMsg = '…';
		const r = await fetch(`/tiles/api/power/${target}${reboot ? '?reboot=1' : ''}`, { method: 'POST' }).catch(() => null);
		const d = r ? await r.json().catch(() => ({})) : {};
		powerMsg = !r?.ok ? t('Failed: {e}', { e: d.error ?? t('no connection') }) : reboot ? t('Restarting. Back in about 2 minutes.') : t('Shutting down. Wait about 30 s before switching off the power.');
		setTimeout(powerApi, 5000);
	}

	function toggleSim(on: boolean) {
		settings.sim = on;
		on ? startSim() : stopSim();
	}

	let { onclose }: { onclose: () => void } = $props();
	const TOPICS = [
		['boat', 'boat', 'Boat'],
		['polar', 'compass', 'Polar'],
		['display', 'sliders', 'Display'],
		['targets', 'target', 'Targets & track'],
		['radar', 'radar', 'Radar'],
		['charts', 'map', 'Charts & weather'],
		['safety', 'lifebuoy', 'Safety'],
		['network', 'network', 'Network & devices'],
		['system', 'power', 'System'],
		['help', 'help', 'Help'],
	] as const;

</script>

<div class="setup">
	<header class="shead">
		<b><Icon name="gear" size={18} /> {t('Setup')}</b>
		<button class="close" onclick={onclose} aria-label={t('Close')} title={t('Close')}><Icon name="x" /></button>
	</header>
	<nav class="topics">
		{#each TOPICS as [id, icon, label]}
			<button class:on={settings.setupTopic === id} onclick={() => (settings.setupTopic = id)}><Icon name={icon} size={18} /> <span>{t(label)}</span></button>
		{/each}
	</nav>
	<div class="content scroll">
		{#if settings.setupTopic === 'boat'}
			<section>
				<b>{t('Boat')}</b>
				<div class="muted small">{t('Stored on the Pi and used by all devices. Empty fields fall back to the values from SignalK.')}</div>
				{#if boat.p}
					{@const b = boat.p}
					<div class="two">
						<label class="ctl"><span>{t('Boat name')}</span><input type="text" maxlength="40" value={b.name} placeholder={own.name} onchange={(e) => saveBoat({ name: e.currentTarget.value })} /></label>
						<label class="ctl"><span>MMSI</span><input type="text" inputmode="numeric" maxlength="9" value={b.mmsi} placeholder={own.mmsi} onchange={(e) => saveBoat({ mmsi: e.currentTarget.value })} /></label>
						<label class="ctl"><span>{t('Call sign')}</span><input type="text" maxlength="10" value={b.callsign} onchange={(e) => saveBoat({ callsign: e.currentTarget.value })} /></label>
						<div class="ctl"><span>{t('Hull')}</span>
							<div class="seg">
								{#each [['mono', 'Monohull'], ['cat', 'Catamaran'], ['tri', 'Trimaran']] as [k, l]}<button class:on={b.hull === k} onclick={() => saveBoat({ hull: k as 'mono' })}>{t(l)}</button>{/each}
							</div>
						</div>
						<label class="ctl"><span>{t('Length overall')} <b class="num">{dec(b.loa, 1)} m</b></span><input type="number" min="2" max="100" step="0.1" value={b.loa} onchange={(e) => saveBoat({ loa: +e.currentTarget.value })} /></label>
						<label class="ctl"><span>{t('Beam')} <b class="num">{dec(b.beam, 1)} m</b></span><input type="number" min="0.5" max="40" step="0.1" value={b.beam} onchange={(e) => saveBoat({ beam: +e.currentTarget.value })} /></label>
						<label class="ctl"><span>{t('Air draft (mast top above water)')} <b class="num">{b.airDraft ? dec(b.airDraft, 1) + ' m' : '–'}</b></span><input type="number" min="0" max="80" step="0.1" value={b.airDraft || ''} placeholder="0" onchange={(e) => saveBoat({ airDraft: +e.currentTarget.value || 0 })} /></label>
					</div>
				{:else}
					<div class="muted small">{t('No connection to the Pi.')}</div>
				{/if}
			</section>


			<section>
				<b>{t('GPS antenna position')}</b>
				<div class="muted small">{t('Where the GPS antenna sits relative to the radar antenna (centre of the radar picture). Chart and AIS targets are shifted so they line up with the radar echoes.')}</div>
				<div class="two">
					<label class="ctl"><span>{t('Forward (+) / aft (−)')} <b class="num">{dec(settings.gpsFwd || 0, 1)} m</b></span><input type="number" min="-30" max="30" step="0.1" bind:value={settings.gpsFwd} /></label>
					<label class="ctl"><span>{t('Starboard (+) / port (−)')} <b class="num">{dec(settings.gpsStbd || 0, 1)} m</b></span><input type="number" min="-15" max="15" step="0.1" bind:value={settings.gpsStbd} /></label>
				</div>
			</section>
		{:else if settings.setupTopic === 'polar'}
			<PolarEditor />
		{:else if settings.setupTopic === 'display'}
			<section>
				<b>{t('Language')}</b>
				<div class="seg">
					<button class:on={settings.lang === 'en'} onclick={() => (settings.lang = 'en')}>English</button>
					<button class:on={settings.lang === 'de'} onclick={() => (settings.lang = 'de')}>Deutsch</button>
				</div>
			</section>
			<section>
				<b>{t('Display')}</b>
				<div class="ctl"><span>{t('Theme')}</span>
					<div class="seg">
						<button class:on={settings.theme === 'day'} onclick={() => (settings.theme = 'day')}><Icon name="sun" size={15} /> {t('Day')}</button>
						<button class:on={settings.theme === 'dusk'} onclick={() => (settings.theme = 'dusk')}>{t('Dusk')}</button>
						<button class:on={settings.theme === 'night'} onclick={() => (settings.theme = 'night')}><Icon name="moon" size={15} /> {t('Night')}</button>
					</div>
				</div>
				<div class="ctl"><span>{t('Echo colours')}</span>
					<div class="seg">
						<button class:on={settings.palette === 'multicolor'} onclick={() => (settings.palette = 'multicolor')}>{t('Multicolour')}</button>
						<button class:on={settings.palette === 'yellow'} onclick={() => (settings.palette = 'yellow')}>{t('Yellow')}</button>
						<button class:on={settings.palette === 'green'} onclick={() => (settings.palette = 'green')}>{t('Green')}</button>
					</div>
				</div>
				<label class="ctl"><span>{t('Echo intensity')} <b class="num">{dec(settings.echoGamma, 2)}</b></span><input type="range" min="0.4" max="2.5" step="0.05" bind:value={settings.echoGamma} /></label>
				<label class="ctl"><span>{t('Echo trails')} <b class="num">{settings.trails ? `${settings.trails} s` : t('off')}</b></span><input type="range" min="0" max="180" step="10" bind:value={settings.trails} /></label>
				<label class="chk"><input type="checkbox" bind:checked={settings.rings} /> {t('Range rings')}</label>
				<label class="chk"><input type="checkbox" bind:checked={settings.compass} /> {t('Bearing scale')}</label>
				<label class="chk"><input type="checkbox" bind:checked={settings.headingLine} /> {t('Heading line')}</label>
			</section>
			<section>
				<b>{t('Chart overlay')}</b>
				<label class="chk"><input type="checkbox" bind:checked={settings.chart} /> {t('OpenStreetMap + OpenSeaMap below radar (needs internet)')}</label>
				<label class="ctl"><span>{t('Chart opacity')} <b class="num">{Math.round(settings.chartOpacity * 100)}%</b></span><input type="range" min="0.2" max="1" step="0.05" bind:value={settings.chartOpacity} /></label>
				<div class="ctl"><span>{t('Chart at night')}</span>
					<div class="seg">
						<button class:on={settings.nightChart === 'invert'} onclick={() => (settings.nightChart = 'invert')}>{t('Inverted')}</button>
						<button class:on={settings.nightChart === 'dim'} onclick={() => (settings.nightChart = 'dim')}>{t('Dimmed')}</button>
					</div>
				</div>
				<label class="ctl"><span>{t('Chart brightness at night')} <b class="num">{settings.nightChartPct}%</b></span><input type="range" min="5" max="60" step="5" bind:value={settings.nightChartPct} /></label>
				<label class="ctl"><span>{t('Chart brightness at dusk')} <b class="num">{settings.duskChartPct}%</b></span><input type="range" min="20" max="100" step="5" bind:value={settings.duskChartPct} /></label>
				<div class="muted small">{t('Applies only to the chart, not to menus, radar or targets. Inverted turns the light chart areas dark (like plotter night palettes); satellite images are always only dimmed.')}</div>
				<label class="ctl"><span>{t('Radar opacity')} <b class="num">{Math.round(settings.radarOpacity * 100)}%</b></span><input type="range" min="0.2" max="1" step="0.05" bind:value={settings.radarOpacity} /></label>
			</section>
		{:else if settings.setupTopic === 'targets'}
			<section>
				<b>{t('Targets')}</b>
				<label class="chk"><input type="checkbox" bind:checked={settings.aisShow} /> {t('AIS targets')}</label>
				<label class="chk"><input type="checkbox" bind:checked={settings.arpaShow} /> {t('ARPA targets')}</label>
				<label class="chk"><input type="checkbox" bind:checked={settings.aisNames} /> {t('Names')}</label>
				<label class="chk"><input type="checkbox" bind:checked={settings.hideStaticAis} /> {t('Hide moored / anchored (unless dangerous)')}</label>
				<div class="ctl"><span>{t('Vectors')}</span>
					<div class="seg">
						<button class:on={settings.vectorMode === 'true'} onclick={() => (settings.vectorMode = 'true')}>{t('True')}</button>
						<button class:on={settings.vectorMode === 'relative'} onclick={() => (settings.vectorMode = 'relative')}>{t('Relative')}</button>
					</div>
				</div>
				<label class="ctl"><span>{t('Vector length')} <b class="num">{settings.aisVectorMin} min</b></span><input type="range" min="1" max="30" step="1" bind:value={settings.aisVectorMin} /></label>
				<label class="ctl"><span>{t('Own track')} <b class="num">{trackLabel(settings.trackHours)}</b></span><input type="range" min="0" max={TRACK_STEPS.length - 1} step="1" value={trackIdx} oninput={(e) => (settings.trackHours = TRACK_STEPS[+e.currentTarget.value])} /></label>
				{#if trk}
					<label class="ctl"><span>{t('Keep track (days)')}</span><input type="number" min="1" max="3650" step="1" value={trk.days} onchange={(e) => setTrackDays(+e.currentTarget.value)} /></label>
					<div class="ctl"><span class="muted">{t('Stored: {mb} MB, {n} days', { mb: dec(trk.bytes / 1048576, 1), n: trk.files })}{trk.first ? ` · ${t('since')} ${trk.first}` : ''}</span><button class="mini" onclick={clearTrack}>{t('Delete')}</button></div>
				{/if}
				<label class="ctl"><span>{t('Past track')} <b class="num">{settings.aisTrackMin ? `${settings.aisTrackMin} min` : t('off')}</b></span><input type="range" min="0" max="30" step="1" bind:value={settings.aisTrackMin} /></label>
			</section>
		{:else if settings.setupTopic === 'radar'}
			<section>
				<b>{t('Radar')}</b>
				<div class="ctl"><span>{t('Source')}</span>
					<div class="seg">
						<button class:on={settings.radarBase === '/mayara'} onclick={() => setServer('/mayara')}>{t('HALO (live)')}</button>
						<button class:on={settings.radarBase === '/mayara-emu'} onclick={() => setServer('/mayara-emu')}>{t('Emulator')}</button>
					</div>
				</div>
				{#if radar.list.length > 1}
					<label class="chk"><input type="checkbox" bind:checked={settings.dualRange} /> {t('Dual range (two pictures side by side)')}</label>
					<div class="two">
						<label class="ctl"><span>{t('Left')}</span><select bind:value={settings.radarId}>{#each radar.list as id}<option value={id}>{radar.byId[id]?.name ?? id}</option>{/each}</select></label>
						<label class="ctl"><span>{t('Right')}</span><select bind:value={settings.radarIdB}>{#each radar.list as id}<option value={id}>{radar.byId[id]?.name ?? id}</option>{/each}</select></label>
					</div>
				{/if}
			</section>
		{:else if settings.setupTopic === 'charts'}
			<ChartFiles />
			<OfflineArea />
			<CoralImport />
			<section>
				<b>{t('Chart providers')}</b>
				<div class="muted small">{t('Keys are stored on the Pi and used by all devices. Free accounts are enough.')}</div>
				{#each keyed as p (p.id)}
					<div class="prov">
						<div class="pname"><b>{p.name}</b> {#if p.keySet}<span class="okk">✓ {t('key set')}</span>{/if}</div>
						<div class="muted small">{t(p.info)}</div>
						<div class="keyrow">
							<input type="password" autocomplete="off" placeholder={t(p.keyLabel ?? 'API key')} bind:value={keyInput[p.id]} />
							<button class="mini" disabled={!keyInput[p.id]} onclick={() => saveKey(p.id)}>{t('Save')}</button>
							{#if p.keySet}<button class="mini" onclick={() => removeKey(p.id)}>{t('Remove')}</button>{/if}
						</div>
						<div class="small">
							{#if p.keyUrl}<a href={p.keyUrl} target="_blank" rel="noopener">{t('Get a key')}</a>{/if}
							{#if keyMsg[p.id]}<span class="kmsg">{keyMsg[p.id]}</span>{/if}
						</div>
					</div>
				{/each}
				<div class="prov">
					<div class="pname"><b>{t('Open-Meteo weather (paid fallback)')}</b> {#if wx.usage?.paid?.key}<span class="okk">✓ {t('key set')}</span>{/if}</div>
					<div class="muted small">{t('The free quota is always used first. Only when it is used up does the Pi switch to the paid API with this key, so the high-resolution grid keeps loading.')}</div>
					<div class="keyrow">
						<input type="password" autocomplete="off" placeholder={t('API key')} bind:value={keyInput.openmeteo} />
						<button class="mini" disabled={!keyInput.openmeteo} onclick={saveWxKey}>{t('Save')}</button>
						{#if wx.usage?.paid?.key}<button class="mini" onclick={() => removeKey('openmeteo')}>{t('Remove')}</button>{/if}
					</div>
					<div class="small">
						<a href="https://open-meteo.com/en/pricing" target="_blank" rel="noopener">{t('Get a key')}</a>
						{#if keyMsg.openmeteo}<span class="kmsg">{keyMsg.openmeteo}</span>{/if}
					</div>
				</div>
			</section>
		{:else if settings.setupTopic === 'safety'}
			<CoastWatch />
			<HelmButton />
		{:else if settings.setupTopic === 'network'}
			<section>
				<b>{t('Devices in the boat network')}</b>
				<div class="muted small">{t('Addresses the Pi uses. Leave empty if the device is not on board.')}</div>
				{#if boat.p}
					{@const h = boat.p.hosts}
					<div class="two">
						<label class="ctl"><span>{t('Starlink dish (IP:port)')}</span><input type="text" maxlength="80" value={h.starlink} placeholder="192.168.100.1:9201" onchange={(e) => saveBoat({ hosts: { ...h, starlink: e.currentTarget.value } })} /></label>
						<label class="ctl"><span>{t('Vesper Cortex (IP)')}</span><input type="text" maxlength="80" value={h.cortex ?? ''} placeholder="192.168.0.117" onchange={(e) => saveBoat({ hosts: { ...h, cortex: e.currentTarget.value } })} /></label>
					</div>
				{/if}
			</section>

			<section>
				<b>{t('Other computers')}</b>
				<div class="muted small">{t('Pis or other Linux computers that Setup → System can shut down. Each one needs the shutdown key of this Pi (allowed to run only “poweroff”).')}</div>
				{#if boat.p}
					{@const pis = boat.p.pis}
					{#each pis as p, i}
						<div class="pirow">
							<input type="text" maxlength="30" value={p.name} aria-label={t('Name')} placeholder={t('Name')} onchange={(e) => saveBoat({ pis: pis.map((x, k) => (k === i ? { ...x, name: e.currentTarget.value } : x)) })} />
							<input type="text" maxlength="80" value={p.host} aria-label={t('IP or name')} placeholder="192.168.0.98" onchange={(e) => saveBoat({ pis: pis.map((x, k) => (k === i ? { ...x, host: e.currentTarget.value } : x)) })} />
							<input type="text" maxlength="32" value={p.user} aria-label={t('SSH user')} placeholder="pi" onchange={(e) => saveBoat({ pis: pis.map((x, k) => (k === i ? { ...x, user: e.currentTarget.value } : x)) })} />
							<button class="mini" onclick={() => confirm(t('Remove {n}?', { n: p.name })) && saveBoat({ pis: pis.filter((_, k) => k !== i) })} aria-label={t('Remove')} title={t('Remove')}><Icon name="trash" size={14} /></button>
						</div>
					{/each}
					<div class="muted small">{t('Name · IP or name · SSH user')}</div>
					{#if pis.length < 6}<button class="mini add" onclick={() => saveBoat({ pis: [...pis, { name: '', host: '192.168.0.', user: 'pi' }] })}><Icon name="plus" size={14} /> {t('Add computer')}</button>{/if}
				{/if}
			</section>

			<AisForward />
		{:else if settings.setupTopic === 'system'}
			<section>
				<b>{t('System')}</b>
				{#if power?.pis.length && !power.keyReady}<div class="muted small">{t('Shutdown key not set up on this Pi')}</div>{/if}
				{#snippet vit(x: VitalsRes)}
					{@const l = vitalsLine(x)}
					{#if l}<div class="vit small num" class:warnline={l.warn}>{l.txt}{#each l.notes as n}<span class="note">{n}</span>{/each}</div>{/if}
				{/snippet}
				{#each power?.pis ?? [] as p (p.i)}
					<div class="prow">
						<button class="pwr" onclick={() => powerOff(`pi/${p.i}`, p.name)} disabled={!p.up || !power?.keyReady}><Icon name="power" size={14} /> {t('Shut down {n}', { n: p.name })} <span class="muted small">{p.host}</span><span class="led {led(p.up)}" title={ledTitle(p.up)} role="img" aria-label={ledTitle(p.up)}></span></button>
						<button class="pwr" onclick={() => powerOff(`pi/${p.i}`, p.name, true)} disabled={!p.up || !power?.rebootReady} title={power?.rebootReady ? t('Restart {n}', { n: p.name }) : t('Restart key not set up on this Pi')}><Icon name="reset" size={14} /> {t('Reboot')}</button>
					</div>
					{@render vit(p.vitals)}
				{/each}
				<div class="prow">
					<button class="pwr" onclick={() => powerOff('signalk')} disabled={!skOnline}><Icon name="power" size={14} /> {t('Shut down SignalK Pi')}<span class="led {led(skOnline)}" title={ledTitle(skOnline)} role="img" aria-label={ledTitle(skOnline)}></span></button>
					<button class="pwr" onclick={() => powerOff('signalk', '', true)} disabled={!skOnline} title={t('Restart the SignalK Pi')}><Icon name="reset" size={14} /> {t('Reboot')}</button>
				</div>
				{@render vit(power?.self ?? null)}
				{#if power?.pis.length}
					<div class="prow">
						<button class="pwr" onclick={() => powerOff('all')} disabled={!power?.keyReady}><Icon name="power" size={14} /> {t('Shut down all')}</button>
						<button class="pwr" onclick={() => powerOff('all', '', true)} disabled={!power?.rebootReady} title={t('Restart all computers')}><Icon name="reset" size={14} /> {t('Reboot all')}</button>
					</div>
				{/if}
				{#if powerMsg}<div class="small">{powerMsg}</div>{/if}
				<div class="muted small">{t('A Pi that has been shut down only starts again after switching its power off and on.')} {t('Vitals (temperature, load, memory, disk, uptime, power supply) are read every 5 minutes.')} {t('“Since boot” notes are kept by the Pi itself until its next restart.')}</div>
			</section>
			<FullBackup />
			<DeviceBackup />
			<section>
				<b>{t('Test')}</b>
				<label class="chk"><input type="checkbox" checked={settings.sim} onchange={(e) => toggleSim((e.target as HTMLInputElement).checked)} /> {t('Simulated AIS encounters (head-on, crossing, overtaking, SART)')}</label>
				<button onclick={() => confirm(t('Reset all display and alarm settings on this device?')) && resetSettings()}>{t('Reset settings')}</button>
				<div class="muted small">Build {__BUILD__}</div>
			</section>
		{:else if settings.setupTopic === 'help'}
			<!-- eigener Text aus dem Repo, im Renderer escaped -->
			<article class="help">{@html helpHtml}</article>
		{/if}
	</div>
</div>

<style>
	.setup { position: absolute; inset: 0; z-index: 40; background: var(--panel); display: grid; grid-template-columns: 220px 1fr; grid-template-rows: auto 1fr; }
	.shead { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid var(--line); }
	.shead b { display: flex; align-items: center; gap: 8px; font-size: 16px; }
	.topics { display: flex; flex-direction: column; gap: 2px; padding: 8px; border-right: 1px solid var(--line); overflow-y: auto; }
	.topics button { justify-content: flex-start; gap: 10px; border: 0; background: transparent; text-align: left; min-height: 44px; }
	.topics button.on { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); }
	.content { min-height: 0; }
	.content > :global(section) { max-width: 760px; }
	.help { max-width: 820px; padding: 4px 16px 24px; font-size: 14px; line-height: 1.5; }
	.help :global(h1) { font-size: 20px; margin: 12px 0 6px; }
	.help :global(h2) { font-size: 16px; margin: 18px 0 6px; color: var(--accent); }
	.help :global(h3) { font-size: 14px; margin: 14px 0 4px; }
	.help :global(table) { border-collapse: collapse; width: 100%; font-size: 13px; margin: 6px 0; }
	.help :global(th), .help :global(td) { border: 1px solid var(--line); padding: 4px 6px; text-align: left; vertical-align: top; }
	.help :global(code) { font-size: 12px; background: var(--btn); padding: 1px 4px; border-radius: 4px; }
	.help :global(ul), .help :global(ol) { padding-left: 20px; margin: 4px 0; }
	.help :global(a) { color: var(--accent); }
	.pirow { display: grid; grid-template-columns: 1.2fr 1.2fr 0.8fr auto; gap: 6px; }
	.pirow input { min-width: 0; }
	.add { align-self: flex-start; }
	.btnrow { display: flex; gap: 8px; align-items: center; }
	/* nach der Breite des Kartenbereichs (nicht des Fensters): bei offener Seitenleiste im Hochformat Themen als Zeile oben */
	@container screens (max-width: 760px) {
		.setup { grid-template-columns: 1fr; grid-template-rows: auto auto 1fr; }
		.topics { flex-direction: row; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--line); }
		.topics button { flex: none; }
	}
	section, .content > :global(section) { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
	.ctl { display: flex; flex-direction: column; gap: 3px; font-size: 13px; }
	.chk { display: flex; gap: 8px; align-items: center; font-size: 13.5px; }
	.two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
	.small { font-size: 12px; }
	.mini { min-height: 28px; padding: 2px 8px; }
	.seg { align-self: flex-start; }
	.prov { border: 1px solid var(--line); border-radius: 8px; padding: 6px 8px; display: flex; flex-direction: column; gap: 4px; }
	.okk { color: var(--ok); font-size: 12px; margin-left: 6px; }
	.keyrow { display: flex; gap: 6px; }
	.keyrow input { flex: 1; font: inherit; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 5px 8px; min-height: 30px; }
	.kmsg { margin-left: 10px; }
	a { color: var(--accent); }
	.pwr { display: flex; align-items: center; gap: 6px; }
	.prow { display: flex; gap: 6px; }
	.prow > .pwr:first-child { flex: 1; min-width: 0; }
	.prow > .pwr + .pwr { flex: none; }
	.vit { margin: -4px 0 4px 26px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 2px 8px; }
	.vit.warnline { color: var(--warn); font-weight: 700; }
	.vit .note { color: var(--alarm); font-weight: 700; }
	.led { margin-left: auto; width: 10px; height: 10px; border-radius: 50%; flex: none; }
	.led.up { background: var(--ok); box-shadow: 0 0 6px var(--ok); }
	.led.down { background: var(--alarm); }
	.led.unknown { background: var(--line); }
</style>
