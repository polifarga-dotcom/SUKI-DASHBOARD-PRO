<script lang="ts">
	// Bewertung 1–5; erneuter Klick auf den gewählten Stern = keine Bewertung
	import Icon from './Icon.svelte';
	import { t } from '../lib/i18n.svelte';
	let { value, onchange }: { value: number | null; onchange: (r: number | null) => void } = $props();
</script>

<div class="stars" role="radiogroup" aria-label={t('My rating')}>
	{#each [1, 2, 3, 4, 5] as n}
		<button class="plain" class:on={(value ?? 0) >= n} role="radio" aria-checked={value === n} aria-label={t('{n} of 5', { n })} onclick={() => onchange(value === n ? null : n)}><Icon name="star" size={18} /></button>
	{/each}
</div>

<style>
	.stars { display: flex; gap: 2px; }
	.plain { background: transparent; border: 0; padding: 2px; min-height: 0; color: var(--muted); cursor: pointer; }
	.plain.on { color: #f2b705; }
</style>
