<script lang="ts">
	// Eine Instrumenten-Box (Instrumente-Tab und frei auf der Karte, gleiches Aussehen)
	import { BOXES, type Box, type Wind } from '../lib/instruments';
	import { nmUnit } from '../lib/geo';

	let { id, w }: { id: string; w: Wind } = $props();
	const b = $derived(BOXES.find((x) => x.id === id)!);
	// w ist bei jedem Takt ein neues Objekt → Wert und Farbe werden neu gelesen
	const v = $derived(b.value(w));
	const lvl = $derived.by(() => {
		void w; // pro Takt neu lesen (level liest SignalK-Werte direkt)
		return b.level?.();
	});
	const bar = $derived.by(() => {
		void w;
		return b.bar?.() ?? null;
	});
	const mid = $derived.by(() => {
		void w;
		return b.mid?.() ?? null;
	});
	/** Wert in voller Größe (30 px) setzen und, falls zu breit, genau auf die Boxbreite verkleinern (z. B. „135° Stb“ in 130-px-Kartenkacheln) */
	function fit(el: HTMLElement, _key: string) {
		const run = () => {
			if (el.classList.contains('posv')) return;
			el.style.fontSize = '';
			const avail = el.clientWidth, need = el.scrollWidth;
			if (need > avail && avail > 0) {
				let fs = Math.max(12, Math.floor((30 * avail) / need));
				el.style.fontSize = `${fs}px`;
				while (el.scrollWidth > el.clientWidth && fs > 12) el.style.fontSize = `${--fs}px`; // Rundung/Abstände nachziehen
			}
		};
		const ro = new ResizeObserver(run);
		ro.observe(el.parentElement!);
		run();
		return { update: run, destroy: () => ro.disconnect() };
	}
	const unit = (u: Box['unit']) => {
		const s = typeof u === 'function' ? u() : u;
		return s === 'nm' ? nmUnit() : s;
	};
</script>

<div class="box" class:wide={id === 'pos'} class:warn={lvl === 'warn'} class:alarm={lvl === 'alarm'}>
	<div class="bl">
		<span>{b.label}</span>
		{#if b.calc?.(w)}<span class="calc">calc</span>{/if}
	</div>
	<div class="bv num" class:posv={id === 'pos'} use:fit={`${v}${unit(b.unit) ?? ''}`}>{v}{#if unit(b.unit)}<span class="bu">{unit(b.unit)}</span>{/if}</div>
	{#if mid != null}
		<!-- Mittenbalken: Ausschlag nach links = Backbord (rot), nach rechts = Steuerbord (grün) -->
		<div class="sbar mbar" aria-hidden="true">
			<div class="mfill" class:port={mid < 0} style="left:{50 + Math.min(0, mid) * 50}%;width:{Math.abs(mid) * 50}%"></div>
			<div class="mcenter"></div>
		</div>
	{/if}
	{#if bar}
		<!-- Statusbalken: grüne/orange/rote Zonen nach den Grenzen, Füllung bis zum Wert in der Farbe des Status -->
		<div class="sbar" aria-hidden="true">
			<div class="zone z-ok" style="width:{bar.warn * 100}%"></div>
			<div class="zone z-warn" style="left:{bar.warn * 100}%;width:{(bar.alarm - bar.warn) * 100}%"></div>
			<div class="zone z-alarm" style="left:{bar.alarm * 100}%;right:0"></div>
			<div class="fill {lvl || ''}" style="width:{bar.v * 100}%"></div>
		</div>
	{/if}
</div>

<style>
	.box { background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; padding: 6px 10px 8px; min-height: 70px; height: 100%; box-sizing: border-box; display: flex; flex-direction: column; justify-content: space-between; }
	.bl { display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; font-weight: 800; letter-spacing: 0.8px; color: var(--muted); }
	.calc { font-size: 9.5px; font-weight: 700; color: var(--warn); letter-spacing: 0; border: 1px solid var(--warn); border-radius: 4px; padding: 0 4px; }
	/* Schriftgröße 30 px, bei Platzmangel verkleinert die Aktion fit() */
	.bv { font-size: 30px; overflow: hidden; font-weight: 800; line-height: 1.05; text-align: right; color: var(--text); white-space: nowrap; }
	/* Statusbalken (Rigg, Motortemperatur): Zonen blass, Füllung kräftig in der Statusfarbe */
	.sbar { position: relative; height: 8px; border-radius: 4px; overflow: hidden; margin-top: 6px; background: var(--line); }
	.zone { position: absolute; top: 0; bottom: 0; opacity: 0.28; }
	.z-ok { left: 0; background: var(--ok); }
	.z-warn { background: var(--warn); }
	.z-alarm { background: var(--alarm); }
	.fill { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 4px; background: var(--ok); transition: width 0.4s; }
	.fill.warn { background: var(--warn); }
	.fill.alarm { background: var(--alarm); }
	.mfill { position: absolute; top: 0; bottom: 0; background: #2fc77e; transition: left 0.3s, width 0.3s; }
	.mfill.port { background: #ef4444; }
	.mcenter { position: absolute; left: calc(50% - 1px); top: 0; bottom: 0; width: 2px; background: var(--text); opacity: 0.7; }
	.box.warn { border-color: var(--warn); background: color-mix(in srgb, var(--warn) 18%, var(--panel-2)); }
	.box.warn .bv { color: var(--warn); }
	.box.alarm { border-color: var(--alarm); background: color-mix(in srgb, var(--alarm) 18%, var(--panel-2)); }
	.box.alarm .bv { color: var(--alarm); }
	.bv.posv { font-size: 19px; white-space: pre-line; line-height: 1.2; }
	.bu { font-size: 0.4em; font-weight: 600; color: var(--muted); margin-left: 4px; }
</style>
