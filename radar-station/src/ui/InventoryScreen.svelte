<script lang="ts">
	// Lagerhaltung: Vorräte/Ersatzteile mit Lagerort, Mindestbestand und Ablaufdatum; Einkaufsliste = alles unter Mindestbestand
	import { inv, CATS, loadInventory, saveItem, deleteItem, itemState, newItemId, SOON_DAYS, type Item, type Cat } from '../data/inventory.svelte';
	import { t } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';

	let { onclose }: { onclose: () => void } = $props();
	loadInventory();

	const CAT_LBL: Record<Cat, string> = { food: 'Food', drinks: 'Drinks', spares: 'Spare parts', medical: 'Medical', household: 'Household', other: 'Other' };
	let q = $state('');
	let view = $state<'all' | 'shop' | Cat>('all');
	let edit = $state<Item | null>(null);

	const list = $derived.by(() => {
		const s = q.trim().toLowerCase();
		return inv.items
			.filter((a) => (view === 'all' ? true : view === 'shop' ? itemState(a).low : a.cat === view))
			.filter((a) => !s || `${a.name} ${a.loc}`.toLowerCase().includes(s))
			.sort((a, b) => a.name.localeCompare(b.name));
	});
	const shopN = $derived(inv.items.filter((a) => itemState(a).low).length);
	const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

	const blank = (): Item => ({ id: newItemId(), name: '', cat: view !== 'all' && view !== 'shop' ? view : 'food', qty: 1, unit: '', loc: '', min: null, exp: null });
	function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!edit?.name.trim()) return;
		const n = (v: unknown) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Math.max(0, Number(v)));
		saveItem({ ...edit, name: edit.name.trim(), qty: n(edit.qty) ?? 0, min: n(edit.min), exp: edit.exp || null });
		edit = null;
	}
	function remove() {
		if (edit && confirm(t('Delete “{n}”?').replace('{n}', edit.name))) deleteItem(edit.id);
		edit = null;
	}
	const step = (a: Item, d: number) => saveItem({ ...a, qty: Math.max(0, Math.round((a.qty + d) * 1000) / 1000) });
</script>

<div class="sys">
	<header class="shead">
		<b><Icon name="box" size={18} /> {t('Inventory')}</b>
		<button class="close" onclick={onclose} aria-label={t('Close')} title={t('Close')}><Icon name="x" /></button>
	</header>

	<div class="bar">
		<input type="search" placeholder={t('Search name or location')} bind:value={q} aria-label={t('Search name or location')} />
		<button class="add" onclick={() => (edit = blank())}><Icon name="plus" size={16} /> {t('New item')}</button>
	</div>
	<div class="chips" role="group" aria-label={t('Category')}>
		<button aria-pressed={view === 'all'} onclick={() => (view = 'all')}>{t('All')}</button>
		<button aria-pressed={view === 'shop'} class:hot={shopN > 0} onclick={() => (view = 'shop')}>{t('Shopping list')} ({shopN})</button>
		{#each CATS as c}<button aria-pressed={view === c} onclick={() => (view = c)}>{t(CAT_LBL[c])}</button>{/each}
	</div>

	{#if edit}
		<form class="card form" onsubmit={submit}>
			<label class="w2"><span>{t('Name')}</span><input type="text" maxlength="80" bind:value={edit.name} required /></label>
			<label><span>{t('Category')}</span><select bind:value={edit.cat}>{#each CATS as c}<option value={c}>{t(CAT_LBL[c])}</option>{/each}</select></label>
			<label><span>{t('Location on board')}</span><input type="text" maxlength="60" bind:value={edit.loc} placeholder={t('e.g. bilge forward')} /></label>
			<label><span>{t('Quantity')}</span><input type="number" min="0" step="any" bind:value={edit.qty} /></label>
			<label><span>{t('Unit')}</span><input type="text" maxlength="12" bind:value={edit.unit} placeholder={t('pcs, kg, l')} /></label>
			<label><span>{t('Minimum stock')}</span><input type="number" min="0" step="any" bind:value={edit.min} placeholder="—" /></label>
			<label><span>{t('Best before')}</span><input type="date" bind:value={edit.exp} /></label>
			<div class="w2 btns">
				<button type="submit" class="ok"><Icon name="check" size={16} /> {t('Save')}</button>
				<button type="button" onclick={() => (edit = null)}>{t('Cancel')}</button>
				{#if inv.items.some((x) => x.id === edit?.id)}<button type="button" class="del" onclick={remove}><Icon name="trash" size={16} /> {t('Delete')}</button>{/if}
			</div>
		</form>
	{/if}

	<div class="list">
		{#if inv.err}<p class="err small">{t(inv.err)}</p>{/if}
		{#each list as a (a.id)}
			{@const st = itemState(a)}
			<div class="item" class:red={st.expired || st.out} class:yel={!st.expired && !st.out && st.flag}>
				<button class="name" onclick={() => (edit = { ...a })} title={t('Edit')}>
					<b>{a.name}</b>
					<span class="small muted">{t(CAT_LBL[a.cat])}{a.loc ? ` · ${a.loc}` : ''}</span>
					{#if st.flag}<span class="small tag">
						{[st.expired && t('expired'), st.expSoon && t('expires within {n} days').replace('{n}', String(SOON_DAYS)), st.low && (view === 'shop' ? `${t('buy')} ${fmt(a.min! - a.qty)} ${a.unit}` : t('below minimum stock'))].filter(Boolean).join(' · ')}
					</span>{/if}
				</button>
				{#if a.exp}<span class="small muted num">{a.exp}</span>{/if}
				<button class="pm" onclick={() => step(a, -1)} disabled={a.qty <= 0} aria-label="{t('Use one')}: {a.name}"><Icon name="minus" size={16} /></button>
				<span class="qty num">{fmt(a.qty)} <span class="small muted">{a.unit}</span></span>
				<button class="pm" onclick={() => step(a, 1)} aria-label="{t('Add one')}: {a.name}"><Icon name="plus" size={16} /></button>
			</div>
		{:else}<p class="muted">{inv.loaded ? (inv.items.length ? t('Nothing found.') : t('No items yet. Add the first one with “New item”.')) : '…'}</p>{/each}
	</div>
</div>

<style>
	.sys { position: absolute; inset: 0; z-index: 40; background: var(--panel); display: flex; flex-direction: column; }
	.shead { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid var(--line); }
	.shead b { display: flex; align-items: center; gap: 8px; font-size: 16px; }
	.bar { display: flex; gap: 8px; padding: 10px 12px 0; }
	.bar input { flex: 1; min-width: 0; min-height: 40px; }
	.add { gap: 6px; white-space: nowrap; }
	.chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--line); }
	.chips button { min-height: 32px; padding: 2px 10px; font-size: 13px; }
	.chips button[aria-pressed='true'] { border-color: var(--accent); color: var(--accent); }
	.chips .hot { color: var(--warn); }
	.card { border: 1px solid var(--line); border-radius: 10px; background: var(--panel-2); padding: 10px 12px; margin: 10px 12px 0; }
	.form { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 8px 12px; }
	.form label { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--muted, #8aa); }
	.form input, .form select { min-height: 38px; font-size: 14px; }
	.w2 { grid-column: 1 / -1; }
	.btns { display: flex; gap: 8px; flex-wrap: wrap; }
	.btns button { gap: 6px; min-height: 40px; }
	.ok { color: var(--ok); border-color: var(--ok); }
	.del { margin-left: auto; color: var(--alarm); }
	.list { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; }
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
	.err { color: var(--alarm); }
	@container screens (max-width: 520px) {
		.item { flex-wrap: wrap; }
		.name { flex-basis: 100%; }
		.item > .num.small { margin-right: auto; }
	}
</style>
