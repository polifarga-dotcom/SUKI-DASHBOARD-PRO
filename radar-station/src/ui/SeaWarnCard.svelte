<script lang="ts">
	// Offizielle Seewetter-Warnungen (WMO/GMDSS) der METAREA am Schiffsort; Gebiete in Bootsnähe zuerst
	import { seawarn } from '../data/seawarn.svelte';
	import { settings } from '../lib/settings.svelte';
	import { fmtDist, NM } from '../lib/geo';
	import { t, isDe } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';

	const areas = $derived(
		(seawarn.d?.parts ?? [])
			.flatMap((p) => p.areas)
			.sort((a, b) => (a.near === b.near ? (a.nm ?? 1e9) - (b.nm ?? 1e9) : a.near ? -1 : 1))
	);
	// Warnteile ohne erkannte Gebiete (z. B. NOAA mit Koordinaten) als Text zeigen
	const raw = $derived((seawarn.d?.parts ?? []).filter((p) => !p.areas.length));
	let open = $state(false);
	const near = $derived(areas.filter((a) => a.near));
	const maxBft = $derived(Math.max(0, ...near.map((a) => a.bft)));
	const when = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString(isDe() ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : '—');
</script>

<!-- Box wie Mond: Kopf mit nahen Warnungen und Pfeil, Details zum Ausklappen (Zustand je Gerät) -->
<details class="card" open={!settings.cardClosed.includes('seawarn')} ontoggle={(e) => (settings.cardClosed = e.currentTarget.open ? settings.cardClosed.filter((x) => x !== 'seawarn') : [...new Set([...settings.cardClosed, 'seawarn'])])}>
	<summary class="ph">
		<b>{t('Sea warnings')}</b>
		{#if near.length}<span class="num small" class:warnc={maxBft < settings.seaAlarmBft} class:alarmc={maxBft >= settings.seaAlarmBft}>{t('{n} nearby', { n: near.length })} · Bft {maxBft}</span>{:else if seawarn.d?.metarea}<span class="okc ok" title={t('No warning nearby')} aria-label={t('No warning nearby')}><Icon name="check" size={15} /></span>{:else if seawarn.err}<span class="muted small">{t('not available')}</span>{/if}
		{#if seawarn.d?.at}<span class="muted small num">{when(seawarn.d.at)}</span>{/if}
		<span class="chev"><Icon name="chevronRight" size={14} /></span>
	</summary>
	{#if seawarn.d?.metarea}<div class="muted small">METAREA {seawarn.d.metarea} · {t('checked {t}', { t: when(seawarn.d.at) })}</div>{/if}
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
</details>

<style>
	.card { margin: 0 10px 12px; padding: 8px 10px; background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; display: flex; flex-direction: column; gap: 6px; }
	.card:not([open]) { gap: 0; }
	.ph { display: flex; align-items: center; gap: 8px; cursor: pointer; list-style: none; min-height: 24px; }
	.ph::-webkit-details-marker { display: none; }
	.ph b { flex: 1; }
	.chev { display: grid; color: var(--muted); transition: transform 0.15s; }
	details[open] .chev { transform: rotate(90deg); }
	.small { font-size: 12px; }
	.warnc { color: var(--warn); }
	.okc { color: var(--ok, var(--muted)); }
	.ph b, .ph span { white-space: nowrap; }
	.ph b { flex: 1 0 auto; }
	.ph .small:not(.num) { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.ph .num, .ph .chev { flex: none; }
	.ph .ok { display: grid; flex: none; }
	.alarmc { color: var(--alarm); }
	.row { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; padding: 4px 0; border-top: 1px solid var(--line); }
	.row.near { color: var(--warn); }
	.row.alarm { color: var(--alarm); }
	.txt { grid-column: 1 / -1; color: var(--muted); }
	.ok { color: var(--ok, var(--muted)); }
	pre { white-space: pre-wrap; margin: 0; }
	.mini { align-self: flex-start; min-height: 28px; padding: 2px 10px; font-size: 12px; }
</style>
