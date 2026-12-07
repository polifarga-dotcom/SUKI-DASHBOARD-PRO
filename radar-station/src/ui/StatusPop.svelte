<script lang="ts">
	// Status-Tafel zu den Kopfzeilen-Chips SK / GPS / RDR (nur Anzeige; SignalK wird beim Öffnen einmal lesend abgefragt)
	import { t } from '../lib/i18n.svelte';
	import { fmtDeg, fmtSpeed, fmtLat, fmtLon, fmtRange, dec } from '../lib/geo';
	import { sk, own, vessels, signalKSilence, ownFresh, reconnectSignalK } from '../data/signalk.svelte';
	import { radar, arpa, radarRange, isTransmitting } from '../data/mayara.svelte';
	import Icon from './Icon.svelte';
	import { nr } from '../data/nodered.svelte';

	let { kind, onclose }: { kind: 'sk' | 'gps' | 'rdr' | 'ais'; onclose: () => void } = $props();

	let now = $state(Date.now());
	$effect(() => {
		const iv = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(iv);
	});
	const age = (ms: number) => {
		if (!ms) return '–';
		const s = Math.max(0, Math.round((now - ms) / 1000));
		return s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`;
	};

	// einmalige Leseabfrage bei SignalK: Server-Version, GNSS-Details und Positionsquelle
	type SkVal = { value?: unknown; $source?: string; timestamp?: string };
	let server = $state<{ id?: string; version?: string } | null>(null);
	let gnss = $state<Record<string, SkVal> | null>(null);
	let posSrc = $state('');
	const get = (p: string) => fetch(p, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	$effect(() => {
		if (kind === 'sk') get('/signalk').then((j) => (server = j?.server ?? null));
		if (kind === 'gps') {
			get('/signalk/v1/api/vessels/self/navigation/gnss').then((j) => (gnss = j));
			get('/signalk/v1/api/vessels/self/navigation/position').then((j) => (posSrc = j?.$source ?? ''));
		}
	});
	const gv = (k: string) => {
		const v = gnss?.[k]?.value;
		return v == null || typeof v === 'object' ? null : v;
	};

	const skRows = $derived.by(() => {
		now;
		const silent = signalKSilence();
		return [
			['Connection', sk.connected ? t('connected') : t('disconnected')],
			['Last data', Number.isFinite(silent) ? `${dec(silent, 1)} s` : '–'],
			['Server', server?.version ? `${server.id ?? 'signalk-server'} ${server.version}` : '–'],
			['Own ship', own.mmsi ? `${own.name} · MMSI ${own.mmsi}` : own.name],
			['AIS targets', String(vessels.size)],
			...(sk.error ? [['Error', sk.error]] : [])
		] as [string, string][];
	});
	const gpsRows = $derived.by(() => {
		now;
		const q = gv('methodQuality'), sats = gv('satellites'), hdop = gv('horizontalDilution'), typ = gv('type');
		return [
			['Status', ownFresh() ? t('current') : own.pos ? t('outdated') : t('no position')],
			['Position', own.pos ? `${fmtLat(own.pos.lat)}  ${fmtLon(own.pos.lon)}` : '–'],
			['Age', age(own.posT)],
			['SOG / COG', `${fmtSpeed(own.sog)} · ${fmtDeg(own.cog)}`],
			['Heading', own.hdg != null ? `${fmtDeg(own.hdg)} (${age(own.hdgT)})` : '–'],
			['Fix', q != null ? String(q) : '–'],
			['Satellites', sats != null ? String(sats) : '–'],
			['HDOP', hdop != null ? dec(Number(hdop), 1) : '–'],
			['Receiver', typ != null ? String(typ) : '–'],
			['Source', posSrc || '–']
		] as [string, string][];
	});
	const rdr = $derived.by(() => {
		now;
		radar.version;
		return radar.list.map((id) => {
			const r = radar.byId[id];
			return {
				id,
				name: r?.name || id,
				rows: [
					['Model', [r?.model, r?.ip].filter(Boolean).join(' · ') || '–'],
					['State', isTransmitting(id) ? t('transmitting') : t('standby / off')],
					['Range', radarRange(id) ? fmtRange(radarRange(id)) : '–'],
					['Image data', r?.spokeConnected ? `${Math.round(r.spokeRate)} ${t('spokes/s')} · ${age(r.lastSpoke)}` : t('not connected')],
					['ARPA targets', String(arpa.get(id)?.size ?? 0)]
				] as [string, string][]
			};
		});
	});
	// eigener AIS-Sender (Cortex): Werte kommen über Node-RED, Probleme dort nach den Einstellungen bewertet
	const yes = (b: boolean, y: string, n: string) => t(b ? y : n);
	const aisRows = $derived.by(() => {
		const x = nr.aistx?.data;
		if (!x) return [['Status', t('No AIS transmitter status')]] as [string, string][];
		const iss = nr.aistx?.iss ?? [];
		return [
			['Status', iss.length ? iss.map((k) => t(k)).join(' · ') : t('OK')],
			['Transmitting', yes(x.silentOff, 'yes', 'no – silent mode on')],
			['Last own report', x.txAge != null ? (x.txAge < 120 ? `${x.txAge} s` : `${Math.round(x.txAge / 60)} min`) : '–'],
			['GPS fix', yes(x.gpsFix, 'yes', 'no')],
			['Antenna (VSWR)', `${yes(x.vswrOk, 'OK', 'fault')}${x.vswr != null ? ` · ${x.vswr}` : ''}`],
			['Antenna trend', !x.trend ? '–' : x.trend.pct == null ? t('learning normal value ({p} %)', { p: Math.round(x.trend.learn * 100) }) : `${x.trend.pct >= (nr.aisTxCfg?.trendPct ?? 50) ? t('worse than usual') : t('normal')} (${x.trend.pct > 0 ? '+' : ''}${x.trend.pct} %)`],
			['Self test', yes(x.integrity, 'OK', 'failed')],
			['MMSI', yes(x.mmsiOk, 'configured', 'missing')],
			...x.ch.map((c, i) => [`${t('Channel')} ${i ? 'B' : 'A'} · ${c.f} MHz`, `${c.rssi} dBm · RX ${c.rx} · TX ${c.tx}`] as [string, string])
		] as [string, string][];
	});
	const TITLE = { sk: 'SignalK status', gps: 'GPS status', rdr: 'Radar status', ais: 'AIS transmitter (Cortex)' };
</script>

<section>
	<div class="hd"><b>{t(TITLE[kind])}</b><button class="x" onclick={onclose} aria-label={t('Close')}><Icon name="x" size={16} /></button></div>
	{#if kind === 'sk'}
		<table class="small"><tbody>{#each skRows as [k, v] (k)}<tr><td>{t(k)}</td><td>{v}</td></tr>{/each}</tbody></table>
		<button class="act" onclick={() => reconnectSignalK()}>{t('Reconnect')}</button>
	{:else if kind === 'gps'}
		<table class="small"><tbody>{#each gpsRows as [k, v] (k)}<tr><td>{t(k)}</td><td>{v}</td></tr>{/each}</tbody></table>
	{:else if kind === 'ais'}
		<table class="small"><tbody>{#each aisRows as [k, v] (k)}<tr><td>{t(k)}</td><td>{v}</td></tr>{/each}</tbody></table>
	{:else}
		{#each rdr as r (r.id)}
			<b class="sub">{r.name}</b>
			<table class="small"><tbody>{#each r.rows as [k, v] (k)}<tr><td>{t(k)}</td><td>{v}</td></tr>{/each}</tbody></table>
		{:else}
			<div class="small">{t('No radar connected')}</div>
		{/each}
	{/if}
</section>

<style>
	section { padding: 10px 12px 12px; background: color-mix(in srgb, var(--panel) 94%, transparent); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35); display: flex; flex-direction: column; gap: 8px; }
	.hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
	.x { min-height: 32px; width: 32px; padding: 0; display: grid; place-items: center; }
	.small { font-size: 12px; }
	.sub { font-size: 13px; margin-top: 4px; }
	table { border-collapse: collapse; }
	td { padding: 3px 12px 3px 0; vertical-align: top; font-variant-numeric: tabular-nums; }
	td:first-child { color: var(--muted); white-space: nowrap; }
	.act { align-self: flex-start; }
</style>
