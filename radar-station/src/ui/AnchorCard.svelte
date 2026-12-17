<script lang="ts">
	// Fernbedienung des bordweiten Ankeralarms wie die Anchor-Seite der Pro App (Abstand, Radius, Peilung, Set/Restore/Clear/Mute).
	// Alles geht über Node-RED → Supabase mfd-anchor, gilt also sofort auch für Pro App, B&G-App und Mini Dash.
	import { nr, anchorAction } from '../data/nodered.svelte';
	import { t } from '../lib/i18n.svelte';
	import { coastw } from '../data/coastwatch.svelte';

	const a = $derived(nr.anchor);
	// Arbeitskopie der Schieberegler; während Eingabe/Senden nicht vom Polling überschreiben
	let loc = $state({ chain: 0, rad: 50, brg: 0 });
	let manual = $state(false), editing = $state(false), busy = $state(''), msg = $state('');
	$effect(() => {
		if (!a || editing || busy) return;
		if (a.act) loc = { chain: a.chain, rad: a.rad ?? 50, brg: a.brg };
		else if (!manual && a.hdg != null) loc.brg = Math.round(a.hdg);
	});

	const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
	const card = (d: number) => CARD[Math.round((((d % 360) + 360) % 360) / 45) % 8];

	async function send(body: Parameters<typeof anchorAction>[0], ask = '') {
		if (ask && !confirm(ask)) return;
		busy = body.action;
		msg = '';
		const err = await anchorAction(body);
		busy = '';
		msg = err ? t('Failed: {e}', { e: err }) : '';
	}
	// Regler losgelassen: bei aktivem Anker sofort systemweit speichern (wie Pro App)
	function commit(k: 'chain' | 'rad' | 'brg') {
		editing = false;
		if (!a?.act) return;
		if (k === 'rad') send({ action: 'radius', radius_m: loc.rad });
		else send({ action: 'move', chain_length_m: loc.chain, bearing_deg: loc.brg });
	}
</script>

{#if a}
	<section class:alarm={a.alarming}>
		<div class="title">
			<b>{t('Anchor alarm')}</b>
			<b class="st" class:on={a.act} class:red={a.alarming}>{a.alarming ? t('ALARM') : a.act ? t('Active') : t('Off')}</b>
		</div>
		{#if (a.act && a.dist != null) || coastw.s?.shore != null}<div class="small num">
			{#if a.act && a.dist != null}{t('Distance {d} m · radius {r} m', { d: a.dist, r: a.rad ?? '—' })}{/if}
			{#if coastw.s?.shore != null}<span>{a.act && a.dist != null ? ' · ' : ''}{t('Shortest distance from shore {s} m', { s: coastw.s.shore })}</span>{/if}
		</div>{/if}

		<label class="ctl"><span>{t('Distance from anchor')} <b class="num">{loc.chain} m</b></span>
			<input type="range" min="0" max="120" step="1" value={loc.chain} disabled={a.alarming} oninput={(e) => { loc.chain = +e.currentTarget.value; editing = true; }} onchange={() => commit('chain')} /></label>
		<label class="ctl"><span>{t('Alarm radius')} <b class="num">{loc.rad} m</b></span>
			<input type="range" min="10" max="500" step="5" value={loc.rad} oninput={(e) => { loc.rad = +e.currentTarget.value; editing = true; }} onchange={() => commit('rad')} /></label>
		<label class="ctl"><span>{t('Bearing')} <b class="num">{loc.brg}° {card(loc.brg)}</b>
			{#if !a.act}{#if manual}<button class="mini" onclick={(e) => { e.preventDefault(); manual = false; }}>{t('Follow heading')}</button>{:else}<i class="muted small">{t('auto')}</i>{/if}{/if}</span>
			<input type="range" min="0" max="359" step="1" value={loc.brg} disabled={a.alarming} oninput={(e) => { loc.brg = +e.currentTarget.value; manual = true; editing = true; }} onchange={() => commit('brg')} /></label>

		<div class="btns">
			{#if !a.act}
				<button class="primary" title={t('Chain is already out: anchor position = boat + chain length in the set bearing')} disabled={!a.gps || !!busy} onclick={() => send({ action: 'set', radius_m: loc.rad, chain_length_m: loc.chain, bearing_deg: loc.brg }, t('Set anchor {c} m ahead at {b}°, radius {r} m?', { c: loc.chain, b: loc.brg, r: loc.rad }))}>{busy === 'set' ? '…' : t('Set from chain length')}</button>
				<button title={t('Anchor is dropping right now: anchor position = bow position, radius 6 × depth')} disabled={!a.gps || !!busy} onclick={() => send({ action: 'drop_now' }, t('Drop anchor now at the bow position (radius 6 × depth)?'))}>{busy === 'drop_now' ? '…' : t('Anchor down now')}</button>
				{#if a.prev}<button disabled={!!busy} onclick={() => send({ action: 'restore' }, t('Restore the last anchor alarm?'))}>{busy === 'restore' ? '…' : t('Restore')}</button>{/if}
				<!-- Cortex-Anker wie in der B&G-Anker-App: Schreibbefehl noch unbekannt (Mitschnitt an Bord offen) → sichtbar, aber gesperrt -->
				<div class="cxrow">
					<button class="cx" disabled title={t('Cortex: not connected yet')}>{t('Anchor down: SUKI + Cortex')}<small>{t('Cortex not connected yet')}</small></button>
					<button class="cx" disabled title={t('Cortex: not connected yet')}>{t('Anchor down: Cortex only')}<small>{t('Cortex not connected yet')}</small></button>
				</div>
			{:else}
				<button class="danger" disabled={!!busy} onclick={() => send({ action: 'up' }, t('Clear anchor? The anchor alarm stops on all devices.'))}>{busy === 'up' ? '…' : t('Clear anchor')}</button>
				{#if a.alarming}<button disabled={!!busy || a.muted} onclick={() => send({ action: 'mute' })}>{a.muted ? t('Telegram muted') : t('Mute Telegram')}</button>{/if}
			{/if}
		</div>
		{#if msg}<div class="small warnline">{msg}</div>{/if}
		<div class="small muted">{t('Same anchor alarm as the Pro app, B&G app and Mini Dash – changes apply everywhere at once.')}</div>
	</section>
{/if}

<style>
	section { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
	section.alarm { background: color-mix(in srgb, var(--alarm) 14%, transparent); }
	.title { display: flex; justify-content: space-between; align-items: center; }
	.st { color: var(--muted); }
	.st.on { color: var(--ok, #2ecc71); }
	.st.red { color: var(--alarm); }
	.btns { display: flex; gap: 6px; flex-wrap: wrap; }
	.btns button { flex: 1; min-width: 90px; }
	.cxrow { display: flex; gap: 6px; flex-basis: 100%; }
	.cx { flex: 1; min-width: 90px; display: flex; flex-direction: column; align-items: center; border-style: dashed; }
	.cx small { font-size: 10.5px; font-weight: 400; color: var(--muted); }
	.danger { border-color: var(--alarm); color: var(--alarm); }
	.mini { min-height: 24px; padding: 0 8px; font-size: 11px; margin-left: 6px; }
	.ctl { display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
	.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
	.warnline { color: var(--warn); font-weight: 700; }
	.small { font-size: 12px; }
	.muted { color: var(--muted); }
</style>
