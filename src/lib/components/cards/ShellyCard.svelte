<script lang="ts">
	import { anchorConfig } from '$lib/stores/anchor.js';

	// Shellys im Bord-LAN über den chart-proxy des Pi (gleiche API wie die Radar-App), per Tailscale-HTTPS
	type Device = { id: string; name: string; on: boolean | null; ok: boolean };

	let devices = $state<Device[]>([]);
	let loaded  = $state(false);
	let busy    = '';

	const base = $derived($anchorConfig?.shelly_local_url?.replace(/\/+$/, '') ?? null);
	const api  = $derived(base ? `${base}/tiles/api/shelly` : null);

	async function load() {
		if (!api) return;
		const j = await fetch(api, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		if (j && !busy) devices = j.devices;
		loaded = true;
	}

	async function toggle(dev: Device) {
		if (!api || !dev.ok) return;
		const on = !dev.on;
		busy = dev.id;
		devices = devices.map((d) => (d.id === dev.id ? { ...d, on } : d));
		// text/plain = „simple request“, kein CORS-Preflight nötig; der Pi parst den Body als JSON
		const r = await fetch(api, { method: 'POST', body: JSON.stringify({ id: dev.id, on }) }).catch(() => null);
		if (!r?.ok) devices = devices.map((d) => (d.id === dev.id ? { ...d, on: dev.on } : d));
		busy = '';
	}

	$effect(() => {
		if (!api) return;
		load();
		const timer = setInterval(load, 5_000);
		return () => clearInterval(timer);
	});
</script>

{#if api}
<div class="card">
	<div class="title">Shelly</div>
	{#if !loaded}
		<div class="empty">Connecting…</div>
	{:else if !devices.length}
		<div class="empty">Boat network not reachable</div>
	{:else}
		<div class="grid">
			{#each devices as dev (dev.id)}
				<button
					class="tile"
					class:on={dev.on === true}
					class:offline={!dev.ok}
					aria-label="{dev.name} {dev.on ? 'turn off' : 'turn on'}"
					onclick={() => toggle(dev)}
				>
					<span class="dot" class:online={dev.ok}></span>
					<span class="name">{dev.name}</span>
				</button>
			{/each}
		</div>
	{/if}
</div>
{/if}
<style>
	.title { font-size: 13px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 10px; }
	.empty { font-size: 13px; color: var(--muted); }
	.grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 6px;
	}
	.tile {
		display: flex; flex-direction: column; align-items: center; justify-content: center;
		gap: 6px; padding: 10px 6px;
		background: var(--card2); border: 1px solid var(--border);
		border-radius: 10px; cursor: pointer;
		transition: background 0.18s, border-color 0.18s;
		min-height: 62px;
	}
	.tile:active { transform: scale(0.96); }
	.tile.on {
		background: rgba(0, 200, 100, 0.15);
		border-color: rgba(0, 200, 100, 0.5);
	}
	.tile.offline { opacity: 0.45; cursor: default; }
	.dot {
		width: 7px; height: 7px; border-radius: 50%;
		background: #444; flex-shrink: 0;
	}
	.dot.online { background: var(--green); }
	.tile.on .dot.online { background: var(--green); box-shadow: 0 0 5px var(--green); }
	.name {
		font-size: 11px; font-weight: 600; text-align: center;
		color: var(--text); line-height: 1.2;
		word-break: break-word;
	}
	.tile.on .name { color: var(--green); }
</style>
