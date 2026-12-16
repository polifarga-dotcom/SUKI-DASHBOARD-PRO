<script lang="ts">
	// Lagerhaltung: Artikel mit Volltextsuche (Live-Treffer) und Filtern; Räume/Behälter, Kategorien, Einheiten in InventoryManage
	import { inv, loadInventory, saveEntry, deleteEntry, itemState, search, placeOf, placeText, catText, newId, SOON_DAYS, type Item, type Filter } from '../data/inventory.svelte';
	import { untrack } from 'svelte';
	import { t } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';
	import InventoryManage from './InventoryManage.svelte';

	/** at: Raum/Behälter aus einem NFC-Tag (#inv=<id>) */
	let { onclose, at = null }: { onclose: () => void; at?: string | null } = $props();
	loadInventory();

	const TABS = [['items', 'list', 'Items'], ['places', 'folder', 'Rooms and boxes'], ['cats', 'layers', 'Categories'], ['units', 'ruler', 'Units']] as const;
	let tab = $state<(typeof TABS)[number][0]>('items');
	let f = $state<Filter>({ q: '', room: '', box: '', cat: '', status: '' });
	let edit = $state<Item | null>(null);

	/** Filter auf einen Raum oder Behälter setzen (NFC-Tag, „n Artikel“ in der Raumliste) */
	function show(id: string | null) {
		if (!id) return;
		const p = placeOf(inv, id);
		f = { q: '', cat: '', status: '', room: p.room?.id ?? '', box: p.box?.id ?? '' };
		tab = 'items';
		edit = null;
	}
	$effect(() => {
		const id = at; // erst nach dem Laden sind Räume/Behälter bekannt; spätere Änderungen am Inventar setzen den Filter nicht zurück
		if (inv.loaded) untrack(() => show(id));
	});

	const list = $derived(search(inv, f));
	const boxes = $derived(inv.boxes.filter((b) => !f.room || b.room === f.room));
	const shopN = $derived(inv.items.filter((a) => itemState(a).low).length);
	const filtered = $derived(!!(f.q || f.room || f.box || f.cat || f.status));
	const unitName = (id: string | null) => inv.units.find((u) => u.id === id)?.name ?? '';
	const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

	const blank = (): Item => ({ id: newId(), name: '', cat: f.cat || null, unit: inv.units[0]?.id ?? null, at: f.box || f.room || null, qty: 1, min: null, exp: null, note: '' });
	function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!edit?.name.trim()) return;
		const n = (v: unknown) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Math.max(0, Number(v)));
		saveEntry('items', { ...edit, name: edit.name.trim(), qty: n(edit.qty) ?? 0, min: n(edit.min), exp: edit.exp || null });
		edit = null;
	}
	function remove() {
		if (edit && confirm(t('Delete “{n}”?').replace('{n}', edit.name))) deleteEntry('items', edit.id);
		edit = null;
	}
	const step = (a: Item, d: number) => saveEntry('items', { ...a, qty: Math.max(0, Math.round((a.qty + d) * 1000) / 1000) });
</script>

{#snippet catOptions()}
	{#each inv.cats.filter((c) => !c.parent) as c}
		<option value={c.id}>{c.name}</option>
		{#each inv.cats.filter((s) => s.parent === c.id) as s}<option value={s.id}>&nbsp;&nbsp;{c.name} › {s.name}</option>{/each}
	{/each}
{/snippet}
{#snippet placeOptions()}
	{#each inv.rooms as r}
		<option value={r.id}>{r.name}</option>
		{#each inv.boxes.filter((b) => b.room === r.id) as b}<option value={b.id}>&nbsp;&nbsp;{r.name} › {b.name}</option>{/each}
	{/each}
{/snippet}

<div class="sys">
	<header class="shead">
		<b><Icon name="box" size={18} /> {t('Inventory')}</b>
		<button class="close" onclick={onclose} aria-label={t('Close')} title={t('Close')}><Icon name="x" /></button>
	</header>
	<nav class="tabs">
		{#each TABS as [k, ic, l]}<button aria-pressed={tab === k} onclick={() => (tab = k)}><Icon name={ic} size={16} /> {t(l)}</button>{/each}
	</nav>

	<div class="body">
		{#if inv.err}<p class="err small">{t(inv.err)}</p>{/if}
		{#if tab !== 'items'}
			<InventoryManage {tab} onshow={show} />
		{:else}
			<div class="bar">
				<input type="search" placeholder={t('Search everything: name, note, category, room, box')} bind:value={f.q} aria-label={t('Search')} />
				<button class="add" onclick={() => (edit = blank())}><Icon name="plus" size={16} /> {t('New item')}</button>
			</div>
			<div class="filters">
				<select bind:value={f.room} onchange={() => (f.box = '')} aria-label={t('Room')}><option value="">{t('All rooms')}</option>{#each inv.rooms as r}<option value={r.id}>{r.name}</option>{/each}</select>
				<select bind:value={f.box} aria-label={t('Box, cabinet or shelf')}><option value="">{t('All boxes')}</option>{#each boxes as b}<option value={b.id}>{placeText(inv, b.id)}</option>{/each}</select>
				<select bind:value={f.cat} aria-label={t('Category')}><option value="">{t('All categories')}</option>{@render catOptions()}</select>
				<select bind:value={f.status} aria-label={t('Status')}>
					<option value="">{t('Any status')}</option>
					<option value="shop">{t('Shopping list')} ({shopN})</option>
					<option value="exp">{t('Expired or expiring')}</option>
				</select>
				{#if filtered}<button class="mini" onclick={() => (f = { q: '', room: '', box: '', cat: '', status: '' })}><Icon name="x" size={14} /> {t('Reset')}</button>{/if}
			</div>
			{#if f.box || f.room}<div class="place"><Icon name={f.box ? 'box' : 'folder'} size={16} /> {placeText(inv, f.box || f.room)}</div>{/if}

			{#if edit}
				<form class="card form" onsubmit={submit}>
					<label class="w2"><span>{t('Name')}</span><input type="text" maxlength="80" bind:value={edit.name} required /></label>
					<label><span>{t('Category')}</span><select bind:value={edit.cat}><option value={null}>—</option>{@render catOptions()}</select></label>
					<label><span>{t('Storage place')}</span><select bind:value={edit.at}><option value={null}>—</option>{@render placeOptions()}</select></label>
					<label><span>{t('Quantity')}</span><input type="number" min="0" step="any" bind:value={edit.qty} /></label>
					<label><span>{t('Unit')}</span><select bind:value={edit.unit}><option value={null}>—</option>{#each inv.units as u}<option value={u.id}>{u.name}</option>{/each}</select></label>
					<label><span>{t('Minimum stock')}</span><input type="number" min="0" step="any" bind:value={edit.min} placeholder="—" /></label>
					<label><span>{t('Best before')}</span><input type="date" bind:value={edit.exp} /></label>
					<label class="w2"><span>{t('Note')}</span><input type="text" maxlength="200" bind:value={edit.note} /></label>
					<div class="w2 btns">
						<button type="submit" class="ok"><Icon name="check" size={16} /> {t('Save')}</button>
						<button type="button" onclick={() => (edit = null)}>{t('Cancel')}</button>
						{#if inv.items.some((x) => x.id === edit?.id)}<button type="button" class="del" onclick={remove}><Icon name="trash" size={16} /> {t('Delete')}</button>{/if}
					</div>
				</form>
			{/if}

			<p class="small muted" aria-live="polite">{t('{n} items').replace('{n}', String(list.length))}</p>
			{#each list as a (a.id)}
				{@const st = itemState(a)}
				<div class="item" class:red={st.expired || st.out} class:yel={!st.expired && !st.out && st.flag}>
					<button class="name" onclick={() => (edit = { ...a })} title={t('Edit or move')}>
						<b>{a.name}</b>
						<span class="small muted">{[catText(inv, a.cat), placeText(inv, a.at), a.note].filter(Boolean).join(' · ')}</span>
						{#if st.flag}<span class="small tag">
							{[st.expired && t('expired'), st.expSoon && t('expires within {n} days').replace('{n}', String(SOON_DAYS)), st.low && `${t('buy')} ${fmt(a.min! - a.qty)} ${unitName(a.unit)}`].filter(Boolean).join(' · ')}
						</span>{/if}
					</button>
					{#if a.exp}<span class="small muted num">{a.exp}</span>{/if}
					<button class="pm" onclick={() => step(a, -1)} disabled={a.qty <= 0} aria-label="{t('Use one')}: {a.name}"><Icon name="minus" size={16} /></button>
					<span class="qty num">{fmt(a.qty)} <span class="small muted">{unitName(a.unit)}</span></span>
					<button class="pm" onclick={() => step(a, 1)} aria-label="{t('Add one')}: {a.name}"><Icon name="plus" size={16} /></button>
				</div>
			{:else}<p class="muted">{inv.loaded ? (inv.items.length ? t('Nothing found.') : t('No items yet. Add the first one with “New item”.')) : '…'}</p>{/each}
		{/if}
	</div>
</div>

<style>
	.sys { position: absolute; inset: 0; z-index: 40; background: var(--panel); display: flex; flex-direction: column; }
	.shead { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid var(--line); }
	.shead b { display: flex; align-items: center; gap: 8px; font-size: 16px; }
	.tabs { display: flex; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--line); overflow-x: auto; }
	.tabs button { gap: 6px; min-height: 36px; padding: 2px 10px; white-space: nowrap; }
	.tabs button[aria-pressed='true'] { border-color: var(--accent); color: var(--accent); }
	.body { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
	.bar { display: flex; gap: 8px; }
	.bar input { flex: 1; min-width: 0; min-height: 40px; }
	.add { gap: 6px; white-space: nowrap; }
	.filters { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
	.filters select { min-height: 36px; min-width: 0; }
	.mini { min-height: 36px; padding: 2px 10px; gap: 4px; }
	.place { display: flex; align-items: center; gap: 6px; font-weight: 600; color: var(--accent); }
	.card { border: 1px solid var(--line); border-radius: 10px; background: var(--panel-2); padding: 10px 12px; }
	.form { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 8px 12px; }
	.form label { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--muted, #8aa); }
	.form input, .form select { min-height: 38px; font-size: 14px; }
	.w2 { grid-column: 1 / -1; }
	.btns { display: flex; gap: 8px; flex-wrap: wrap; }
	.btns button { gap: 6px; min-height: 40px; }
	.ok { color: var(--ok); border-color: var(--ok); }
	.del { margin-left: auto; color: var(--alarm); }
	.item { display: flex; align-items: center; gap: 8px; border: 1px solid var(--line); border-left-width: 4px; border-radius: 8px; padding: 4px 8px; background: var(--panel-2); }
	.item.red { border-left-color: var(--alarm); }
	.item.yel { border-left-color: var(--warn); }
	.name { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; background: none; border: 0; padding: 4px 0; text-align: left; min-height: 44px; justify-content: center; }
	.name b { font-size: 15px; overflow-wrap: anywhere; }
	.red .tag { color: var(--alarm); }
	.yel .tag { color: var(--warn); }
	.pm { min-width: 44px; min-height: 44px; padding: 0; }
	.qty { min-width: 64px; text-align: center; font-size: 16px; font-weight: 600; }
	.small { font-size: 12px; }
	.err { color: var(--alarm); margin: 0; }
	@container screens (max-width: 520px) {
		.item { flex-wrap: wrap; }
		.name { flex-basis: 100%; }
		.item > .num.small { margin-right: auto; }
	}
</style>
