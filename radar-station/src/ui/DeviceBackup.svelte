<script lang="ts">
	// Sicherung der Geräte-Einstellungen (Anzeige, Alarme, Karten-Ebenen) auf dem Pi – für Tablet-Tausch oder gelöschten Browser-Speicher.
	import { onMount } from 'svelte';
	import { settings } from '../lib/settings.svelte';
	import { chartCfg } from '../chart/layers.svelte';
	import { t } from '../lib/i18n.svelte';

	const API = '/tiles/api/devbackup';
	const NAME = /^[\w .-]{1,40}$/;
	let name = $state(read('suki.devName') ?? '');
	let list = $state<{ name: string; at: number }[]>([]);
	let pick = $state('');
	let msg = $state('');
	const when = (at: number) => new Date(at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });

	function read(k: string) {
		try {
			return localStorage.getItem(k);
		} catch {
			return null;
		}
	}
	async function refresh() {
		const r = await fetch(API, { cache: 'no-store' }).catch(() => null);
		if (r?.ok) list = await r.json();
		if (!pick && list.length) pick = list.find((b) => b.name === name)?.name ?? list[0].name;
	}
	async function save() {
		const n = name.trim();
		if (!NAME.test(n)) return (msg = t('Name: letters, digits, space, dot, dash (max. 40)'));
		try {
			localStorage.setItem('suki.devName', n);
		} catch {
			/* privater Modus */
		}
		const r = await fetch(`${API}/${encodeURIComponent(n)}`, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ settings: JSON.stringify(settings), chart: JSON.stringify(chartCfg) })
		}).catch(() => null);
		msg = r?.ok ? t('Saved on the Pi as “{n}”.', { n }) : t('Saving failed');
		pick = n;
		refresh();
	}
	async function restore() {
		if (!pick || !confirm(t('Replace the settings of this device with the backup “{n}”? The app reloads.', { n: pick }))) return;
		const r = await fetch(`${API}/${encodeURIComponent(pick)}`, { cache: 'no-store' }).catch(() => null);
		if (!r?.ok) return (msg = t('Loading failed'));
		const b = await r.json();
		try {
			localStorage.setItem('suki-radar-settings-v1', b.settings);
			if (b.chart) localStorage.setItem('suki-radar-chart-v1', b.chart);
			localStorage.setItem('suki.devName', pick);
		} catch {
			return (msg = t('Loading failed'));
		}
		location.reload();
	}
	async function remove() {
		if (!pick || !confirm(t('Remove {n}?', { n: pick }))) return;
		await fetch(`${API}/${encodeURIComponent(pick)}`, { method: 'DELETE' }).catch(() => null);
		pick = '';
		refresh();
	}
	onMount(refresh);
</script>

<section>
	<b>{t('Device backup')}</b>
	<div class="muted small">{t('Display, alarm and chart layer settings are stored per device in the browser. Save them on the Pi to move to another tablet or after clearing the browser.')}</div>
	<div class="row">
		<input type="text" bind:value={name} placeholder={t('Device name, e.g. iPad helm')} maxlength="40" aria-label={t('Device name')} />
		<button onclick={save} disabled={!name.trim()}>{t('Save on Pi')}</button>
	</div>
	{#if list.length}
		<div class="row">
			<select bind:value={pick} aria-label={t('Backup')}>
				{#each list as b (b.name)}<option value={b.name}>{b.name} · {when(b.at)}</option>{/each}
			</select>
			<button onclick={restore} disabled={!pick}>{t('Restore')}</button>
			<button onclick={remove} disabled={!pick} aria-label={t('Remove')}>{t('Remove')}</button>
		</div>
	{/if}
	{#if msg}<div class="small">{msg}</div>{/if}
</section>

<style>
	.row { display: flex; gap: 6px; align-items: center; }
	.row input, .row select { flex: 1; min-width: 0; }
	input { font: inherit; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 5px 8px; min-height: 34px; }
	.small { font-size: 12px; }
</style>
