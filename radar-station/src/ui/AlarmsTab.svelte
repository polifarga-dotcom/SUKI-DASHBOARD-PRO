<script lang="ts">
	import { settings, applyAlarmPreset, ALARM_PRESETS, type AlarmPreset } from '../lib/settings.svelte';
	import { alarms, ackAlarm, ackAll, dismissAlarm, muteFor, confirmWatch, setWatch } from '../alarms/alarms.svelte';
	import { playAlarm, unlockAudio } from '../alarms/audio';
	import { ui } from '../collision/targets.svelte';
	import { fmtDist, D2R, R2D, NM, dec } from '../lib/geo';
	import { t, timeFmt } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';
	import AnchorCard from './AnchorCard.svelte';
	import { anomaly, setFlow } from '../data/anomaly.svelte';
	import { nr, pushAisConfig, setAisSource, setRigConfig, setGpsConfig, setPiConfig, setAisTxConfig } from '../data/nodered.svelte';
	import { starlink, setStarlinkCfg } from '../data/starlink.svelte';
	const preset = (p: AlarmPreset) => {
		applyAlarmPreset(p);
		pushAisConfig();
	};

	const time = (ts: number) => timeFmt(ts, true);
	const muted = $derived(alarms.mutedUntil > Date.now());
	const deg = (r: number) => Math.round((((r * R2D) % 360) + 360) % 360);
	const EVENT = { raised: 'raised', acked: 'acked', cleared: 'cleared' } as const;
</script>

<div class="wrap scroll">
	<section>
		<div class="title">
			<b>{t('Active ({n})', { n: alarms.active.length })}</b>
			<div class="btns">
				<button class="mini" onclick={ackAll} disabled={!alarms.active.some((a) => !a.acked)}><Icon name="check" size={14} /> {t('Ack all')}</button>
				<button class="mini" class:on={muted} onclick={() => (muted ? (alarms.mutedUntil = 0) : muteFor(5))}><Icon name="volumeOff" size={14} /> {muted ? t('Unmute') : t('Mute 5 min')}</button>
			</div>
		</div>
		{#each alarms.active as a (a.id)}
			<div class="alarm {a.level}" class:acked={a.acked}>
				<button class="txt" onclick={() => { if (a.targetKey) { ui.selected = a.targetKey; settings.sideTab = 'targets'; } }}>
					<b>{a.title}</b>
					<span class="small">{a.detail}</span>
					<span class="small muted">{t('since {t}', { t: time(a.since) })}</span>
				</button>
				{#if !a.acked}<button class="mini" onclick={() => ackAlarm(a.id)}>{t('Ack')}</button>{/if}
				<button class="mini" onclick={() => dismissAlarm(a.id)} title={t('Remove until the condition ends')} aria-label={t('Delete')}><Icon name="trash" size={14} /></button>
			</div>
		{:else}
			<div class="muted small">{t('No active alarms.')}</div>
		{/each}
	</section>

	<AnchorCard />

	<section>
		<b>{t('Collision alarm (CPA / TCPA)')}</b>
		<div class="seg presets">
			<button class:on={nr.source === 'suki'} onclick={() => setAisSource('suki')}>{t('Own calculation')}</button>
			<button class:on={nr.source === 'cortex'} onclick={() => setAisSource('cortex')}>{t('Connected to Cortex')}</button>
		</div>
		{#if nr.source === 'cortex'}
			{#if nr.src === 'cortex'}
				<div class="small">{t('AIS alarms come from the Vesper Cortex (profile {p}). Change zones and limits on the Cortex.', { p: nr.cortexProfile || '?' })}</div>
			{:else}
				<div class="small warnline">{t('Cortex offline – own alarm active with the limits below.')}</div>
			{/if}
		{/if}
		<fieldset class="plain" disabled={nr.src === 'cortex'}>
		<div class="seg presets">
			{#each Object.entries(ALARM_PRESETS) as [k, p]}
				<button class:on={settings.alarmPreset === k} onclick={() => preset(k as AlarmPreset)}>{t(p.label)}</button>
			{/each}
			<button class:on={settings.alarmPreset === 'custom'} onclick={() => preset('custom')}>{t('Custom')}</button>
			<button class:on={settings.alarmPreset === 'off'} onclick={() => preset('off')}>{t('Off')}</button>
		</div>
		<div class="small">{nr.ok ? t('AIS alarm runs on the Pi: piezo, Mini Dash and Cabin Watch use the same limits; acknowledging anywhere acknowledges everywhere.') : t('No connection to the AIS alarm on the Pi (Node-RED) – AIS collision alarms are not working.')}</div>
		{#if settings.alarmPreset === 'off' && nr.src !== 'cortex'}<div class="small warnline">{t('AIS collision alarms are off. Distress beacons (SART, MOB, EPIRB) and radar/ARPA alarms stay active.')}</div>{/if}
		<label class="ctl">
			<span>{t('CPA limit')} <b class="num">{fmtDist(settings.cpaLimit)}</b></span>
			<input type="range" min="0.05" max="5" step="0.05" value={settings.cpaLimit / NM} oninput={(e) => { settings.cpaLimit = Number((e.target as HTMLInputElement).value) * NM; settings.alarmPreset = 'custom'; pushAisConfig(); }} />
		</label>
		<label class="ctl">
			<span>{t('TCPA limit')} <b class="num">{Math.round(settings.tcpaLimit / 60)} min</b></span>
			<input type="range" min="1" max="60" step="1" value={settings.tcpaLimit / 60} oninput={(e) => { settings.tcpaLimit = Number((e.target as HTMLInputElement).value) * 60; settings.alarmPreset = 'custom'; pushAisConfig(); }} />
		</label>
		</fieldset>
		<label class="chk"><input type="checkbox" bind:checked={settings.lostTargetAlarm} /> {t('Lost dangerous target warning')}</label>
		{#if settings.lostTargetAlarm}
			<label class="ctl"><span>{t('if it was dangerous within the last')} <b class="num">{settings.lostTargetMin} min</b></span><input type="range" min="1" max="30" step="1" bind:value={settings.lostTargetMin} /></label>
		{/if}
	</section>

	{#if nr.rigCfg}
		<section>
			<b>{t('Rig load')}</b>
			<label class="chk"><input type="checkbox" checked={nr.rigCfg.on} onchange={(e) => setRigConfig({ on: (e.target as HTMLInputElement).checked })} /> {t('Alarm when a shroud is overloaded')}</label>
			<label class="ctl"><span>{t('Warning (orange) from')} <b class="num">{dec(nr.rigCfg.warn, 1)} t</b></span><input type="range" min="1" max="8" step="0.1" value={nr.rigCfg.warn} oninput={(e) => setRigConfig({ warn: Math.min(Number((e.target as HTMLInputElement).value), nr.rigCfg!.alarm - 0.1) })} /></label>
			<label class="ctl"><span>{t('Alarm from')} <b class="num">{dec(nr.rigCfg.alarm, 1)} t</b></span><input type="range" min="1" max="8" step="0.1" value={nr.rigCfg.alarm} oninput={(e) => setRigConfig({ alarm: Math.max(Number((e.target as HTMLInputElement).value), nr.rigCfg!.warn + 0.1) })} /></label>
			<div class="small">{t('Rig alarm runs on the Pi (Cyclops sensors): Mini Dash, Cabin Watch and piezo use the same limits; acknowledging anywhere acknowledges everywhere.')}</div>
		</section>
	{/if}

	{#if nr.gpsCfg}
		{@const g = nr.gpsCfg}
		<section>
			<b>{t('GPS monitoring')}</b>
			<label class="chk"><input type="checkbox" checked={g.on} onchange={(e) => setGpsConfig({ on: e.currentTarget.checked })} /> {t('Alarm when the GPS position is lost or jumps')}</label>
			{#if nr.gps}<div class="small num">{t('Now: {s}', { s: nr.gps.st === 'ok' ? t('OK') : nr.gps.st === 'warn' ? t('poor accuracy') : t('alarm') })} · HDOP {nr.gps.hdop != null ? dec(nr.gps.hdop, 1) : "—"} · {t('{n} satellites', { n: nr.gps.sats ?? '—' })}</div>{/if}
			<div class="two">
				<label class="ctl"><span>{t('Lost after')} <b class="num">{g.lostSec} s</b></span><input type="range" min="10" max="600" step="10" value={g.lostSec} oninput={(e) => setGpsConfig({ lostSec: Number(e.currentTarget.value) })} /></label>
				<label class="ctl"><span>{t('Jump from')} <b class="num">{g.jumpM} m</b></span><input type="range" min="50" max="2000" step="50" value={g.jumpM} oninput={(e) => setGpsConfig({ jumpM: Number(e.currentTarget.value) })} /></label>
				<label class="ctl"><span>{t('Warning above HDOP')} <b class="num">{dec(g.hdop, 1)}</b></span><input type="range" min="1" max="20" step="0.5" value={g.hdop} oninput={(e) => setGpsConfig({ hdop: Number(e.currentTarget.value) })} /></label>
				<label class="ctl"><span>{t('Warning below satellites')} <b class="num">{g.minSats}</b></span><input type="range" min="0" max="12" step="1" value={g.minSats} oninput={(e) => setGpsConfig({ minSats: Number(e.currentTarget.value) })} /></label>
			</div>
			<div class="small">{t('Runs on the Pi for all displays. A jump only counts if the boat cannot have sailed that far; poor accuracy is reported after 30 s.')}</div>
			{#if nr.gps?.srcN}<div class="small num">{t('{n} GPS receivers', { n: nr.gps.srcN })}{nr.gps.srcM != null ? ` · ${t('max. {m} m apart', { m: nr.gps.srcM })}` : ''}</div>{/if}
			<label class="chk"><input type="checkbox" checked={g.spoof} onchange={(e) => setGpsConfig({ spoof: e.currentTarget.checked })} /> {t('Alarm on suspected GPS spoofing')}</label>
			<div class="two">
				<label class="ctl"><span>{t('GPS receivers apart from')} <b class="num">{g.srcM} m</b></span><input type="range" min="50" max="2000" step="50" value={g.srcM} oninput={(e) => setGpsConfig({ srcM: Number(e.currentTarget.value) })} /></label>
				<label class="ctl"><span>{t('GPS time off from')} <b class="num">{g.timeS} s</b></span><input type="range" min="2" max="600" step="1" value={g.timeS} oninput={(e) => setGpsConfig({ timeS: Number(e.currentTarget.value) })} /></label>
				<label class="ctl"><span>{t('COG off compass from')} <b class="num">{g.cogDeg}°</b></span><input type="range" min="20" max="180" step="5" value={g.cogDeg} oninput={(e) => setGpsConfig({ cogDeg: Number(e.currentTarget.value) })} /></label>
				<label class="ctl"><span>{t('Track speed off SOG from')} <b class="num">{g.spdKn} kn</b></span><input type="range" min="1" max="20" step="1" value={g.spdKn} oninput={(e) => setGpsConfig({ spdKn: Number(e.currentTarget.value) })} /></label>
			</div>
			<div class="small">{t('Each check must hold for 60 s: the GPS receivers (ZG100, Cortex, Orca Core) disagree, GPS time differs from the Pi clock, course over ground differs from the compass (from 4 kn), or the speed along the track differs from SOG (also at least half of SOG).')}</div>
		</section>
	{/if}

	<section>
		<b>{t('Watch alarm')}</b>
		<label class="chk"><input type="checkbox" checked={settings.watchOn} onchange={(e) => setWatch(e.currentTarget.checked)} /> {t('Watch alarm on')}</label>
		<label class="ctl"><span>{t('Confirm every')} <b class="num">{settings.watchMin} min</b></span><input type="range" min="1" max="60" step="1" bind:value={settings.watchMin} oninput={confirmWatch} /></label>
		<label class="ctl"><span>{t('Full volume after')} <b class="num">{settings.watchEscalateMin} min</b></span><input type="range" min="1" max="15" step="1" bind:value={settings.watchEscalateMin} /></label>
		<div class="muted small">{t('Switch on and off with the eye button in the header.')} {t('Press “Watch OK” in the header within this time. One minute before a warning sounds, then the alarm; after {m} more minutes at full volume. Works only while this app is open and the screen is on.', { m: settings.watchEscalateMin })}</div>
	</section>

	<section>
		<b>{t('Shallow water')}</b>
		<label class="ctl"><span>{t('Alarm below')} <b class="num">{settings.shallowAlarm > 0 ? `${dec(settings.shallowAlarm, 1)} m` : t('off')}</b></span><input type="range" min="0" max="20" step="0.5" bind:value={settings.shallowAlarm} /></label>
		<div class="muted small">{t('Uses depth below keel if available, otherwise below transducer.')}</div>
	</section>

	<section>
		<b>{t('Squalls')}</b>
		<div class="two">
			<label class="ctl"><span>{t('Passes closer than')} <b class="num">{fmtDist(settings.squallCpa)}</b></span><input type="range" min="0.1" max="5" step="0.1" value={settings.squallCpa / NM} oninput={(e) => (settings.squallCpa = Number(e.currentTarget.value) * NM)} /></label>
			<label class="ctl"><span>{t('within')} <b class="num">{settings.squallTcpaMin} min</b></span><input type="range" min="5" max="60" step="5" bind:value={settings.squallTcpaMin} /></label>
		</div>
		<div class="muted small">{t('Warning for rain cells marked on the radar (squall tool).')}</div>
	</section>

	<section>
		<b>{t('Sea warnings')}</b>
		<div class="two">
			<label class="ctl"><span>{t('Warning from')} <b class="num">Bft {settings.seaWarnBft}</b></span><input type="range" min="5" max="12" step="1" value={settings.seaWarnBft} oninput={(e) => { settings.seaWarnBft = Number(e.currentTarget.value); settings.seaAlarmBft = Math.max(settings.seaAlarmBft, settings.seaWarnBft); }} /></label>
			<label class="ctl"><span>{t('Alarm from')} <b class="num">Bft {settings.seaAlarmBft}</b></span><input type="range" min="5" max="12" step="1" value={settings.seaAlarmBft} oninput={(e) => { settings.seaAlarmBft = Number(e.currentTarget.value); settings.seaWarnBft = Math.min(settings.seaWarnBft, settings.seaAlarmBft); }} /></label>
		</div>
		<div class="muted small">{t('Official gale and storm warnings (WMO/GMDSS) for sea areas near the boat.')}</div>
	</section>

	<section>
		<b>{t('SignalK Pi health')}</b>
		{#if nr.piCfg}
			{@const p = nr.piCfg}
			<label class="chk"><input type="checkbox" checked={p.on} onchange={(e) => setPiConfig({ on: e.currentTarget.checked })} /> {t('Warn on undervoltage, throttling or the limits below')}</label>
			{#if p.on}
				<div class="two">
					<label class="ctl"><span>{t('Temperature from')} <b class="num">{p.tempC} °C</b></span><input type="range" min="50" max="85" step="1" value={p.tempC} oninput={(e) => setPiConfig({ tempC: Number(e.currentTarget.value) })} /></label>
					<label class="ctl"><span>{t('Load per core above')} <b class="num">{dec(p.loadPerCpu, 1)}</b></span><input type="range" min="0.5" max="4" step="0.1" value={p.loadPerCpu} oninput={(e) => setPiConfig({ loadPerCpu: Number(e.currentTarget.value) })} /></label>
					<label class="ctl"><span>{t('Memory from')} <b class="num">{p.memPct} %</b></span><input type="range" min="50" max="99" step="1" value={p.memPct} oninput={(e) => setPiConfig({ memPct: Number(e.currentTarget.value) })} /></label>
					<label class="ctl"><span>{t('Disk from')} <b class="num">{p.diskPct} %</b></span><input type="range" min="50" max="99" step="1" value={p.diskPct} oninput={(e) => setPiConfig({ diskPct: Number(e.currentTarget.value) })} /></label>
				</div>
			{/if}
			<div class="muted small">{t('The Pi measures itself every minute. The warning also appears on Mini Dash and Cabin Watch; the limits apply on board for all displays. Values for all computers: Setup → System.')}</div>
		{:else}
			<div class="muted small">{t('No connection to Node-RED on the Pi.')}</div>
		{/if}
	</section>

	<section>
		<b>{t('AIS transmitter (Cortex)')}</b>
		{#if nr.aisTxCfg}
			{@const x = nr.aisTxCfg}
			<label class="chk"><input type="checkbox" checked={x.on} onchange={(e) => setAisTxConfig({ on: e.currentTarget.checked })} /> {t('Warn when SUKI is not transmitting AIS')}</label>
			{#if x.on}
				<label class="chk"><input type="checkbox" checked={x.silent} onchange={(e) => setAisTxConfig({ silent: e.currentTarget.checked })} /> {t('Also warn in silent mode')}</label>
				<label class="chk"><input type="checkbox" checked={x.vswr} onchange={(e) => setAisTxConfig({ vswr: e.currentTarget.checked })} /> {t('Warn on antenna fault (VSWR)')}</label>
				<label class="ctl"><span>{t('No own position report for')} <b class="num">{x.staleMin} min</b></span><input type="range" min="3" max="60" step="1" value={x.staleMin} oninput={(e) => setAisTxConfig({ staleMin: Number(e.currentTarget.value) })} /></label>
				<label class="chk"><input type="checkbox" checked={x.trend} onchange={(e) => setAisTxConfig({ trend: e.currentTarget.checked })} /> {t('Early warning: antenna worse than usual')}</label>
				{#if x.trend}
					<label class="ctl"><span>{t('Above the learned normal value by')} <b class="num">{x.trendPct} %</b></span><input type="range" min="20" max="300" step="10" value={x.trendPct} oninput={(e) => setAisTxConfig({ trendPct: Number(e.currentTarget.value) })} /></label>
					<div class="muted small">{t('The Pi first learns for 7 days what is normal for SUKI (hourly median of the Cortex antenna value), then compares the last 6 hours. Progress: tap AIS in the header.')}</div>
				{/if}
			{/if}
			<div class="muted small">{t('Reads the transmitter status of the Vesper Cortex. Also warns on missing GPS fix, failed self test, missing MMSI or no status from the Cortex. Shown on Mini Dash and Cabin Watch too; settings apply on board for all displays.')}</div>
			<label class="chk"><input type="checkbox" checked={x.busOn} onchange={(e) => setAisTxConfig({ busOn: e.currentTarget.checked })} /> {t('Warn when AIS is missing on the NMEA 2000 bus')}</label>
			{#if x.busOn}
				<label class="ctl"><span>{t('Cortex hears ships, bus silent for')} <b class="num">{x.busMin} min</b></span><input type="range" min="1" max="60" step="1" value={x.busMin} oninput={(e) => setAisTxConfig({ busMin: Number(e.currentTarget.value) })} /></label>
			{/if}
			<div class="muted small">{t('Then the plotter (MFD) has no AIS either. The app switches to the Cortex directly after 90 s without bus AIS and shows the source under AIS in the header and in Targets.')}</div>
		{:else}
			<div class="muted small">{t('No connection to Node-RED on the Pi.')}</div>
		{/if}
	</section>

	<section>
		<b>{t('Starlink Ocean Mode reminder')}</b>
		<div class="two">
			<label class="ctl"><span>{t('Offshore beyond')} <b class="num">{fmtDist(starlink.offNm * NM)}</b></span><input type="range" min="3" max="50" step="1" value={starlink.offNm} onchange={(e) => setStarlinkCfg({ offNm: Number(e.currentTarget.value), backNm: starlink.backNm })} /></label>
			<label class="ctl"><span>{t('Remind within')} <b class="num">{fmtDist(starlink.backNm * NM)}</b></span><input type="range" min="1" max="49" step="1" value={starlink.backNm} onchange={(e) => setStarlinkCfg({ offNm: starlink.offNm, backNm: Number(e.currentTarget.value) })} /></label>
		</div>
		<div class="muted small">{t('After a passage further from land than the first value, a reminder appears once the boat is closer to the coast than the second. Stored on the Pi for all devices.')}</div>
	</section>

	<section>
		<b>{t('Anomaly detection')}</b>
		<div class="muted small">{t('The Pi learns what is normal on board and points out deviations: power use per hour of day, engine temperature per rpm, rig tension at rest, fresh water at night or within an hour, and diesel with the engine off. Hints only – fixed alarm limits stay as they are.')}</div>
		{#if anomaly.learn}
			{@const l = anomaly.learn}
			<div class="small num">{t('Learning for {d} days', { d: l.days })} · {t('power: {n} of 24 hours', { n: l.dcHours })} · {t('engine: {b}', { b: l.engBands.length ? l.engBands.join(', ') + ' rpm' : t('not yet') })} · {t('rig: {n} of {m} days', { n: Math.min(l.rigDays, l.rigNeed), m: l.rigNeed })}</div>
		{:else}
			<div class="muted small">{t('No connection to the Pi.')}</div>
		{/if}
		{#if anomaly.flow}
			{@const f = anomaly.flow}
			<div class="two">
				<label class="ctl"><span>{t('Water pump flow')} <b class="num">{dec(f.pumpLpm, 1)} l/min</b></span><input type="number" min="1" max="60" step="0.5" value={f.pumpLpm} onchange={(e) => setFlow({ ...f, pumpLpm: Number(e.currentTarget.value) })} /></label>
				<label class="ctl"><span>{t('Open tap flow')} <b class="num">{dec(f.tapLpm, 1)} l/min</b></span><input type="number" min="1" max="60" step="0.5" value={f.tapLpm} onchange={(e) => setFlow({ ...f, tapLpm: Number(e.currentTarget.value) })} /></label>
			</div>
			<div class="muted small">{t('Alarm on all displays when the fresh-water tank drops for 10 minutes at half the flow of an open tap or more ({v} l/min). Measure the tap: fill a bucket for 30 s with the tap fully open, litres × 2.', { v: dec(Math.min(f.pumpLpm, f.tapLpm) / 2, 1) })}</div>
			<b class="small">{t('Report when')}</b>
			<div class="two">
				{#each [
					['waterFastL', 'Fresh water within 1 h (l)', 20, 500, 10],
					['waterNightL', 'Fresh water at night (l)', 5, 200, 5],
					['fuelL', 'Diesel, engine off (l)', 2, 100, 1],
					['rigPct', 'Rig tension deviates (%)', 5, 50, 1],
					['engHotC', 'Engine warmer by (°C)', 2, 30, 1],
					['engColdC', 'Engine cooler by (°C)', 2, 30, 1],
					['dcPct', 'Power use deviates (%)', 10, 90, 5]
				] as [k, label, min, max, step] (k)}
					<label class="ctl"><span>{t(label as string)}</span><input type="number" {min} {max} {step} value={f[k as keyof typeof f]} onchange={(e) => setFlow({ ...f, [k]: Number(e.currentTarget.value) })} /></label>
				{/each}
			</div>
		{/if}
	</section>

	<section>
		<b>{t('Guard zones')}</b>
		<div class="muted small">{t('Sectors relative to the bow. Radar echoes and AIS targets inside raise an alarm.')}</div>
		{#each settings.guard as g, i}
			<div class="zone">
				<label class="chk"><input type="checkbox" bind:checked={g.enabled} /> <b>{t('Zone {n}', { n: i + 1 })}</b></label>
				<div class="two">
					<label class="ctl"><span>{t('From')} <b class="num">{deg(g.start)}°</b></span><input type="range" min="0" max="359" value={deg(g.start)} oninput={(e) => (g.start = Number((e.target as HTMLInputElement).value) * D2R)} /></label>
					<label class="ctl"><span>{t('To')} <b class="num">{deg(g.end)}°</b>{deg(g.end) === deg(g.start) ? ' (360°)' : ''}</span><input type="range" min="0" max="359" value={deg(g.end)} oninput={(e) => (g.end = Number((e.target as HTMLInputElement).value) * D2R)} /></label>
					<label class="ctl"><span>{t('Inner')} <b class="num">{fmtDist(g.inner)}</b></span><input type="range" min="0" max="6" step="0.05" value={g.inner / NM} oninput={(e) => (g.inner = Math.min(Number((e.target as HTMLInputElement).value) * NM, g.outer - 50))} /></label>
					<label class="ctl"><span>{t('Outer')} <b class="num">{fmtDist(g.outer)}</b></span><input type="range" min="0.1" max="12" step="0.05" value={g.outer / NM} oninput={(e) => (g.outer = Math.max(Number((e.target as HTMLInputElement).value) * NM, g.inner + 50))} /></label>
				</div>
				<label class="ctl"><span>{t('Echo sensitivity')} <b class="num">{g.sensitivity}</b> <span class="muted">{t('(strong cells / sweep)')}</span></span><input type="range" min="1" max="60" value={g.sensitivity} oninput={(e) => (g.sensitivity = Number((e.target as HTMLInputElement).value))} /></label>
			</div>
		{/each}
		<label class="chk"><input type="checkbox" bind:checked={settings.aisGuard} /> {t('AIS / ARPA targets in zones alarm too (moving only)')}</label>
	</section>

	<section>
		<b>{t('Sound')}</b>
		<label class="chk"><input type="checkbox" bind:checked={settings.alarmSound} /> {t('Alarm sound')}</label>
		{#if !settings.alarmSound}<div class="warnbox small">{t('All alarm sounds are off. Alarms are only shown, not heard.')}</div>{/if}
		<div class="numrow">
			<input type="range" min="0.1" max="1" step="0.05" bind:value={settings.alarmVolume} aria-label={t('Volume')} />
			<button class="mini" onclick={() => { unlockAudio(); playAlarm(settings.alarmVolume); }}>{t('Test')}</button>
		</div>
		<div class="muted small">{t('iPad: sound works after the first touch on the screen. Keep the iPad unmuted.')}</div>
	</section>

	<section>
		<b>{t('Alarm log')}</b>
		{#each alarms.log.slice(0, 60) as l}
			<div class="log small {l.level}"><span class="muted num">{time(l.t)}</span> <span class="ev">{t(EVENT[l.event])}</span> {l.text}</div>
		{:else}
			<div class="muted small">{t('Empty.')}</div>
		{/each}
	</section>
</div>

<style>
	.plain { border: 0; padding: 0; margin: 0; min-width: 0; display: grid; gap: inherit; }
	.plain:disabled { opacity: 0.45; }
	.wrap { height: 100%; }
	section { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
	.title { display: flex; justify-content: space-between; align-items: center; }
	.btns { display: flex; gap: 6px; }
	.mini { min-height: 28px; padding: 2px 8px; font-size: 12px; }
	.small { font-size: 12px; }
	.alarm { display: flex; gap: 8px; align-items: center; border-left: 4px solid var(--alarm); background: color-mix(in srgb, var(--alarm) 14%, transparent); border-radius: 6px; padding: 4px 6px; }
	.alarm.warning { border-left-color: var(--warn); background: color-mix(in srgb, var(--warn) 12%, transparent); }
	.alarm.acked { opacity: 0.65; }
	.alarm .txt { flex: 1; flex-direction: column; align-items: flex-start; background: transparent; border: 0; text-align: left; padding: 4px; }
	.ctl { display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
	.chk { display: flex; gap: 8px; align-items: center; }
	.zone { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--line); border-radius: 8px; }
	.two { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 12px; }
	.numrow { display: flex; gap: 8px; align-items: center; }
	.warnbox { background: var(--pill-warn); color: var(--pill-fg); border-radius: 6px; padding: 6px 8px; font-weight: 700; }
	.log .ev { text-transform: uppercase; font-size: 10px; font-weight: 700; color: var(--muted); }
	.log.alarm, .log.warning { border: 0; background: none; padding: 0; display: block; }
	.presets { flex-wrap: wrap; }
	.warnline { color: var(--warn); font-weight: 700; }
</style>
