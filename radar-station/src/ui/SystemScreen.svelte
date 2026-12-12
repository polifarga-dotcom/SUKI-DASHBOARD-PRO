<script lang="ts">
	// System: Energiefluss (Cerbo über Node-RED, wie Mini Dash Screen 2), Batterien, Solar, Tanks und Shelly-Schalter
	import { onMount } from 'svelte';
	import { nr, setServiceAt } from '../data/nodered.svelte';
	import { shelly, loadShelly, switchShelly, scanShelly } from '../data/shelly.svelte';
	import { t } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';
	import UsageStats from './UsageStats.svelte';

	let { onclose }: { onclose: () => void } = $props();
	/** offene Verbrauchsstatistik: Tank-Name oder 'battery' */
	let stats = $state<null | { k: string; kind: 'water' | 'fuel' | 'battery' | 'solar'; title: string }>(null);

	onMount(() => {
		loadShelly();
		const iv = setInterval(loadShelly, 3000);
		return () => clearInterval(iv);
	});

	const e = $derived(nr.ok && nr.energy?.ok ? nr.energy : null);
	const thr = $derived(nr.batt?.thr ?? 20);
	const f = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(d));
	const socCls = (s: number | null | undefined) => (s == null ? '' : s > 50 ? 'ok' : s > thr ? 'warn' : 'alarm');
	/** Verlauf als SVG-Pfad (0…100 × 0…30) */
	function spark(h: (number | null)[] | undefined) {
		const ok = (h ?? []).filter((v): v is number => v != null);
		if (!h || ok.length < 2) return '';
		const lo = Math.min(...ok), hi = Math.max(...ok), span = hi - lo || 1;
		let d = '', pen = 'M'; // Lücken (keine Messwerte) nicht verbinden
		h.forEach((v, i) => {
			if (v == null) return void (pen = 'M');
			d += `${pen}${((i / (h.length - 1)) * 100).toFixed(1)},${(28 - ((v - lo) / span) * 26).toFixed(1)}`;
			pen = 'L';
		});
		return d;
	}
	const TANK_COL: Record<string, string> = { water: 'var(--accent)', fuel: '#d9a441', black: '#8d7a68' };

	// Motor & Reichweite wie Mini Dash Screen „Engine“: Drehzahlmesser 240°, rechts Kacheln
	const eg = $derived(nr.ok ? nr.engine : null);
	const max = $derived(eg?.max || 3000);
	const red = $derived(eg?.red || 2700);
	const rpm = $derived(eg?.on ? eg.rpm : null);
	const ticks = $derived(Array.from({ length: Math.floor(max / 100) + 1 }, (_, i) => i * 100));
	const ang = (v: number) => -120 + (Math.max(0, Math.min(max, v)) / max) * 240;
	const pol = (r: number, a: number) => [100 + r * Math.sin((a * Math.PI) / 180), 100 - r * Math.cos((a * Math.PI) / 180)];
	function arc(r: number, a0: number, a1: number) {
		const [x0, y0] = pol(r, a0), [x1, y1] = pol(r, a1);
		return `M${x0.toFixed(1)},${y0.toFixed(1)} A${r},${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(1)},${y1.toFixed(1)}`;
	}
	const needle = $derived.by(() => {
		const a = ang(rpm ?? 0);
		return [pol(74, a), pol(5, a - 90), pol(16, a + 180), pol(5, a + 90)].map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');
	});
	/** Service-Reset-Dialog: gewählte Motorstunde, null = zu */
	let svc = $state<number | null>(null);
	let svcErr = $state(false);
	async function svcSave() {
		svcErr = !(await setServiceAt(svc!));
		if (!svcErr) svc = null;
	}
	const svcOk = $derived(eg?.svcLeft != null && (eg.svcInt ?? 0) > 0);
	const onBoard = $derived(eg?.totalL != null ? ` · ${t('{l} l on board', { l: eg.totalL })}` : '');
</script>

{#snippet statBtn(k: string, kind: 'water' | 'fuel' | 'battery' | 'solar', title: string)}
	<button class="stat" onclick={() => (stats = { k, kind, title })} title={t('Usage statistics')} aria-label="{t('Usage statistics')}: {title}"><Icon name="stats" size={15} /></button>
{/snippet}

<div class="sys">
	<header class="shead">
		<b><Icon name="battery" size={18} /> {t('System')}</b>
		<button class="close" onclick={onclose} aria-label={t('Close')} title={t('Close')}><Icon name="x" /></button>
	</header>

	<div class="grid">
		{#if !nr.ok}<p class="err small wide">{t('Node-RED not reachable – no energy and tank data.')}</p>
		{:else if !e}<p class="warn small wide">{t('No current data from the Cerbo GX.')}</p>{/if}

		<section class="card wide">
			<h3>{t('Energy flow')}</h3>
			<div class="flow">
				<div class="box" class:on={e?.shore.on}><span class="lbl"><Icon name="plug" size={15} /> {t('Shore')}</span><b class="num">{e ? (e.shore.on ? `${f(e.shore.w)} W` : t('Disconnected')) : '—'}</b><span class="sub num">{e?.shore.on && e.shore.v ? `${f(e.shore.v)} V` : ''}</span></div>
				<div class="box" class:on={!!e && e.inv.st !== 'Off'}><span class="lbl"><Icon name="power" size={15} /> {t('Inverter / charger')}</span><b>{e?.inv.st ?? '—'}</b><span class="sub num">{e && e.inv.w ? `${f(e.inv.w)} W` : ''}</span></div>
				<div class="box" class:on={(e?.ac.w ?? 0) > 5}><span class="lbl">{t('AC loads')}</span><b class="num">{f(e?.ac.w)} W</b></div>
				<div class="box" class:on={(e?.pv.w ?? 0) > 5}><span class="lbl"><Icon name="sun" size={15} /> {t('Solar')}{@render statBtn('solar', 'solar', t('Solar'))}</span><b class="num">{f(e?.pv.w)} W</b><span class="sub num">{e?.pv.a ? `${f(e.pv.a, 1)} A` : ''}</span></div>
				<div class="box bat {socCls(e?.bat.soc)}"><span class="lbl"><Icon name="battery" size={15} /> {e?.bat.n || t('Battery')}{@render statBtn('battery', 'battery', e?.bat.n || t('Battery'))}</span><b class="num">{f(e?.bat.soc)} %</b><span class="sub num">{f(e?.bat.v, 2)} V · {f(e?.bat.a, 1)} A · {f(e?.bat.w)} W</span><span class="sub">{e ? (e.bat.st === 'Charging' && e.bat.ttf ? t('Full in {t} h', { t: e.bat.ttf }) : t(e.bat.st)) : ''}{e?.bat.ttg ? ` · ${e.bat.ttg}` : ''}</span></div>
				<div class="box" class:on={(e?.dc.w ?? 0) > 5}><span class="lbl">{t('DC loads')}</span><b class="num">{f(e?.dc.w)} W</b></div>
			</div>
		</section>

		<section class="card">
			<h3>{t('Batteries')}{@render statBtn('battery', 'battery', e?.bat.n || t('Battery'))}</h3>
			{#if e}
				{#each [{ n: e.bat.n || t('Battery'), soc: e.bat.soc, v: e.bat.v, a: e.bat.a }, ...e.bats] as b, i}
					<div class="row"><span>{b.n}</span><span class="num muted">{f(b.v, 2)} V · {f(b.a, 1)} A{#if i > 0}{@render statBtn('bat:' + b.n, 'battery', b.n)}{/if}</span></div>
					<div class="bar"><i class={socCls(b.soc)} style="width:{Math.max(0, Math.min(100, b.soc ?? 0))}%"></i><span class="num">{f(b.soc)} %</span></div>
				{/each}
				{#if e.bat.hist?.length}<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none"><path d={spark(e.bat.hist)} /></svg><span class="muted small cap">{t('Main battery current, last 10 min')}</span>{/if}
			{:else}<p class="muted">—</p>{/if}
		</section>

		<section class="card">
			<h3>{t('Solar')}{@render statBtn('solar', 'solar', t('Solar'))}</h3>
			{#if e}
				<div class="row big"><b class="num">{f(e.pv.w)} W</b><span class="num muted">{t('today')} {f(e.pv.today, 2)} kWh · {t('yesterday')} {f(e.pv.yest, 2)} kWh</span></div>
				{#if e.pv.hist?.length}<svg class="spark sun" viewBox="0 0 100 30" preserveAspectRatio="none"><path d={spark(e.pv.hist)} /></svg><span class="muted small cap">{t('Solar power, last 10 min')}</span>{/if}
				<div class="mppt">{#each e.pv.mppts as m}<div class="row"><span title={m.n}>{m.n}</span><span class="num">{f(m.w)} W <span class="muted">· {f(m.kwh, 2)} kWh</span></span></div>{/each}</div>
			{:else}<p class="muted">—</p>{/if}
		</section>

		<section class="card">
			<h3>{t('Tanks')}</h3>
			{#each nr.tanks as tk}
				<div class="row"><span>{tk.name}</span><span class="num muted">{tk.l != null ? `${f(tk.l)} / ${f(tk.cap)} l` : ''}{#if tk.kind !== 'black'}{@render statBtn(tk.name, tk.kind, tk.name)}{/if}</span></div>
				<div class="bar" class:warn={tk.st === 'warn'} class:alarm={tk.st === 'high'}><i style="width:{Math.max(0, Math.min(100, tk.pct ?? 0))}%; background:{TANK_COL[tk.kind] ?? 'var(--accent)'}"></i><span class="num">{f(tk.pct)} %</span></div>
			{:else}<p class="muted">{t('No tank data.')}</p>{/each}
		</section>

		<section class="card">
			<h3>{t('Switches (Shelly)')}</h3>
			{#each shelly.devices as d (d.id)}
				<div class="row sw">
					<span class:muted={!d.ok}>{d.name}{#if !d.ok} <span class="small">({t('offline')})</span>{/if}</span>
					{#if d.w != null}<span class="num muted">{f(d.w)} W</span>{/if}
					<button class="tog" class:on={!!d.on} disabled={!d.ok || shelly.busy === d.id} aria-pressed={!!d.on} onclick={() => switchShelly(d.id, !d.on)}><Icon name="power" size={16} /> {d.on ? t('On') : t('Off')}</button>
				</div>
			{:else}<p class="muted">{shelly.loaded ? t('No Shelly devices found in the boat LAN.') : '…'}</p>{/each}
			{#if shelly.err}<p class="err small">{t(shelly.err)}</p>{/if}
			<button class="mini" onclick={scanShelly} disabled={shelly.scanning}>{shelly.scanning ? t('searching…') : t('Search again')}</button>
		</section>

		<section class="card span2">
			<h3>{t('Engine & range')}</h3>
			{#if eg}
				<div class="eng">
					<svg class="tacho" viewBox="0 0 200 172" role="img" aria-label="{t('Engine speed')}: {rpm ?? '—'} rpm">
						<path class="trk" d={arc(80, -120, 120)} />
						<path class="grn" d={arc(91, ang(eg.g0 ?? 1800), ang(eg.g1 ?? 2200))} />
						<path class="redz" d={arc(91, ang(red), 120)} />
						{#if rpm}<path class="val" class:hi={rpm >= red} d={arc(80, -120, ang(rpm))} />{/if}
						{#each ticks as k}
							{@const maj = k % 500 === 0}
							{@const [x0, y0] = pol(maj ? 66 : 70, ang(k))}{@const [x1, y1] = pol(76, ang(k))}{@const [lx, ly] = pol(54, ang(k))}
							<line class="tick" class:maj x1={x0} y1={y0} x2={x1} y2={y1} />
							{#if maj}<text class="tl" x={lx} y={ly + 4.5}>{k / 100}</text>{/if}
						{/each}
						<!-- Nadel immer sichtbar, bei Motor aus auf 0 (wie Mini Dash) -->
						<polygon class="needle" points={needle} /><circle class="hub" cx="100" cy="100" r="7" />
						<text class="rpm num" x="100" y="148">{rpm ?? '—'}</text>
						<text class="unit" x="100" y="164">{rpm == null ? t('engine off') : 'RPM'}</text>
					</svg>
					<div class="etiles">
						<div class="et {eg.tst}">
							<span class="lbl">{t('Temperature')}{#if eg.talarm != null}<span class="thr num">max {eg.talarm} °C</span>{/if}</span>
							<b class="num">{eg.temp != null ? `${eg.temp} °C` : '—'}</b><span class="sub">{eg.tempLive ? t('coolant') : eg.temp != null ? t('last known') : ''}</span>
						</div>
						<div class="et">
							<span class="lbl">{t('Engine hours')}{#if eg.hrs != null && svc == null}<button class="stat" onclick={() => (svc = Math.round(eg.hrs!))} title={t('Reset service counter')} aria-label={t('Reset service counter')}><Icon name="edit" size={15} /></button>{/if}</span>
							<b class="num">{eg.hrs != null ? `${f(eg.hrs, 1)} h` : '—'}</b>
							{#if svc != null}
								<span class="sub">{t('Service done at engine hours')}</span>
								<div class="svrow">
									<button disabled={svc <= 0} onclick={() => (svc = Math.max(0, svc! - 1))} aria-label={t('One hour less')}><Icon name="minus" size={16} /></button>
									<b class="num">{svc} h</b>
									<button disabled={svc >= Math.ceil(eg.hrs ?? 0)} onclick={() => (svc = Math.min(Math.ceil(eg.hrs ?? 0), svc! + 1))} aria-label={t('One hour more')}><Icon name="plus" size={16} /></button>
								</div>
								<div class="svrow act">
									<button onclick={() => ((svc = null), (svcErr = false))}>{t('Cancel')}</button>
									<button class="pri" onclick={svcSave}><Icon name="check" size={16} /> {t('Reset')}</button>
								</div>
								{#if svcErr}<span class="sub over">{t('Could not save – Node-RED not reachable.')}</span>{/if}
							{:else if svcOk}
								<span class="sub" class:over={eg.svcLeft! < 0}>{eg.svcLeft! >= 0 ? t('service in {h} h', { h: Math.round(eg.svcLeft!) }) : t('service overdue +{h} h', { h: Math.round(-eg.svcLeft!) })}</span>
								<div class="bar thin"><i class={eg.svcLeft! < 0 ? 'alarm' : 'ok'} style="width:{Math.max(0, Math.min(100, ((eg.svcInt! - eg.svcLeft!) / eg.svcInt!) * 100))}%"></i></div>
							{/if}
						</div>
						<div class="et">
							<span class="lbl">{t('Fuel rate')}</span>
							<b class="num">{eg.lph != null ? `${f(eg.lph, 1)} l/h` : '—'}</b>
							<span class="sub">{eg.lph != null ? (eg.est ? t('estimated from rpm') : t('sensor')) : eg.on ? '' : t('engine off')}</span>
						</div>
						<div class="et">
							<span class="lbl">{t('Diesel')}{#if eg.totalL != null}<span class="thr num">{eg.totalL} l</span>{/if}</span>
							<div class="row"><span>{t('Main')}</span><span class="num">{f(eg.fuelPct)} % <span class="muted">{eg.fuelL != null ? `${eg.fuelL} l` : ''}</span></span></div>
							<div class="bar thin"><i style="width:{Math.max(0, Math.min(100, eg.fuelPct ?? 0))}%; background:{TANK_COL.fuel}"></i></div>
							{#if eg.day}
								<div class="row"><span>{t('Day tank')}</span><span class="num" class:warn={eg.daySt === 'warn'} class:err={eg.daySt === 'high'}>{f(eg.dayPct)} % <span class="muted">{eg.dayL != null ? `${eg.dayL} l` : ''}</span></span></div>
								<div class="bar thin"><i style="width:{Math.max(0, Math.min(100, eg.dayPct ?? 0))}%; background:#f5c76b"></i></div>
							{/if}
						</div>
						<div class="et range">
							<span class="lbl">{eg.rangePlan ? t('Range (planning)') : t('Range at current rpm')}</span>
							<div class="rv"><b class="num">{eg.rangeH != null ? `${f(eg.rangeH, 1)} h` : '—'}</b>{#if eg.rangeNm != null}<b class="num">{eg.rangeNm} nm</b>{/if}</div>
							<span class="sub">{eg.rangePlan
								? t('engine off – planning {l} l/h at {k} kn', { l: f(eg.planLph, 1), k: eg.planSog ?? '—' })
								: eg.rangeH == null ? t('engine off')
								: eg.rangeNm != null ? t('at {l} l/h and {k} kn SOG', { l: f(eg.lph, 1), k: eg.sog ?? '—' })
								: t('at {l} l/h (no SOG)', { l: f(eg.lph, 1) })}{onBoard}</span>
						</div>
					</div>
				</div>
			{:else}<p class="muted">{t('No engine data.')}</p>{/if}
		</section>
	</div>
	{#if stats}<UsageStats {...stats} onclose={() => (stats = null)} />{/if}
</div>

<style>
	.sys { position: absolute; inset: 0; z-index: 40; background: var(--panel); display: flex; flex-direction: column; }
	.shead { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid var(--line); }
	.shead b { display: flex; align-items: center; gap: 8px; font-size: 16px; }
	.grid { flex: 1; min-height: 0; overflow-y: auto; padding: 10px; display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 10px; align-content: start; }
	.wide { grid-column: 1 / -1; margin: 0; }
	.card { border: 1px solid var(--line); border-radius: 10px; background: var(--panel-2); padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; }
	h3 { margin: 0 0 2px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted, #8aa); }
	.flow { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
	.box { border: 1px solid var(--line); border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 2px; min-width: 0; opacity: 0.6; }
	.box.on, .box.bat { opacity: 1; border-color: var(--accent); }
	.box.bat.ok { border-color: var(--ok); } .box.bat.warn { border-color: var(--warn); } .box.bat.alarm { border-color: var(--alarm); }
	.box b { font-size: 20px; overflow-wrap: anywhere; }
	.lbl { display: flex; align-items: center; gap: 5px; font-size: 12px; color: var(--muted, #8aa); }
	.sub { font-size: 12px; color: var(--muted, #8aa); }
	.row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: 14px; }
	.row.big { flex-wrap: wrap; }
	.row.big b { font-size: 22px; white-space: nowrap; }
	.row.sw { align-items: center; min-height: 32px; }
	.row.sw > span:first-child { flex: 1; }
	.bar { position: relative; display: flex; align-items: center; height: 16px; border-radius: 5px; background: var(--btn); overflow: hidden; border: 1px solid transparent; }
	.bar.warn { border-color: var(--warn); } .bar.alarm { border-color: var(--alarm); }
	.bar i { position: absolute; inset: 0 auto 0 0; background: var(--accent); }
	.bar i.ok { background: var(--ok); } .bar i.warn { background: var(--warn); } .bar i.alarm { background: var(--alarm); }
	.bar span { position: relative; padding-left: 6px; font-size: 12px; line-height: 1; font-weight: 600; text-shadow: 0 0 3px rgb(0 0 0 / 70%); color: #fff; }
	.spark { width: 100%; height: 40px; }
	.spark path { fill: none; stroke: var(--accent); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
	.spark.sun path { stroke: #ffc400; }
	.row .stat { margin-left: 8px; }
	.stat { min-height: 22px; min-width: 30px; padding: 2px 6px; margin-left: auto; }
	h3 { display: flex; align-items: center; }
	.lbl { width: 100%; }
	.tog { min-width: 84px; min-height: 30px; padding-block: 2px; gap: 6px; }
	.tog.on { background: color-mix(in srgb, var(--ok) 18%, transparent); color: var(--ok); border-color: var(--ok); }
	.mini { align-self: flex-start; min-height: 30px; padding: 2px 10px; }
	.small { font-size: 12px; }
	.err { color: var(--alarm); }
	.warn { color: var(--warn); }
	.span2 { grid-column: span 2; }
	.eng { display: grid; grid-template-columns: minmax(180px, 230px) 1fr; gap: 12px; align-items: center; }
	.tacho { width: 100%; }
	.tacho path { fill: none; }
	.tacho .trk { stroke: color-mix(in srgb, var(--text, #fff) 14%, transparent); stroke-width: 10; }
	.tacho .val { stroke: var(--accent); stroke-width: 10; } .tacho .val.hi { stroke: var(--alarm); }
	.tacho .grn { stroke: var(--ok); stroke-width: 5; } .tacho .redz { stroke: var(--alarm); stroke-width: 5; }
	.tacho .tick { stroke: color-mix(in srgb, var(--text, #fff) 55%, transparent); stroke-width: 1.2; }
	.tacho .tick.maj { stroke: var(--text, #fff); stroke-width: 2.5; }
	.tacho .tl { fill: var(--text, #fff); font-size: 13px; font-weight: 700; text-anchor: middle; }
	.tacho .needle { fill: var(--alarm); }
	.tacho .hub { fill: var(--panel-2); stroke: var(--alarm); stroke-width: 2.5; }
	.tacho .rpm { fill: var(--text, #fff); font-size: 26px; font-weight: 700; text-anchor: middle; }
	.tacho .unit { fill: var(--muted, #8aa); font-size: 10px; text-anchor: middle; letter-spacing: 0.06em; }
	.mppt { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 14px; }
	.mppt .row { font-size: 13px; }
	.mppt .row > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.mppt .row > span:last-child { white-space: nowrap; }
	.etiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; min-width: 0; }
	.et { border: 1px solid var(--line); border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
	.et.warn { border-color: var(--warn); } .et.alarm { border-color: var(--alarm); }
	.et b { font-size: 20px; }
	.et .row { font-size: 13px; }
	.thr { margin-left: auto; font-size: 11px; }
	.sub.over { color: var(--alarm); }
	.bar.thin { height: 6px; }
	.range { grid-column: span 2; }
	.svrow { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
	.svrow button { min-height: 36px; flex: 1; gap: 4px; min-width: 0; padding: 4px 6px; }
	.svrow.act { flex-wrap: wrap; }
	.svrow.act button { flex: 1 1 100px; }
	.svrow b { flex: 1; text-align: center; font-size: 18px; }
	.svrow .pri { border-color: var(--accent); color: var(--accent); }
	.rv { display: flex; gap: 24px; }
	/* niedrige Bildschirme (iPad Pro 11″, iPad mini im Vollbild): kompakter, damit die Übersicht ohne Scrollen passt */
	@media (max-height: 860px) {
		.shead { padding: 4px 12px; }
		.card { gap: 4px; }
		.box { padding: 5px 8px; }
		.box b, .et b { font-size: 17px; }
		.spark { height: 28px; }
		.row.sw { min-height: 28px; }
		.tog { min-height: 26px; }
		.eng { grid-template-columns: minmax(150px, 190px) 1fr; }
		.et { padding: 5px 8px; gap: 2px; }
	}
	/* iPad mini im Vollbild (768 px hoch) */
	@media (max-height: 800px) {
		.grid { padding: 6px; gap: 6px; }
		.box { padding: 3px 8px; }
		.bar { height: 13px; }
		.cap { display: none; }
	}
	@container screens (max-width: 820px) {
		.eng { grid-template-columns: 1fr; }
		.tacho { max-width: 240px; justify-self: center; }
	}
	@container screens (max-width: 520px) {
		.span2 { grid-column: auto; }
		.flow { grid-template-columns: repeat(2, 1fr); }
		.grid { grid-template-columns: 1fr; padding: 8px; }
		.etiles { grid-template-columns: 1fr 1fr; }
		.range { grid-column: 1 / -1; }
	}
</style>
