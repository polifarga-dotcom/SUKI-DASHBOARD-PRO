<script lang="ts">
	// Passage ohne PredictWind: ETA je Wegpunkt aus Polare + geladener Windvorhersage, Abfahrt jetzt / heute / morgen / übermorgen
	import { onMount } from 'svelte';
	import type { Route } from '../chart/routes.svelte';
	import { simulate, type Passage } from '../lib/passage';
	import { boat } from '../data/boat.svelte';
	import { windAt, wx } from '../chart/weather.svelte';
	import { settings } from '../lib/settings.svelte';
	import { t, isDe } from '../lib/i18n.svelte';

	let { route }: { route: Route } = $props();
	const polar = $derived(boat.polar);
	let models = $state<string[]>([]);
	onMount(() => {
		// Windfelder sind nicht reaktiv (groß) → jede Minute neu rechnen, falls inzwischen eine Vorhersage geladen wurde
		const iv = setInterval(() => calc(), 60e3);
		return () => clearInterval(iv);
	});

	// Abfahrten: jetzt (nächste Viertelstunde) und die eingestellte Stunde heute/morgen/übermorgen (nur künftige)
	const departs = $derived.by(() => {
		const now = Date.now(), q = 15 * 60e3;
		const out = [{ key: 'now', label: t('Now'), t: Math.ceil(now / q) * q }];
		for (let d = 0; d < 3; d++) {
			const x = new Date();
			x.setDate(x.getDate() + d);
			x.setHours(settings.passageHour, 0, 0, 0);
			if (x.getTime() > now + 30 * 60e3) out.push({ key: 'd' + d, label: [t('Today'), t('Tomorrow'), t('Day after tomorrow')][d], t: x.getTime() });
		}
		return out;
	});
	let runs = $state<{ key: string; label: string; t: number; p: Passage }[]>([]);
	let sel = $state('now');
	function calc() {
		const used = new Set<string>();
		const w = (p: { lat: number; lon: number }, tt: number) => {
			const x = windAt(p, tt);
			if (x) used.add(x.model);
			return x;
		};
		runs = departs.map((d) => ({ ...d, p: simulate(route.pts, d.t, polar, w, settings.passageMotorKn) }));
		models = [...used].map((id) => wx.models.find((m) => m.id === id)?.name ?? id);
	}
	$effect(() => {
		polar;
		settings.passageMotorKn;
		settings.passageHour;
		route.pts;
		calc();
	});
	const fmt = (ms: number) => new Date(ms).toLocaleString(isDe() ? 'de-DE' : 'en-GB', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
	const dur = (ms: number) => {
		const m = Math.round(ms / 60e3);
		return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
	};
	const pct = (f: number) => `${Math.round(f * 100)} %`;
	const cur = $derived(runs.find((r) => r.key === sel) ?? runs[0]);
	const wpName = (i: number) => (route.pts[i].name && route.pts[i].name!.length <= 24 ? route.pts[i].name : `WP${String(i + 1).padStart(2, '0')}`);
</script>

<div class="pp small">
	<b>{t('Passage plan')}</b>
	<table class="num">
		<thead><tr><th>{t('Departure')}</th><th>{t('Arrival')}</th><th>{t('Duration')}</th><th>{t('Wind max')}</th><th>{t('Motor')}</th><th>{t('Upwind')}</th></tr></thead>
		<tbody>
			{#each runs as r (r.key)}
				<tr class:sel={r.key === (cur?.key ?? '')} onclick={() => (sel = r.key)}>
					<td>{r.label} {new Date(r.t).toLocaleTimeString(isDe() ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}</td>
					<td>{fmt(r.p.arr)}</td>
					<td>{dur(r.p.arr - r.t)}</td>
					<td class:warn={(r.p.maxTws ?? 0) >= 18} class:alarm={(r.p.maxTws ?? 0) >= 25}>{r.p.maxTws == null ? '—' : `${Math.round(r.p.maxTws)} kn`}</td>
					<td>{pct(r.p.motorFrac)}</td>
					<td>{pct(r.p.upFrac)}</td>
				</tr>
			{/each}
		</tbody>
	</table>
	{#if cur}
		<div class="wps">
			{#each cur.p.wps as w, i}
				<div><span class="muted">{wpName(i)}</span> <b>{fmt(w.eta)}</b>{#if w.tws != null} · {Math.round(w.tws)} kn{/if}{#if w.twa != null} · TWA {Math.round(w.twa)}°{/if}</div>
			{/each}
		</div>
		{#if cur.p.noWindFrac > 0.05}<div class="warn">{t('No wind forecast for {p} of the time – counted as motoring. Switch on a wind layer and show the route area on the chart to load the forecast.', { p: pct(cur.p.noWindFrac) })}</div>{/if}
	{/if}
	<div class="muted">
		{polar ? t('Speed from the polar (best VMG when tacking or gybing)') : t('No polar (Setup → Boat) – everything counted as motoring')} · {models.length ? t('wind: {m}', { m: models.join(', ') }) : t('no wind forecast loaded')} · {t('no current, no sea state')}
	</div>
	<div class="opts">
		<label class="ctl"><span>{t('Motoring below / speed')} <b class="num">{settings.passageMotorKn} kn</b></span><input type="range" min="3" max="9" step="0.5" bind:value={settings.passageMotorKn} /></label>
		<label class="ctl"><span>{t('Departure time for the planner')} <b class="num">{String(settings.passageHour).padStart(2, '0')}:00</b></span><input type="range" min="0" max="23" step="1" bind:value={settings.passageHour} /></label>
	</div>
</div>

<style>
	.pp { display: flex; flex-direction: column; gap: 6px; margin: 6px 0; padding: 6px 8px; border: 1px solid var(--line); border-radius: 8px; }
	table { border-collapse: collapse; width: 100%; font-size: 12px; }
	th { text-align: left; color: var(--muted); font-weight: 600; padding: 2px 4px; }
	td { padding: 3px 4px; border-top: 1px solid var(--line); white-space: nowrap; }
	tr { cursor: pointer; }
	tr.sel td { background: var(--btn-hi); }
	.warn { color: var(--warn); }
	.alarm { color: var(--alarm); font-weight: 700; }
	.wps { display: flex; flex-direction: column; gap: 2px; }
	.opts { display: flex; flex-direction: column; gap: 6px; }
	.ctl { display: flex; flex-direction: column; gap: 3px; }
	.pp :global(table) { display: block; overflow-x: auto; }
</style>
