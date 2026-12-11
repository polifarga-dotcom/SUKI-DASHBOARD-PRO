<script lang="ts">
	// System: Energiefluss (Cerbo über Node-RED, wie Mini Dash Screen 2), Batterien, Solar, Tanks und Shelly-Schalter
	import { onMount } from 'svelte';
	import { nr } from '../data/nodered.svelte';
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
				<div class="box bat {socCls(e?.bat.soc)}"><span class="lbl"><Icon name="battery" size={15} /> {e?.bat.n || t('Battery')}{@render statBtn('battery', 'battery', e?.bat.n || t('Battery'))}</span><b class="num">{f(e?.bat.soc)} %</b><span class="sub num">{f(e?.bat.v, 2)} V · {f(e?.bat.a, 1)} A · {f(e?.bat.w)} W</span><span class="sub">{e ? t(e.bat.st) : ''}{e?.bat.ttg ? ` · ${e.bat.ttg}` : ''}</span></div>
				<div class="box" class:on={(e?.dc.w ?? 0) > 5}><span class="lbl">{t('DC loads')}</span><b class="num">{f(e?.dc.w)} W</b></div>
			</div>
		</section>

		<section class="card">
			<h3>{t('Batteries')}{@render statBtn('battery', 'battery', e?.bat.n || t('Battery'))}</h3>
			{#if e}
				{#each [{ n: e.bat.n || t('Battery'), soc: e.bat.soc, v: e.bat.v, a: e.bat.a }, ...e.bats] as b}
					<div class="row"><span>{b.n}</span><span class="num muted">{f(b.v, 2)} V · {f(b.a, 1)} A</span></div>
					<div class="bar"><i class={socCls(b.soc)} style="width:{Math.max(0, Math.min(100, b.soc ?? 0))}%"></i><span class="num">{f(b.soc)} %</span></div>
				{/each}
				{#if e.bat.hist?.length}<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none"><path d={spark(e.bat.hist)} /></svg><span class="muted small">{t('Main battery current, last 10 min')}</span>{/if}
			{:else}<p class="muted">—</p>{/if}
		</section>

		<section class="card">
			<h3>{t('Solar')}{@render statBtn('solar', 'solar', t('Solar'))}</h3>
			{#if e}
				<div class="row big"><b class="num">{f(e.pv.w)} W</b><span class="num muted">{t('today')} {f(e.pv.today, 2)} kWh · {t('yesterday')} {f(e.pv.yest, 2)} kWh</span></div>
				{#if e.pv.hist?.length}<svg class="spark sun" viewBox="0 0 100 30" preserveAspectRatio="none"><path d={spark(e.pv.hist)} /></svg><span class="muted small">{t('Solar power, last 10 min')}</span>{/if}
				{#each e.pv.mppts as m}<div class="row"><span>{m.n}</span><span class="num">{f(m.w)} W <span class="muted">· {f(m.kwh, 2)} kWh</span></span></div>{/each}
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
	</div>
	{#if stats}<UsageStats {...stats} onclose={() => (stats = null)} />{/if}
</div>

<style>
	.sys { position: absolute; inset: 0; z-index: 40; background: var(--panel); display: flex; flex-direction: column; }
	.shead { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid var(--line); }
	.shead b { display: flex; align-items: center; gap: 8px; font-size: 16px; }
	.grid { flex: 1; min-height: 0; overflow-y: auto; padding: 12px; display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; align-content: start; }
	.wide { grid-column: 1 / -1; margin: 0; }
	.card { border: 1px solid var(--line); border-radius: 10px; background: var(--panel-2); padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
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
	.row.sw { align-items: center; min-height: 44px; }
	.row.sw > span:first-child { flex: 1; }
	.bar { position: relative; display: flex; align-items: center; height: 18px; border-radius: 5px; background: var(--btn); overflow: hidden; border: 1px solid transparent; }
	.bar.warn { border-color: var(--warn); } .bar.alarm { border-color: var(--alarm); }
	.bar i { position: absolute; inset: 0 auto 0 0; background: var(--accent); }
	.bar i.ok { background: var(--ok); } .bar i.warn { background: var(--warn); } .bar i.alarm { background: var(--alarm); }
	.bar span { position: relative; padding-left: 6px; font-size: 12px; line-height: 1; font-weight: 600; text-shadow: 0 0 3px rgb(0 0 0 / 70%); color: #fff; }
	.spark { width: 100%; height: 40px; }
	.spark path { fill: none; stroke: var(--accent); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
	.spark.sun path { stroke: #ffc400; }
	.row .stat { margin-left: 8px; }
	.stat { min-height: 26px; min-width: 30px; padding: 2px 6px; margin-left: auto; }
	h3 { display: flex; align-items: center; }
	.lbl { width: 100%; }
	.tog { min-width: 84px; min-height: 40px; gap: 6px; }
	.tog.on { background: color-mix(in srgb, var(--ok) 18%, transparent); color: var(--ok); border-color: var(--ok); }
	.mini { align-self: flex-start; min-height: 30px; padding: 2px 10px; }
	.small { font-size: 12px; }
	.err { color: var(--alarm); }
	.warn { color: var(--warn); }
	@container screens (max-width: 520px) {
		.flow { grid-template-columns: repeat(2, 1fr); }
		.grid { grid-template-columns: 1fr; padding: 8px; }
	}
</style>
