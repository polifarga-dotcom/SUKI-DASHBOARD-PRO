// CSS-Filter nur für die Kartenunterlage, je nach Farbschema. Nachts „invertiert“: helle Flächen werden dunkel,
// Linien/Zahlen hell, danach rot getönt (wie Nacht-Paletten von ECDIS/Plottern). Satellitenbilder nur gedimmt.
export type NightChart = 'invert' | 'dim';

export function chartFilter(theme: string, mode: NightChart, nightPct: number, duskPct: number, satellite: boolean): string {
	if (theme === 'night') {
		const red = `brightness(${nightPct / 100}) sepia(1) hue-rotate(-40deg)`;
		return mode === 'invert' && !satellite ? `invert(1) ${red} saturate(2)` : `${red} saturate(3)`;
	}
	if (theme === 'dusk') return `brightness(${duskPct / 100}) contrast(1.1)`;
	return '';
}
