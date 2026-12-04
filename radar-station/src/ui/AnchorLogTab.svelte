<script lang="ts">
	import { countryOf } from '../lib/ais';
	import Flag from './Flag.svelte';
	// Routes → Ankerplätze: eigene Ankerplatz-Datenbank (my-anchorages.json) mit Besuchen und Booten vom Pi (anchorlog).
	import { anch, saveOwn, deleteOwn, BOTTOMS, type OwnAnch } from '../chart/anchorages.svelte';
	import { alog, loadAnchorLog, noteVisit, noteBoat, removeBoat, deleteVisit, setProfile, type Visit, type LogBoat } from '../chart/anchorlog.svelte';
	import { anchGpx, anchCsv, vcard, download } from '../chart/anchorExport';
	import { settings } from '../lib/settings.svelte';
	import { own } from '../data/signalk.svelte';
	import { boatName } from '../data/boat.svelte';
	import Stars from './Stars.svelte';
	import qrcode from 'qrcode-generator';
	import { fmtLat, fmtLon, dec } from '../lib/geo';
	import { t, tn, dateFmt, timeFmt } from '../lib/i18n.svelte';
	import Icon from './Icon.svelte';

	let view = $state<'places' | 'boats' | 'card'>('places');
	let favOnly = $state(false);
	let open = $state<string | null>(null);

	const visitsOf = (id: string) => alog.visits.filter((v) => v.anch === id).sort((a, b) => b.from - a.from);
	const last = (a: OwnAnch) => visitsOf(a.id)[0]?.from ?? a.t;
	const places = $derived([...anch.own].sort((a, b) => last(b) - last(a)));
	const hereNow = (id: string) => alog.visits.some((v) => v.anch === id && v.to == null);
	const nameOf = (id: string) => anch.own.find((a) => a.id === id)?.name || t('unknown anchorage');
	const dur = (v: { from: number; to: number | null }) => {
		const h = ((v.to ?? Date.now()) - v.from) / 3600e3;
		return h < 48 ? `${dec(h, 0)} h` : t('{n} days', { n: dec(h / 24, 1) });
	};
	const when = (v: { from: number; to: number | null }) => `${dateFmt(v.from)} ${timeFmt(v.from)} – ${v.to ? `${dateFmt(v.to) === dateFmt(v.from) ? '' : dateFmt(v.to) + ' '}${timeFmt(v.to)}` : t('now')}`;
	const boatLine = (b: LogBoat) => [countryOf(b.m, t), b.ty, b.len ? `${b.len} m` : '', b.cs, `MMSI ${b.m}`].filter((x) => x && x !== '—').join(' · ');

	// Bootsübersicht: alle Boote über alle Besuche, je MMSI mit Treffen
	const boats = $derived.by(() => {
		const m = new Map<string, { b: LogBoat; meets: { v: Visit; b: LogBoat }[] }>();
		for (const v of alog.visits) for (const b of v.boats) {
			const e = m.get(b.m) ?? { b, meets: [] };
			e.meets.push({ v, b });
			if (b.to > e.b.to) e.b = b;
			m.set(b.m, e);
		}
		return [...m.values()].sort((a, b) => Number(!!alog.profiles[b.b.m]?.fav) - Number(!!alog.profiles[a.b.m]?.fav) || b.meets.length - a.meets.length || b.b.to - a.b.to);
	});
	const boatsShown = $derived(favOnly ? boats.filter((e) => alog.profiles[e.b.m]?.fav) : boats);
	const ago = (t0: number) => Math.round((Date.now() - t0) / 86400e3);
	const stat = (e: { meets: { v: Visit }[] }) => {
		const places = new Set(e.meets.map((x) => x.v.anch)).size, lastT = Math.max(...e.meets.map((x) => x.v.from));
		return [tn(e.meets.length, 'met once', '{n}× met'), tn(places, '{n} place', '{n} places'), ago(lastT) ? t('last {n} days ago', { n: ago(lastT) }) : t('last today')].join(' · ');
	};
	const cond = (v: Visit) => [v.wmax ? t('max wind {w} kn', { w: Math.round(v.wmax) }) : '', v.dmax ? t('swung up to {d} m', { d: Math.round(v.dmax) }) : '', v.alarms ? tn(v.alarms, '1 anchor alarm', '{n} anchor alarms') : ''].filter(Boolean).join(' · ');

	// Visitenkarte als QR-Code (vCard); shortcut: Karte nur in diesem Browser gespeichert (settings), bei Bedarf auf den Pi legen
	const card = $derived(vcard(settings.boatCard, own.mmsi));
	const qr = $derived.by(() => {
		qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
		const q = qrcode(0, 'M');
		q.addData(card);
		q.make();
		return q.createSvgTag({ cellSize: 4, margin: 3, scalable: true });
	});
	async function share() {
		const file = new File([card], `${settings.boatCard.name || boatName()}.vcf`, { type: 'text/vcard' });
		if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] }).catch(() => {});
		else download(card, file.name, 'text/vcard');
	}

	async function save(a: OwnAnch, patch: Partial<OwnAnch>) {
		await saveOwn({ ...a, ...patch });
	}
	async function remove(a: OwnAnch) {
		if (!confirm(t('Delete anchorage “{n}” with all its visits and boats?', { n: a.name || t('unnamed') }))) return;
		await deleteOwn(a.id);
		await loadAnchorLog();
	}
</script>

<section class="top">
	<div class="seg">
		<button class:on={view === 'places'} onclick={() => (view = 'places')}><Icon name="anchor" size={14} /> {t('Places')} ({anch.own.length})</button>
		<button class:on={view === 'boats'} onclick={() => (view = 'boats')}>{t('Boats')} ({boats.length})</button>
		<button class:on={view === 'card'} onclick={() => (view = 'card')}>{t('My card')}</button>
	</div>
	{#if view === 'places' && anch.own.length}
		<div class="btns">
			<button class="mini" onclick={() => download(anchGpx(anch.own, alog.visits), 'anchorages.gpx', 'application/gpx+xml')}><Icon name="download" size={14} /> GPX</button>
			<button class="mini" onclick={() => download(anchCsv(anch.own, alog.visits), 'anchorages.csv', 'text/csv')}><Icon name="download" size={14} /> CSV</button>
		</div>
	{/if}
	{#if view === 'boats'}<label class="chk small"><input type="checkbox" bind:checked={favOnly} /> {t('Friends only')}</label>{/if}
</section>
{#if !alog.ok}<div class="small err pad">{t('Anchorage log on the Pi not reachable.')}</div>{/if}

{#if view === 'places'}
	{#each places as a (a.id)}
		{@const vs = visitsOf(a.id)}
		<section class:here={hereNow(a.id)}>
			<div class="head">
				<Icon name="anchor" size={16} />
				<input type="text" value={a.name} maxlength="80" placeholder={t('Name')} onchange={(e) => save(a, { name: e.currentTarget.value })} aria-label={t('Anchorage name')} />
				{#if hereNow(a.id)}<span class="badge">{t('Here now')}</span>{/if}
				<button class="mini" onclick={() => remove(a)} aria-label={t('Delete')} disabled={hereNow(a.id)} title={hereNow(a.id) ? t('Not while anchored here') : t('Delete')}><Icon name="trash" size={14} /></button>
			</div>
			<button class="meta muted small" onclick={() => (open = open === a.id ? null : a.id)}>
				<span class="num">{fmtLat(a.lat)} {fmtLon(a.lon)}</span> · {tn(vs.length, '{n} visit', '{n} visits')}{vs[0] ? ` · ${t('last {d}', { d: dateFmt(vs[0].from) })}` : ''} · {tn(new Set(vs.flatMap((v) => v.boats.map((b) => b.m))).size, '{n} boat', '{n} boats')}
				<Icon name={open === a.id ? 'minus' : 'plus'} size={14} />
			</button>
			<Stars value={a.rating ?? null} onchange={(r) => save(a, { rating: r })} />
			{#if open === a.id}
				<label class="ctl"><span>{t('Note')}</span><textarea rows="3" maxlength="2000" value={a.note} onchange={(e) => save(a, { note: e.currentTarget.value })}></textarea></label>
				<div class="two">
					<label class="ctl"><span>{t('Depth')} (m)</span><input type="number" min="0" max="100" step="0.5" value={a.depth ?? ''} onchange={(e) => save(a, { depth: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) })} /></label>
					<label class="ctl"><span>{t('Bottom')}</span>
						<select value={a.bottom} onchange={(e) => save(a, { bottom: e.currentTarget.value })}><option value="">—</option>{#each BOTTOMS as b}<option value={b}>{t(b)}</option>{/each}</select>
					</label>
				</div>
				{#each vs as v (v.id)}
					<div class="visit">
						<div class="l1"><b class="num">{when(v)}</b><span class="muted">{dur(v)}{v.rad ? ` · ${t('radius {r} m', { r: v.rad })}` : ''}{v.depth != null ? ` · ${dec(v.depth, 1)} m` : ''}</span>
							{#if v.to != null}<button class="mini right" onclick={() => confirm(t('Delete this visit?')) && deleteVisit(v.id)} aria-label={t('Delete visit')}><Icon name="trash" size={12} /></button>{/if}
						</div>
						{#if cond(v)}<div class="muted small">{cond(v)}</div>{/if}
						<input class="vnote" type="text" maxlength="2000" value={v.note ?? ''} placeholder={t('Note on this visit')} onchange={(e) => noteVisit(v.id, e.currentTarget.value)} />
						{#each v.boats as b (b.m)}
							<div class="boat">
								<div class="l1"><Flag mmsi={b.m} /><b>{b.nm || b.m}</b><span class="muted small">{boatLine(b)}</span><button class="mini right" onclick={() => removeBoat(v.id, b.m)} aria-label={t('Remove boat')}><Icon name="x" size={12} /></button></div>
								<input class="vnote" type="text" maxlength="500" value={b.note ?? ''} placeholder={t('Note on this boat / crew')} onchange={(e) => noteBoat(v.id, b.m, e.currentTarget.value)} />
							</div>
						{:else}
							<div class="muted small">{t('No boats anchored nearby for 6 h or more.')}</div>
						{/each}
					</div>
				{/each}
			{/if}
		</section>
	{:else}
		<div class="muted empty">{t('No anchorages yet. Every time the anchor alarm is switched on, the place is logged here automatically.')}</div>
	{/each}
{:else if view === 'boats'}
	{#each boatsShown as e (e.b.m)}
		{@const p = alog.profiles[e.b.m]}
		<section>
			<div class="l1">
				<button class="fav plain" class:faved={p?.fav} title={t('Friend')} aria-label={t('Friend')} aria-pressed={!!p?.fav} onclick={() => setProfile(e.b.m, { fav: !p?.fav })}><Icon name="star" size={18} /></button>
				<Flag mmsi={e.b.m} /><b>{e.b.nm || e.b.m}</b><span class="muted small">{boatLine(e.b)}</span>
			</div>
			<div class="small">{stat(e)}</div>
			<input class="vnote" type="text" maxlength="300" value={p?.contact ?? ''} placeholder={t('Contact (phone, e-mail, Instagram …)')} onchange={(ev) => setProfile(e.b.m, { contact: ev.currentTarget.value })} />
			<div class="lnk">
				<input class="vnote" type="url" maxlength="300" value={p?.link ?? ''} placeholder={t('Link to boat page (e.g. noforeignland)')} onchange={(ev) => { const v = ev.currentTarget.value.trim(); if (!v || /^https?:\/\/\S+$/i.test(v)) setProfile(e.b.m, { link: v }); else ev.currentTarget.value = p?.link ?? ''; }} />
				{#if p?.link}<a class="mini" href={p.link} target="_blank" rel="noopener noreferrer" title={t('Open boat page')} aria-label={t('Open boat page')}><Icon name="extlink" size={14} /></a>{/if}
			</div>
			<input class="vnote" type="text" maxlength="2000" value={p?.note ?? ''} placeholder={t('Crew names, notes')} onchange={(ev) => setProfile(e.b.m, { note: ev.currentTarget.value })} />
			{#each e.meets as x}
				<div class="small">{nameOf(x.v.anch)} · <span class="num">{dateFmt(x.b.from)}</span>{x.b.note ? ` · ${x.b.note}` : ''}</div>
			{/each}
		</section>
	{:else}
		<div class="muted empty">{favOnly ? t('No friends yet – tap the star next to a boat.') : t('No boats yet. Boats that lie at anchor within 1 km of us for 6 h or more are added automatically (AIS).')}</div>
	{/each}
	<div class="muted small hint">{t('Friends (star) are reported as soon as they appear in AIS range again after 6 h.')}</div>
{:else}
	<section>
		<div class="muted small">{t('Your boat card as QR code: other crews scan it with the phone camera and save it as a contact.')}</div>
		<div class="two">
			<label class="ctl"><span>{t('Boat name')}</span><input type="text" maxlength="60" bind:value={settings.boatCard.name} /></label>
			<label class="ctl"><span>{t('Crew')}</span><input type="text" maxlength="100" bind:value={settings.boatCard.crew} /></label>
			<label class="ctl"><span>{t('Phone')}</span><input type="tel" maxlength="40" bind:value={settings.boatCard.phone} /></label>
			<label class="ctl"><span>{t('E-mail')}</span><input type="email" maxlength="80" bind:value={settings.boatCard.email} /></label>
		</div>
		<label class="ctl"><span>{t('Website / Instagram')}</span><input type="url" maxlength="120" bind:value={settings.boatCard.web} /></label>
		<div class="qr">{@html qr}</div>
		<button onclick={share}><Icon name="upload" size={16} /> {t('Share card')}</button>
		<div class="muted small">{t('Stored in this browser only.')}</div>
	</section>
{/if}
<div class="muted small hint">{t('Stored on the Pi. A new anchorage is created when the anchor alarm is switched on more than 500 m from all your saved anchorages. If a boat from an earlier anchorage lies near us for 1 h, you get a message.')}</div>

<style>
	section { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
	section.here { background: color-mix(in srgb, var(--ok) 10%, transparent); }
	.top { flex-direction: row; flex-wrap: wrap; align-items: center; gap: 6px; justify-content: space-between; }
	.head { display: flex; gap: 8px; align-items: center; }
	.head input { flex: 1; min-width: 0; font: inherit; font-weight: 700; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 8px; padding: 5px 8px; min-height: 32px; }
	.badge { font-size: 11px; font-weight: 700; padding: 1px 7px; border-radius: 10px; border: 1px solid var(--ok); color: var(--ok); white-space: nowrap; }
	.meta { text-align: left; border: 0; background: transparent; padding: 0; min-height: 0; justify-content: flex-start; display: flex; gap: 4px; flex-wrap: wrap; align-items: center; }
	.mini { min-height: 28px; padding: 2px 8px; font-size: 12px; }
	.right { margin-left: auto; min-height: 24px; padding: 0 6px; }
	.ctl { display: flex; flex-direction: column; gap: 3px; font-size: 13px; }
	.ctl > span { color: var(--muted); font-size: 11px; }
	.ctl textarea, .ctl input, .ctl select { width: 100%; box-sizing: border-box; }
	.two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
	.visit { display: flex; flex-direction: column; gap: 4px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 8px; font-size: 12.5px; }
	.boat { display: flex; flex-direction: column; gap: 2px; padding: 4px 0 0 10px; border-left: 2px solid var(--line); }
	.l1 { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
	.lnk { display: flex; gap: 6px; align-items: center; }
	.lnk .vnote { flex: 1; min-width: 0; }
	.vnote { font: inherit; font-size: 12px; color: var(--text); background: var(--btn); border: 1px solid var(--line); border-radius: 6px; padding: 3px 6px; }
	.small { font-size: 12px; }
	.muted { color: var(--muted); }
	.err { color: var(--alarm); }
	.pad { padding: 8px 12px; }
	.empty { padding: 20px; text-align: center; }
	.hint { padding: 8px 12px; }
	.btns { display: flex; gap: 6px; }
	.chk { display: flex; gap: 6px; align-items: center; }
	.plain { background: transparent; border: 0; padding: 0; min-height: 0; }
	.fav { color: var(--muted); cursor: pointer; align-self: center; }
	.fav.faved { color: #f2b705; }
	.qr { background: #fff; padding: 8px; border-radius: 8px; width: min(260px, 100%); align-self: center; }
	.qr :global(svg) { display: block; width: 100%; height: auto; }
</style>
