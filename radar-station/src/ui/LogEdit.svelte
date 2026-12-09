<script lang="ts">
	// Eintrag oder Fahrt bearbeiten/löschen (wie in der Pro-App). Der Pi speichert sofort und gleicht mit Supabase ab;
	// bei gleichzeitiger Änderung in beiden Apps gewinnt die neuere.
	import { t } from '../lib/i18n.svelte';
	import type { Entry, Trip } from '../lib/logrow';
	import Icon from './Icon.svelte';

	let { entry, trip, onclose, onsaved }: { entry?: Entry; trip?: Trip; onclose: () => void; onsaved: () => void } = $props();
	const API = '/tiles/api/log';
	const SEA = ['Calm (glassy)', 'Calm (rippled)', 'Smooth (wavelets)', 'Slight', 'Moderate', 'Rough', 'Very rough', 'High', 'Very high', 'Phenomenal'];
	// Formularwerte einmalig aus dem Eintrag bzw. der Fahrt übernehmen
	const init = (): Record<string, string | number> =>
		entry
			? { notes: entry.txt ?? '', sails: entry.sails ?? '', author: entry.by ?? '', sea_state: entry.sea ?? '', wind_speed_kn: entry.tws ?? '', wind_dir_deg: entry.twd ?? '', baro_hpa: entry.baro ?? '', wave_height_m: entry.wave ?? '' }
			: { name: trip?.name ?? '', from_port: trip?.from_port ?? '', to_port: trip?.to_port ?? '', skipper: trip?.skipper ?? '', crew: trip?.crew ?? '', notes: trip?.notes ?? '' };
	let f = $state<Record<string, string | number>>(init());
	let err = $state('');
	let busy = $state(false);
	const url = () => (entry ? `${API}/entry/${entry.id}` : `${API}/trips/${trip!.id}`);

	async function save() {
		busy = true;
		const r = await fetch(url(), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) }).catch(() => null);
		busy = false;
		if (!r?.ok) return (err = r?.status === 400 ? t('Check the values.') : t('Logbook not reachable on the Pi.'));
		onsaved();
		onclose();
	}
	async function remove() {
		if (!confirm(entry ? t('Delete this entry?') : t('Delete this trip with all its entries? This also deletes it in the Pro app.'))) return;
		const r = await fetch(url(), { method: 'DELETE' }).catch(() => null);
		if (!r?.ok) return (err = t('Logbook not reachable on the Pi.'));
		onsaved();
		onclose();
	}
</script>

<div class="back" role="presentation" onclick={onclose}>
	<div class="dlg" role="dialog" tabindex="-1" aria-modal="true" aria-label={entry ? t('Edit entry') : t('Edit trip')} onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.key === 'Escape' && onclose()}>
	<form onsubmit={(e) => (e.preventDefault(), save())}>
		<b>{entry ? t('Edit entry') : t('Edit trip')}</b>
		{#if entry}
			<label>{t('Entry')}<textarea bind:value={f.notes} rows="3" maxlength="2000"></textarea></label>
			<label>{t('Sails set')}<input bind:value={f.sails} placeholder={t('e.g. Full main + genoa')} /></label>
			<div class="two">
				<label>{t('Sea state')}
					<select bind:value={f.sea_state}>
						<option value="">—</option>
						{#each SEA as s, i (i)}<option value={i}>{i} · {t(s)}</option>{/each}
					</select>
				</label>
				<label>{t('Wave height')} m<input type="number" step="0.1" min="0" max="30" bind:value={f.wave_height_m} /></label>
				<label>TWS kn<input type="number" step="0.1" min="0" max="150" bind:value={f.wind_speed_kn} /></label>
				<label>TWD °<input type="number" step="1" min="0" max="360" bind:value={f.wind_dir_deg} /></label>
				<label>hPa<input type="number" step="0.1" min="850" max="1100" bind:value={f.baro_hpa} /></label>
				<label>{t('By')}<input bind:value={f.author} maxlength="80" /></label>
			</div>
		{:else}
			<label>{t('Trip name')}<input bind:value={f.name} /></label>
			<div class="two">
				<label>{t('From port')}<input bind:value={f.from_port} /></label>
				<label>{t('To port')}<input bind:value={f.to_port} /></label>
				<label>{t('Skipper')}<input bind:value={f.skipper} /></label>
				<label>{t('Crew')}<input bind:value={f.crew} placeholder={t('Names, comma separated')} /></label>
			</div>
			<label>{t('Notes')}<textarea bind:value={f.notes} rows="3" maxlength="4000"></textarea></label>
		{/if}
		{#if err}<div class="warn">{err}</div>{/if}
		<div class="act">
			<button type="button" class="del" onclick={remove}><Icon name="trash" size={14} /> {t('Delete')}</button>
			<span></span>
			<button type="button" onclick={onclose}>{t('Cancel')}</button>
			<button type="submit" disabled={busy}><Icon name="save" size={14} /> {t('Save')}</button>
		</div>
	</form>
	</div>
</div>

<style>
	.back { position: fixed; inset: 0; z-index: 70; background: rgba(0, 0, 0, 0.5); display: flex; align-items: center; justify-content: center; padding: 12px; }
	.dlg form { display: flex; flex-direction: column; gap: 8px; }
	.dlg { background: var(--panel); color: var(--text); border: 1px solid var(--line); border-radius: 10px; padding: 14px; width: min(520px, 100%); max-height: 90vh; overflow: auto; display: flex; flex-direction: column; gap: 8px; }
	label { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--muted); }
	input, textarea, select { font: inherit; font-size: 14px; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 5px 8px; min-height: 34px; }
	.two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
	.act { display: flex; gap: 6px; align-items: center; }
	.act span { flex: 1; }
	.act button { display: inline-flex; gap: 4px; align-items: center; }
	.del { color: var(--alarm, var(--warn)); }
	.warn { color: var(--warn); font-size: 12px; }
</style>
