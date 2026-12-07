<script lang="ts">
	// Offizielle Seewetter-Warnungen (WMO/GMDSS) der METAREA am Schiffsort; Gebiete in Bootsnähe zuerst
	import { seawarn } from '../data/seawarn.svelte';
	import { settings } from '../lib/settings.svelte';
	import { fmtDist, NM } from '../lib/geo';
	import { t, isDe } from '../lib/i18n.svelte';

	const areas = $derived(
		(seawarn.d?.parts ?? [])
			.flatMap((p) => p.areas)
			.sort((a, b) => (a.near === b.near ? (a.nm ?? 1e9) - (b.nm ?? 1e9) : a.near ? -1 : 1))
	);
	// Warnteile ohne erkannte Gebiete (z. B. NOAA mit Koordinaten) als Text zeigen
	const raw = $derived((seawarn.d?.parts ?? []).filter((p) => !p.areas.length));
	let open = $state(false);
	const when = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString(isDe() ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : '—');
</script>

<section class="sw">
	<div class="hd">
		<b>{t('Sea warnings')}</b>
		<span class="muted small">{seawarn.d?.metarea ? `METAREA ${seawarn.d.metarea} · ${t('checked {t}', { t: when(seawarn.d.at) })}` : ''}</span>
	</div>
	{#if seawarn.err && !seawarn.d}
		<div class="muted small">{t('Not available: {e}', { e: seawarn.err })}</div>
	{:else if seawarn.d && !seawarn.d.metarea}
		<div class="muted small">{t('No warning area known for this position.')}</div>
	{:else if seawarn.d && !areas.length && !raw.length}
		<div class="ok small">{t('No gale warning in force.')}</div>
	{:else if seawarn.d}
		{#each areas.filter((a) => a.near || open) as a}
			<div class="row" class:near={a.near} class:alarm={a.near && a.bft >= settings.seaAlarmBft}>
				<span><b>{a.area}</b> <span class="muted">{a.nm ? fmtDist(a.nm * NM) : a.nm === 0 ? t('here') : ''}</span></span>
				<span class="num">Bft {a.bft}</span>
				<div class="txt small">{a.text}</div>
			</div>
		{/each}
		{#if open}
			{#each raw as p}<pre class="small">{p.text}</pre>{/each}
		{/if}
		{#if !areas.some((a) => a.near)}<div class="ok small">{t('No warning for sea areas near you.')}</div>{/if}
		{#if areas.some((a) => !a.near) || raw.length}
			<button class="mini" onclick={() => (open = !open)}>{open ? t('Only nearby') : t('All warnings ({n})', { n: areas.filter((a) => !a.near).length + raw.length })}</button>
		{/if}
	{/if}
	<div class="muted small">{t('Source: WMO/GMDSS high-seas bulletins (wwmiws.wmo.int). Areas located roughly – the official bulletin is binding.')}</div>
</section>

<style>
	.sw { display: flex; flex-direction: column; gap: 6px; margin: 8px 10px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; }
	.hd { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
	.row { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; padding: 4px 0; border-top: 1px solid var(--line); }
	.row.near { color: var(--warn); }
	.row.alarm { color: var(--alarm); }
	.txt { grid-column: 1 / -1; color: var(--muted); }
	.ok { color: var(--ok, var(--muted)); }
	pre { white-space: pre-wrap; margin: 0; }
	.mini { align-self: flex-start; min-height: 28px; padding: 2px 10px; font-size: 12px; }
</style>
