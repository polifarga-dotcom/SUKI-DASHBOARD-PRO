<script lang="ts">
	// Lagerhaltung verwalten: Räume mit Behältern (Kiste/Schrank/Regal, NFC-Link), Kategorien mit Unterkategorien, Einheiten
	import { inv, saveEntry, deleteEntry, moveEntry, newId, nfcLink, type Kind, type Named } from '../data/inventory.svelte';
	import { t } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';

	let { tab, onshow }: { tab: 'places' | 'cats' | 'units'; onshow: (at: string) => void } = $props();
	let nfc = $state<string | null>(null);
	const count = (at: string) => inv.items.filter((a) => a.at === at || inv.boxes.find((b) => b.id === a.at)?.room === at).length;

	function rename(kind: Kind, e: Named, name: string) {
		if (name.trim()) saveEntry(kind, { ...e, name: name.trim() } as never);
	}
	function del(kind: Kind, e: Named) {
		if (confirm(t('Delete “{n}”?').replace('{n}', e.name))) deleteEntry(kind, e.id);
	}
	function add(ev: SubmitEvent, make: (name: string) => Record<string, unknown> & { name: string }, kind: Kind) {
		ev.preventDefault();
		const f = ev.currentTarget as HTMLFormElement;
		const name = (new FormData(f).get('n') as string).trim();
		if (!name) return;
		saveEntry(kind, { id: newId(), ...make(name) } as never);
		f.reset();
	}
</script>

{#snippet adder(kind: Kind, label: string, make: (name: string) => Record<string, unknown> & { name: string })}
	<form class="row add" onsubmit={(e) => add(e, make, kind)}>
		<input name="n" type="text" maxlength="80" placeholder={label} aria-label={label} />
		<button type="submit" aria-label={label}><Icon name="plus" size={16} /></button>
	</form>
{/snippet}
{#snippet nameRow(kind: Kind, e: Named, label: string)}
	<input type="text" maxlength="80" value={e.name} aria-label={label} onchange={(ev) => rename(kind, e, ev.currentTarget.value)} />
	<button class="icon del" onclick={() => del(kind, e)} aria-label="{t('Delete')}: {e.name}" title={t('Delete')}><Icon name="trash" size={16} /></button>
{/snippet}
{#snippet mover(kind: Kind, e: Named, first: boolean, last: boolean, same?: (x: Named) => boolean)}
	<button class="icon mv" disabled={first} onclick={() => moveEntry(kind, e.id, -1, same)} aria-label="{t('Move up')}: {e.name}" title={t('Move up')}><Icon name="up" size={16} /></button>
	<button class="icon mv" disabled={last} onclick={() => moveEntry(kind, e.id, 1, same)} aria-label="{t('Move down')}: {e.name}" title={t('Move down')}><Icon name="down" size={16} /></button>
{/snippet}
{#snippet nfcBtn(id: string, name: string)}
	<button class="icon" class:on={nfc === id} onclick={() => (nfc = nfc === id ? null : id)} aria-label="{t('NFC link')}: {name}" title={t('NFC link')}><Icon name="link" size={16} /></button>
{/snippet}
{#snippet nfcRow(id: string)}
	{#if nfc === id}
		<div class="nfc">
			<input type="text" readonly value={nfcLink(id)} onfocus={(e) => e.currentTarget.select()} aria-label={t('NFC link')} />
			<span class="small muted">{t('Write this link to an NFC tag as a URL record (e.g. with the app NFC Tools). Scanning the tag with the phone opens this list directly – phone in the boat Wi-Fi.')}</span>
		</div>
	{/if}
{/snippet}

<div class="mg">
	{#if tab === 'places'}
		{@render adder('rooms', t('New room, e.g. workshop'), (name) => ({ name }))}
		{#each inv.rooms as r, ri (r.id)}
			{@const rb = inv.boxes.filter((b) => b.room === r.id)}
			<section class="card">
				<div class="row head">
					<Icon name="folder" size={16} />
					{@render nameRow('rooms', r, t('Room'))}
					{@render mover('rooms', r, ri === 0, ri === inv.rooms.length - 1)}
					{@render nfcBtn(r.id, r.name)}
					<button class="mini" onclick={() => onshow(r.id)}>{count(r.id)} {t('items')}</button>
				</div>
				{@render nfcRow(r.id)}
				{#each rb as b, bi (b.id)}
					<div class="row sub">
						<Icon name="box" size={15} />
						{@render nameRow('boxes', b, t('Box, cabinet or shelf'))}
						{@render mover('boxes', b, bi === 0, bi === rb.length - 1, (x) => (x as typeof b).room === r.id)}
						<select value={b.room} aria-label="{t('Move to room')}: {b.name}" title={t('Move to room')} onchange={(e) => saveEntry('boxes', { ...b, room: e.currentTarget.value })}>
							{#each inv.rooms as o}<option value={o.id}>{o.name}</option>{/each}
						</select>
						{@render nfcBtn(b.id, b.name)}
						<button class="mini" onclick={() => onshow(b.id)}>{count(b.id)} {t('items')}</button>
					</div>
					{@render nfcRow(b.id)}
				{/each}
				<div class="sub">{@render adder('boxes', t('New box, cabinet or shelf'), (name) => ({ name, room: r.id }))}</div>
			</section>
		{:else}<p class="muted">{t('No rooms yet.')}</p>{/each}
	{:else if tab === 'cats'}
		{@render adder('cats', t('New category'), (name) => ({ name, parent: null }))}
		{#each inv.cats.filter((c) => !c.parent) as c (c.id)}
			<section class="card">
				<div class="row head">{@render nameRow('cats', c, t('Category'))}</div>
				{#each inv.cats.filter((s) => s.parent === c.id) as s (s.id)}
					<div class="row sub">{@render nameRow('cats', s, t('Subcategory'))}</div>
				{/each}
				<div class="sub">{@render adder('cats', t('New subcategory'), (name) => ({ name, parent: c.id }))}</div>
			</section>
		{/each}
	{:else}
		{@render adder('units', t('New unit, e.g. can'), (name) => ({ name }))}
		<section class="card">
			{#each inv.units as u (u.id)}<div class="row">{@render nameRow('units', u, t('Unit'))}</div>{/each}
		</section>
	{/if}
</div>

<style>
	.mg { display: flex; flex-direction: column; gap: 8px; }
	.card { border: 1px solid var(--line); border-radius: 10px; background: var(--panel-2); padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
	.row { display: flex; align-items: center; gap: 6px; }
	.row input[type='text'] { flex: 1; min-width: 0; min-height: 38px; }
	.head input { font-weight: 600; }
	.sub { padding-left: 18px; }
	select { min-height: 38px; max-width: 34%; }
	.icon { min-width: 40px; min-height: 40px; padding: 0; }
	.icon.on { color: var(--accent); border-color: var(--accent); }
	.del { color: var(--alarm); }
	.mv { min-width: 32px; }
	.mv:disabled { opacity: 0.3; }
	.mini { min-height: 38px; padding: 2px 8px; white-space: nowrap; font-size: 13px; }
	.add button { min-width: 44px; min-height: 38px; }
	.nfc { display: flex; flex-direction: column; gap: 4px; padding: 0 0 4px 18px; }
	.nfc input { min-height: 36px; font-family: monospace; font-size: 12px; }
	.small { font-size: 12px; }
</style>
