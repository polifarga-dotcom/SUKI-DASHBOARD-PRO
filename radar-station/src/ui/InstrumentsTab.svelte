<script lang="ts">
	// Instrumente: kleines SailSteer + frei wählbare Datenboxen (Wind, Fahrt, Kurs, Tiefe, Umwelt).
	import { onMount } from 'svelte';
	import { settings, DEFAULTS } from '../lib/settings.svelte';
	import { own } from '../data/signalk.svelte';
	import { BOXES, readWind, type Wind } from '../lib/instruments';
	import { gcDist, gcBearing, fmtDist, fmtDeg, fmtSpeed, nmUnit } from '../lib/geo';
	import { t, isDe } from '../lib/i18n.svelte';
	import { nav, navNow } from '../chart/nav.svelte';
	import { tools } from '../radar/tools.svelte';
	import SailSteer from './SailSteer.svelte';
	import SailSteerNemesis from './SailSteerNemesis.svelte';
	import SailSteerGarmin from './SailSteerGarmin.svelte';
	import SailSteerZeus from './SailSteerZeus.svelte';
	import SailSteerRaymarine from './SailSteerRaymarine.svelte';
	import SteerCross from './SteerCross.svelte';
	import TideCard from './TideCard.svelte';
	import SeaWarnCard from './SeaWarnCard.svelte';
	import { startTide } from '../data/tide.svelte';
	import { laylineNow } from '../lib/laylineNow.svelte';
	import { currentNow } from '../lib/current';
	import { D2R, normPi, KN } from '../lib/geo';
	import { bestAngles } from '../lib/polar';
	import { boat } from '../data/boat.svelte';
	import Icon from './Icon.svelte';
	import InstBox from './InstBox.svelte';
	import { mapBoxes, toggleMapBox } from '../data/devprefs.svelte';
	import { coastw, snoozeCoast } from '../data/coastwatch.svelte';

	let w: Wind = $state({ aws: null, awa: null, tws: null, twa: null, twd: null, calc: false });
	let tick = $state(0);
	let edit = $state(false);
	// Polare aus dem Bootsprofil (Setup → Boot): Wende-/Halsenwinkel je Windstärke; ohne Polare gelten die Regler
	const polar = $derived(boat.polar);

	onMount(() => {
		const iv = setInterval(() => {
			w = readWind();
			tick++;
		}, 500);
		const iv2 = setInterval(loadPassage, 60e3);
		return () => {
			clearInterval(iv);
			clearInterval(iv2);
		};
	});

	// ── Passage: Etmal, Trip A/B und Gesamt aus der Kielspur des Pi (wie B&G/Garmin/Raymarine), Distanz/ETA zum Ziel ──
	type Run = { dist: number; mdist: number; max: number; moving: number; t0: number | null } | null;
	let day: Run = $state(null);
	let leg: Run = $state(null);
	let legB: Run = $state(null);
	let total: Run = $state(null);
	const fetchRun = async (since: number, until = 0): Promise<Run> => {
		try {
			const r = await fetch(`/tiles/api/track/dist?since=${since}${until ? `&until=${until}` : ''}`, { cache: 'no-store' });
			return r.ok ? await r.json() : null;
		} catch {
			return null;
		}
	};
	async function loadPassage() {
		day = await fetchRun(Date.now() - 86400e3);
		leg = settings.passageStart ? await fetchRun(settings.passageStart, settings.tripAEnd) : null;
		legB = settings.tripB ? await fetchRun(settings.tripB, settings.tripBEnd) : null;
		total = await fetchRun(0);
	}
	$effect(() => {
		settings.passageStart;
		settings.tripB;
		settings.tripAEnd;
		settings.tripBEnd;
		loadPassage();
	});
	/** Ø-Fahrt (m/s) nur über die Zeit in Fahrt, wie „Moving average“ am MFD */
	const mavg = (r: Run) => (r && r.moving > 60e3 ? r.mdist / (r.moving / 1000) : null);
	const since = (ms: number) => new Date(ms).toLocaleString(isDe() ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
	/** Durchschnitt (m/s) über die tatsächlich aufgezeichnete Zeit */
	const avg = (r: Run) => (r && r.t0 ? r.dist / Math.max(60, (Date.now() - r.t0) / 1000) : null);
	const dur = (ms: number) => {
		const h = Math.floor(ms / 3600e3);
		return h >= 24 ? t('{d} d {h} h', { d: Math.floor(h / 24), h: h % 24 }) : `${h} h ${Math.floor(ms / 60e3) % 60} min`;
	};
	const eta = (dtg: number, speed: number | null) => {
		if (speed == null || speed < 0.25) return '—';
		const ms = (dtg / speed) * 1000;
		if (ms > 60 * 86400e3) return '—';
		return new Date(Date.now() + ms).toLocaleString(isDe() ? 'de-DE' : 'en-GB', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
	};
	// Ziel: aktive Navigation (Wegpunkt der Route / Gehe zu) vor dem gewählten Zielmarker
	const ln = $derived.by(() => {
		tick;
		nav.route;
		nav.leg;
		nav.goto;
		return laylineNow(w);
	});
	const dest = $derived(ln.dest);
	const navDest = $derived(ln.fromNav ? ln.dest : null);
	const toDest = $derived.by(() => {
		tick;
		if (!dest || !own.pos) return null;
		const dtg = gcDist(own.pos, dest.pos);
		const brg = gcBearing(own.pos, dest.pos);
		const vmg = own.sog != null && own.cog != null ? own.sog * Math.cos(own.cog - brg) : null;
		return { dtg, brg, vmg };
	});
	// Wende-/Halsenwinkel: aus der Polare für die aktuelle TWS, sonst die eingestellten Winkel
	const ang = $derived(ln.ang);
	// Ziel-AWA am Wind für die SailSteer-Sektoren: bester Kreuz-TWA + Sollfahrt aus der Polare → scheinbarer Winkel
	const upAwa = $derived.by(() => {
		tick;
		if (!polar || w.tws == null || w.tws / KN < 2) return null;
		const tws = w.tws / KN, b = bestAngles(polar, tws).up, a = b.twa * D2R;
		return Math.atan2(tws * Math.sin(a), tws * Math.cos(a) + b.bsp) / D2R;
	});
	// Wende-/Halsenhilfe zum Ziel aus TWD, Kurs und diesen Winkeln
	const lay = $derived(ln.lay);
	const bow = $derived.by(() => {
		tick;
		return own.hdg ?? own.cog;
	});
	/** Winkel (Grad) relativ zum Bug für SailSteer */
	const rel = (a: number | null | undefined) => (a == null || bow == null ? null : normPi(a - bow) / D2R);
	// Laylines beider Bugs relativ zum Bug (nur Kreuz/Vorwind) und XTE zur Routenlinie
	const lays = $derived.by(() => {
		if (!lay || lay.mode === 'direct') return null;
		const st = lay.tack === 'stbd';
		return { stbd: rel(st ? lay.hdg : lay.otherHdg), port: rel(st ? lay.otherHdg : lay.hdg) };
	});
	// Strömung (SignalK oder aus Logge berechnet) für die Zeus-Ansicht
	const cur = $derived.by(() => {
		tick;
		const c = currentNow();
		const r = c ? rel(c.set) : null;
		return c && r != null ? { rel: r, txt: `${t('Current')} ${fmtSpeed(c.drift)} ${fmtDeg(c.set)}${c.src === 'calc' ? ' ·' : ''}` } : null;
	});
	const xte = $derived.by(() => {
		tick;
		const x = navNow()?.c.xte;
		return x == null ? null : { txt: `${fmtDist(Math.abs(x))} ${x > 0 ? t('stbd') : t('port')}`, warn: Math.abs(x) > settings.navXte };
	});
	// Küstenwache (Pi): Landfall voraus und Korridor-Status, „Ansteuerung“ schaltet die Korridorwarnung 30 min stumm
	const cs = $derived(coastw.ok ? coastw.s : null);
	const snoozed = $derived(!!cs && cs.snoozeUntil > Date.now());
	const hm = (ms: number) => new Date(ms).toLocaleTimeString(isDe() ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
	const coastText = $derived.by(() => {
		if (!cs) return '';
		const c = cs.corridor;
		if (snoozed) return t('Approach until {h}', { h: hm(cs.snoozeUntil) });
		if (!c) return t('off below {k} kn', { k: cs.cfg.minKn });
		if (c.level === 'ok') return t('clear for {m} min', { m: cs.cfg.warnMin });
		return `${c.kind === 'shallow' ? t('Shallow water') : t('Land')} ${t('in {m} min', { m: Math.max(0, Math.round(c.min ?? 0)) })}`;
	});
	const legTime = (m: number) => (own.sog != null && own.sog > 0.25 ? ` · ${Math.round(m / own.sog / 60)} min` : '');
	onMount(startTide);
	// Trip wie am MFD: starten, beenden (Werte bleiben stehen), zurücksetzen bzw. neu starten, löschen (kein Trip)
	const trip = (b: boolean) => ({ st: b ? settings.tripB : settings.passageStart, end: b ? settings.tripBEnd : settings.tripAEnd });
	function setTrip(b: boolean, st: number, end: number) {
		if (b) (settings.tripB = st), (settings.tripBEnd = end);
		else (settings.passageStart = st), (settings.tripAEnd = end);
	}
	function resetTrip(b: boolean) {
		if (trip(b).st && !confirm(t('Reset trip {n}? Distance, time and top speed start again from zero.', { n: b ? 'B' : 'A' }))) return;
		setTrip(b, Date.now(), 0);
	}
	const stopTrip = (b: boolean) => setTrip(b, trip(b).st, Date.now());
	function clearTrip(b: boolean) {
		if (confirm(t('Remove trip {n}? Its values are deleted.', { n: b ? 'B' : 'A' }))) setTrip(b, 0, 0);
	}

	const byId = (id: string) => BOXES.find((b) => b.id === id)!;
	const val = (id: string) => {
		tick;
		return byId(id).value(w);
	};
	// Nemesis-Ecken: frei gewählte Boxen (ohne Position, die ist zweizeilig)
	const cornerOpts = BOXES.filter((b) => b.id !== 'pos');
	const CORNER_NAMES = $derived(['Top left', 'Top right', 'Bottom left', 'Bottom right', 'Centre', ...(settings.sailsteerStyle === 'garmin' ? ['Hub'] : [])]);
	// Eckwerte je Darstellung getrennt gespeichert
	const STYLE_CORNERS = { classic: 'classicCorners', nemesis: 'nemesisCorners', garmin: 'garminCorners', zeus: 'zeusCorners', raymarine: 'raymarineCorners' } as const;
	const cornerIds = $derived(settings[STYLE_CORNERS[settings.sailsteerStyle] ?? 'classicCorners']);
	// Mitte (Index 4); ältere Einstellungen haben nur vier Einträge
	// fehlende Einträge (ältere Einstellungen): Standard der Darstellung
	const cornerId = (i: number) => cornerIds[i] ?? DEFAULTS[STYLE_CORNERS[settings.sailsteerStyle] ?? 'classicCorners'][i] ?? 'stw';
	const corners = $derived.by(() => {
		tick;
		return CORNER_NAMES.map((_, i) => cornerId(i)).map((id) => {
			const b = BOXES.find((x) => x.id === id) ?? byId('stw'); // unbekannte ID (ältere Version) → STW
			const u = typeof b.unit === 'function' ? b.unit() : b.unit;
			return { label: b.label, v: b.value(w), u: u === 'nm' ? nmUnit() : u };
		});
	});
	const noSpeed = $derived.by(() => {
		tick;
		return own.stw == null && own.sog == null;
	});
	const shown = $derived(settings.instBoxes.filter((id) => BOXES.some((b) => b.id === id)));
	// Editor: aktive Kacheln in Anzeige-Reihenfolge, danach die übrigen
	const editList = $derived([...shown.map((id) => BOXES.find((b) => b.id === id)!), ...BOXES.filter((b) => !shown.includes(b.id))]);

	function toggle(id: string) {
		settings.instBoxes = settings.instBoxes.includes(id) ? settings.instBoxes.filter((x) => x !== id) : [...settings.instBoxes, id];
	}
	function move(id: string, dir: -1 | 1) {
		const a = [...shown]; // ohne veraltete IDs, sonst tauscht ▲/▼ mit einer unsichtbaren Kachel
		const i = a.indexOf(id);
		const j = i + dir;
		if (i < 0 || j < 0 || j >= a.length) return;
		[a[i], a[j]] = [a[j], a[i]];
		settings.instBoxes = a;
	}
</script>

<div class="wrap scroll">
	<div class="head">
		<button class="mini" class:on={edit} onclick={() => (edit = !edit)}><Icon name="sliders" size={14} /> {edit ? t('Done') : t('Customise')}</button>
	</div>

	{#if edit}
		<section class="editor">
			<label class="chk"><input type="checkbox" bind:checked={settings.sailsteer} /> SailSteer
				<select bind:value={settings.sailsteerStyle} aria-label={t('SailSteer style')} disabled={!settings.sailsteer}>
					<option value="classic">{t('Classic')}</option>
					<option value="nemesis">Nemesis</option>
					<option value="garmin">Garmin</option>
					<option value="zeus">B&amp;G Zeus</option>
					<option value="raymarine">Raymarine</option>
				</select>
			</label>
			{#if settings.sailsteer}
				<div class="corners">
					{#each CORNER_NAMES as nm, i}
						<label class="ctl"><span class="muted small">{t(nm)}</span>
							<select value={cornerId(i)} onchange={(e) => (cornerIds[i] = e.currentTarget.value)}>
								{#each cornerOpts as b (b.id)}<option value={b.id}>{b.label} – {t(b.name)}</option>{/each}
							</select>
						</label>
					{/each}
				</div>
			{/if}
			<label class="chk"><input type="checkbox" bind:checked={settings.steerCross} /> {t('Steering crosshair')}</label>
			<label class="chk"><input type="checkbox" bind:checked={settings.tideCard} /> {t('Tides')}</label>
			<label class="ctl"><span>{t('Tacking angle (TWA)')} <b class="num">{settings.tackTwa}°</b></span><input type="range" min="30" max="70" step="1" bind:value={settings.tackTwa} /></label>
			<label class="ctl"><span>{t('Gybing angle (TWA)')} <b class="num">{settings.gybeTwa}°</b></span><input type="range" min="120" max="175" step="1" bind:value={settings.gybeTwa} /></label>
			<div class="muted small">{polar ? t('Polar loaded: the layline uses the best angles for the current wind speed. These sliders only apply without wind data or polar.') : t('Used for the layline with a destination marker: the boat’s typical true wind angle close-hauled and downwind.')}</div>
			<div class="erow ehead muted small"><span>{t('Panel')}</span><span>{t('Map')}</span></div>
			{#each editList as b (b.id)}
				{@const on = settings.instBoxes.includes(b.id)}
				<div class="erow">
					<label class="chk"><input type="checkbox" checked={on} onchange={() => toggle(b.id)} /> <b>{b.label}</b> <span class="muted">{t(b.name)}</span></label>
					<span class="arrows">
						{#if on}
							<button class="mini" onclick={() => move(b.id, -1)} aria-label={t('Move up')}>▲</button>
							<button class="mini" onclick={() => move(b.id, 1)} aria-label={t('Move down')}>▼</button>
						{/if}
						<input type="checkbox" class="mapchk" checked={mapBoxes.ids.includes(b.id)} onchange={() => toggleMapBox(b.id)} aria-label={t('{b} on the map', { b: b.label })} title={t('{b} on the map', { b: b.label })} />
					</span>
				</div>
			{/each}
			<div class="muted small">{t('Boxes ticked under “Map” float on the chart and can be dragged anywhere. Their selection and position are stored on the Pi for this device.')}</div>
		</section>
	{:else}
		{#if settings.sailsteer}
			<div class="ss">
				{#if settings.sailsteerStyle === 'zeus'}
					<SailSteerZeus {w} calc={w.calc} bow={bow == null ? null : bow / D2R} {cur} center={corners[4]} {corners} destRel={rel(toDest?.brg)} {lays} {xte} {upAwa} />
				{:else if settings.sailsteerStyle === 'raymarine'}
					<SailSteerRaymarine {w} calc={w.calc} target={ang} center={corners[4]} {corners} destRel={rel(toDest?.brg)} {lays} {xte} />
				{:else if settings.sailsteerStyle === 'garmin'}
					<SailSteerGarmin {w} calc={w.calc} center={corners[4]} hub={corners[5]} {corners} destRel={rel(toDest?.brg)} {lays} {xte} {upAwa} />
				{:else if settings.sailsteerStyle === 'nemesis'}
					<SailSteerNemesis
						{w}
						calc={w.calc}
						bow={bow == null ? null : bow / D2R}
						center={corners[4]}
						{corners}
						destRel={rel(toDest?.brg)}
						{lays}
					{xte}
						{upAwa}
					/>
				{:else}
				<SailSteer
					{w}
					calc={w.calc}
					center={corners[4]}
					{corners}
					destRel={rel(toDest?.brg)}
					{lays}
					{xte}
					{upAwa}
				/>
				{/if}
			</div>
		{/if}
		{#if settings.steerCross}<SteerCross />{/if}
		<div class="grid">
			{#each shown as id (id)}
				<div class:wide={id === 'pos'}><InstBox {id} {w} /></div>
			{:else}
				<div class="muted empty">{t('No boxes selected – tap “Customise”.')}</div>
			{/each}
		</div>
		{#if noSpeed}<div class="muted small pad">{t('No speed data – true wind cannot be calculated.')}</div>{/if}

		<!-- Box wie Mond: Kopf mit DTG bzw. Etmal und Pfeil, Rest zum Ausklappen (Zustand je Gerät) -->
		<details class="card" open={!settings.cardClosed.includes('passage')} ontoggle={(e) => (settings.cardClosed = e.currentTarget.open ? settings.cardClosed.filter((x) => x !== 'passage') : [...new Set([...settings.cardClosed, 'passage'])])}>
			<summary class="ph">
				<b>{t('Passage')}</b>
				<span class="num small">{toDest ? `DTG ${fmtDist(toDest.dtg)}` : `24 h ${fmtDist(day?.dist)}`}</span>
				<span class="chev"><Icon name="chevronRight" size={14} /></span>
			</summary>
			<div class="trips">
				<span></span><span class="muted">{t('Distance run')}</span><span class="muted" title={t('Average while moving (over 1.5 kn)')}>Ø</span><span class="muted">Max</span><span></span>
				<span>{t('Day’s run (24 h)')}</span><b class="num">{fmtDist(day?.dist)}</b><span class="num">{fmtSpeed(avg(day))}</span><span class="num">{fmtSpeed(day?.max)}</span><span></span>
				{#each [false, true] as b}
					{@const r = b ? legB : leg}
					{@const st = trip(b).st}
					{@const end = trip(b).end}
					{@const n = b ? 'B' : 'A'}
					<span>Trip {b ? 'B' : 'A'}</span>
					{#if st}
						<b class="num">{fmtDist(r?.dist)}</b><span class="num">{fmtSpeed(mavg(r))}</span><span class="num">{fmtSpeed(r?.max)}</span>
					{:else}
						<span class="muted span3">{t('not started')}</span>
					{/if}
					<span class="tbtn">
						{#if st && !end}
							<button class="mini ic" onclick={() => stopTrip(b)} title={t('End trip {n}', { n })} aria-label={t('End trip {n}', { n })}><Icon name="stop" size={13} /></button>
							<button class="mini ic" onclick={() => resetTrip(b)} title={t('Reset trip {n}', { n })} aria-label={t('Reset trip {n}', { n })}><Icon name="reset" size={14} /></button>
						{:else}
							<button class="mini ic" onclick={() => resetTrip(b)} title={t('Start trip {n}', { n })} aria-label={t('Start trip {n}', { n })}><Icon name="play" size={14} /></button>
							{#if st}<button class="mini ic" onclick={() => clearTrip(b)} title={t('Remove trip {n}', { n })} aria-label={t('Remove trip {n}', { n })}><Icon name="trash" size={14} /></button>{/if}
						{/if}
					</span>
					{#if st}<span class="sub muted">{end ? t('{a} – {b}', { a: since(st), b: since(end) }) + ' · ' + t('ended') : t('since {d}', { d: since(st) })} · {dur((end || Date.now()) - st)} · {t('underway {d}', { d: dur(r?.moving ?? 0) })}</span>{/if}
				{/each}
				<span>{t('Total')}</span><b class="num">{fmtDist(total?.dist)}</b><span class="num">{fmtSpeed(mavg(total))}</span><span class="num">{fmtSpeed(total?.max)}</span><span></span>
				{#if total?.t0}<span class="sub muted">{t('Keel track since {d}', { d: since(total.t0) })} · {t('underway {d}', { d: dur(total.moving) })}</span>{/if}
			</div>
			{#if cs?.landfall}
				<div class="prow"><span>{t('Landfall ahead')}</span><b class="num">{cs.landfall.m != null && cs.landfall.min != null ? `${fmtDist(cs.landfall.m)} · ${dur(cs.landfall.min * 60e3)}` : t('no land within {n} nm', { n: 100 })}</b></div>
			{/if}
			{#if cs?.cfg.on}
				<div class="prow">
					<span>{t('Coast watch')}</span>
					<span class="cw">
						<b class="num" class:cwarn={cs.corridor?.level === 'warn' && !snoozed} class:calarm={cs.corridor?.level === 'alarm' && !snoozed}>{coastText}</b>
						<button class="mini" onclick={() => snoozeCoast(snoozed ? 0 : 30)}>{snoozed ? t('Approach off') : t('Approach 30 min')}</button>
					</span>
				</div>
			{/if}
			<label class="prow">
				<span>{t('Destination')}</span>
				{#if navDest}<b>{navDest.label} <span class="muted small">({t('active navigation')})</span></b>{:else}<select bind:value={settings.destId}>
					<option value={null}>—</option>
					{#each tools.markers as m (m.id)}<option value={m.id}>{m.label}</option>{/each}
				</select>{/if}
			</label>
			{#if toDest}
				<div class="prow"><span>DTG · BRG</span><b class="num">{fmtDist(toDest.dtg)} · {fmtDeg(toDest.brg)}</b></div>
				<div class="prow"><span>VMG</span><b class="num">{fmtSpeed(toDest.vmg)}</b></div>
				<div class="prow"><span>{t('ETA at VMG')}</span><b class="num">{eta(toDest.dtg, toDest.vmg)}</b></div>
				<div class="prow"><span>{t('ETA at 24 h average')}</span><b class="num">{eta(toDest.dtg, avg(day))}</b></div>
				{#if lay}
					<div class="prow">
						<span>{t('Layline')} <span class="muted">TWA {lay.mode === 'run' ? ang.down : ang.up}°{ang.polar ? ' · ' + t('polar') : ''}</span></span>
						<b class="num">{lay.mode === 'direct' ? t('fetchable directly') : t(lay.mode === 'beat' ? 'Tack in {d}' : 'Gybe in {d}', { d: fmtDist(lay.toLayline) }) + legTime(lay.toLayline)}</b>
					</div>
					{#if lay.mode !== 'direct'}
						<div class="prow"><span>{t('Then on {s} tack', { s: lay.tack === 'stbd' ? t('port') : t('starboard') })}</span><b class="num" title={t('Course to steer after the tack/gybe, true (°T)')}>{t('Course')} {fmtDeg(lay.otherHdg)}T · {fmtDist(lay.after)}</b></div>
					{/if}
				{/if}
			{:else if !tools.markers.length}
				<div class="muted small">{t('Place a marker on the radar (right-click or long press) and choose it as destination.')}</div>
			{/if}
		</details>
		<SeaWarnCard />
		{#if settings.tideCard}<TideCard />{/if}
	{/if}
</div>

<style>
	.wrap { height: 100%; }
	.head { display: flex; justify-content: flex-end; padding: 8px 10px 0; }
	.mini { min-height: 28px; padding: 2px 10px; font-size: 12px; }
	.cw { display: flex; gap: 8px; align-items: center; }
	.cwarn { color: var(--warn); }
	.calarm { color: var(--alarm); }
	.ss { padding: 6px 10px 2px; }
	.corners { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
	.corners select { width: 100%; font: inherit; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 4px 6px; min-height: 32px; }
	.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; padding: 8px 10px 12px; }
	.wide { grid-column: 1 / -1; }
	.ehead { font-weight: 700; }
	.mapchk { flex: none; margin-left: 6px; }
	.editor { padding: 8px 12px 12px; display: flex; flex-direction: column; gap: 6px; }
	.erow { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
	.chk { display: flex; gap: 8px; align-items: center; font-size: 13px; }
	.ctl { display: flex; flex-direction: column; gap: 3px; font-size: 13px; }
	.arrows { display: flex; gap: 4px; }
	.empty { grid-column: 1 / -1; padding: 16px; text-align: center; }
	.pad { padding: 0 12px 12px; }
	.card { margin: 0 10px 12px; padding: 8px 10px; background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; display: flex; flex-direction: column; gap: 6px; }
	.card:not([open]) { gap: 0; }
	.ph { display: flex; align-items: center; gap: 8px; cursor: pointer; list-style: none; min-height: 24px; }
	.ph::-webkit-details-marker { display: none; }
	.ph b { flex: 1; }
	.chev { display: grid; color: var(--muted); transition: transform 0.15s; }
	details[open] .chev { transform: rotate(90deg); }
	.trips { display: grid; grid-template-columns: 1fr auto auto auto auto; gap: 3px 10px; align-items: center; font-size: 13px; }
	.trips b { font-size: 15px; }
	.trips .num { text-align: right; white-space: nowrap; }
	.trips .sub { grid-column: 1 / -1; font-size: 11px; margin: -3px 0 3px; }
	.trips .span3 { grid-column: span 3; text-align: right; font-size: 12px; }
	.trips > span:not(.sub):not(.span3) { white-space: nowrap; }
	.tbtn { display: flex; gap: 3px; justify-content: flex-end; }
	.trips .ic { min-height: 26px; padding: 0; width: 28px; display: grid; place-items: center; }
	.small { font-size: 12px; }
	.prow { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; }
	.prow b { font-size: 15px; text-align: right; }
	.prow select { max-width: 50%; }
</style>
