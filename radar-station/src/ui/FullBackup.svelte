<script lang="ts">
	// Komplett-Sicherung aller Bord-Daten (Pi) als Datei, zum Ablegen in einem Cloud-Speicher; Wiederherstellung aus so einer Datei.
	import { t } from '../lib/i18n.svelte';

	const API = '/tiles/api/backup';
	let busy = $state(false);
	let msg = $state('');
	let file: HTMLInputElement;

	/** Browser-Einstellungen dieses Geräts (alle suki-Schlüssel) kommen mit */
	function client() {
		const o: Record<string, string> = {};
		try {
			for (let i = 0; i < localStorage.length; i++) {
				const k = localStorage.key(i)!;
				if (k.startsWith('suki')) o[k] = localStorage.getItem(k)!;
			}
		} catch {
			/* privater Modus */
		}
		return o;
	}

	async function create() {
		busy = true;
		msg = t('Creating backup…');
		const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client: client() }) }).catch(() => null);
		busy = false;
		if (!r?.ok) return (msg = t('Backup failed'));
		const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? 'suki-backup.json.gz';
		const url = URL.createObjectURL(await r.blob());
		const a = Object.assign(document.createElement('a'), { href: url, download: name });
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 10000);
		const skipped = r.headers.get('X-Backup-Skipped');
		msg = t('Backup created: {n} files.', { n: r.headers.get('X-Backup-Files') ?? '?' }) + (skipped ? ' ' + t('Too large, not included: {f}', { f: skipped }) : '');
	}

	async function restore() {
		const f = file.files?.[0];
		file.value = '';
		if (!f || !confirm(t('Restore all data from “{n}”? Current data on the Pi is replaced (a safety copy stays on the Pi). The services restart briefly.', { n: f.name }))) return;
		busy = true;
		msg = t('Restoring…');
		const r = await fetch(`${API}/restore`, { method: 'POST', headers: { 'Content-Type': 'application/gzip' }, body: f }).catch(() => null);
		const j = r ? await r.json().catch(() => null) : null;
		if (!r?.ok || !j?.ok) {
			busy = false;
			return (msg = r?.status === 400 ? t('This is not a SUKI backup file.') : t('Restore failed'));
		}
		try {
			for (const [k, v] of Object.entries(j.client ?? {})) if (k.startsWith('suki') && typeof v === 'string') localStorage.setItem(k, v);
		} catch {
			/* privater Modus */
		}
		msg = t('{n} files restored. The app reloads…', { n: j.files });
		setTimeout(() => location.reload(), 8000); // chart-proxy startet neu und übernimmt die Dateien
	}
</script>

<section>
	<b>{t('Full backup')}</b>
	<div class="muted small">{t('All data of the app on the Pi (usage statistics, logbook, track, routes, anchorages, watch plan, inventory, alarms, device settings, Mini-Dash settings) plus the settings of this device in one file. Store it in a cloud storage. Not included: charts and other downloads, API keys and passwords.')}</div>
	<div class="row">
		<button onclick={create} disabled={busy}>{t('Create backup')}</button>
		<button onclick={() => file.click()} disabled={busy}>{t('Restore from file…')}</button>
		<input bind:this={file} type="file" accept=".gz,application/gzip" onchange={restore} hidden />
	</div>
	{#if msg}<div class="small">{msg}</div>{/if}
</section>

<style>
	.row { display: flex; gap: 6px; flex-wrap: wrap; }
	.small { font-size: 12px; }
</style>
