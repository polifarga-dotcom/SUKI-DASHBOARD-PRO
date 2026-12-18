import type { Theme } from './settings.svelte';

/** Taste N / Sonnen-Mond-Knopf: Tag → Dämmerung → Nacht mit Küstenlinie → Nacht ohne Küstenlinie → Tag.
 *  coast: 'on' = Küstenlinie einschalten, 'off' = ausschalten, 'restore' = Stand von vor der Nacht, null = nichts ändern */
export function nextTheme(theme: Theme, coastOn: boolean): { theme: Theme; coast: 'on' | 'off' | 'restore' | null } {
	if (theme === 'day') return { theme: 'dusk', coast: null };
	if (theme === 'dusk') return { theme: 'night', coast: 'on' };
	return coastOn ? { theme: 'night', coast: 'off' } : { theme: 'day', coast: 'restore' };
}

/** Beschriftung des Knopfs: was der nächste Tipp tut */
export function nextThemeLabel(theme: Theme, coastOn: boolean): string {
	if (theme === 'day') return 'Dusk mode (N)';
	if (theme === 'dusk') return 'Night mode with coastline (N)';
	return coastOn ? 'Night mode without coastline (N)' : 'Day mode (N)';
}
