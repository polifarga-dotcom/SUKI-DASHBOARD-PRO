// Verbrauchsstatistik vom Pi (/tiles/api/usage): Tanks und Hauptbatterie je Tag, Trip-Zähler, Tank-Ereignisse
import type { Usage } from '../lib/usage';

export const usage = $state({ data: null as Usage | null, err: '' });

export async function loadUsage() {
	const j = await fetch('/tiles/api/usage', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	if (j) usage.data = j;
	usage.err = j ? '' : 'Statistics not available';
}

export async function resetUsage(key: string) {
	const r = await fetch('/tiles/api/usage/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) }).catch(() => null);
	if (r?.ok) usage.data = await r.json();
	else usage.err = 'Reset failed';
}

export async function deleteUsageYear(year: string, key: string) {
	const r = await fetch('/tiles/api/usage/year', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year, key }) }).catch(() => null);
	if (r?.ok) usage.data = await r.json();
	else usage.err = 'Delete failed';
}
