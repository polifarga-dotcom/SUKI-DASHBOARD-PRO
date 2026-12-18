// Geräte-Einstellungen (localStorage). Alles, was der Bediener am Gerät wählt.
import { NM } from './geo';

export type Orientation = 'head' | 'north' | 'course';
export type Motion = 'center' | 'lookahead' | 'custom';
export type Theme = 'day' | 'dusk' | 'night';
export type Palette = 'multicolor' | 'yellow' | 'green';
export type VectorMode = 'true' | 'relative';
export type AlarmPreset = 'harbor' | 'coastal' | 'offshore' | 'custom' | 'off';
export type Lang = 'en' | 'de';

export interface GuardZone {
	enabled: boolean;
	/** relativ zum Bug, rad, im Uhrzeigersinn; start == end → Vollkreis */
	start: number;
	end: number;
	inner: number; // m
	outer: number; // m
	/** min. Anzahl starker Echo-Zellen je Umdrehung, ab der ausgelöst wird */
	sensitivity: number;
}

export interface Settings {
	lang: Lang;
	radarBase: string; // '/mayara' oder '/mayara-emu'
	radarId: string; // gewählte Range (z. B. nav6578A)
	radarIdB: string; // zweite Range für Dual-Range
	dualRange: boolean;
	/** Karte: Einzelbild, zwei Bilder nebeneinander (A/B) oder Wischvergleich in einem Bild */
	chartSplit: 'off' | 'split' | 'swipe';
	/** Split: Bild B folgt Zoom und Ausschnitt von Bild A */
	chartLink: boolean;
	/** Wischvergleich: Lage des Trennstrichs (0…1 der Breite) */
	swipeX: number;
	orientation: Orientation;
	motion: Motion;
	offset: [number, number]; // custom: Bruchteil des Radius (x rechts, y unten)
	theme: Theme;
	palette: Palette;
	echoGamma: number; // Bildverstärkung in der Darstellung (0.5–2)
	trails: number; // Sekunden, 0 = aus
	rings: boolean;
	compass: boolean;
	headingLine: boolean;
	chart: boolean;
	chartOpacity: number;
	/** Karte im Nachtmodus: invertiert (dunkler Grund) oder nur gedimmt; Helligkeit der Karte nachts/Dämmerung in % */
	nightChart: 'invert' | 'dim';
	/** Farbe der Küstenlinie (Offline-Küstendaten), unabhängig von Tag/Nacht */
	coastColor: string;
	/** Farbe der Ebene „Coastline offline (coast watch data)“, vom Pi so gerendert */
	coastOfflineColor: string;
	nightChartPct: number;
	duskChartPct: number;
	radarOpacity: number;
	aisShow: boolean;
	aisNames: boolean;
	aisVectorMin: number; // Vektorlänge in Minuten
	vectorMode: VectorMode;
	aisTrackMin: number; // Past-Track in Minuten
	hideStaticAis: boolean; // ankernde/festgemachte ausblenden (außer gefährlich)
	arpaShow: boolean;
	alarmPreset: AlarmPreset;
	cpaLimit: number; // m
	tcpaLimit: number; // s
	alarmSound: boolean;
	alarmVolume: number;
	lostTargetAlarm: boolean;
	/** verlorenes Ziel melden, wenn es in so vielen Minuten davor gefährlich war */
	lostTargetMin: number;
	/** Squall-Warnung: Vorbeizug näher als squallCpa (m) innerhalb squallTcpaMin */
	squallCpa: number;
	squallTcpaMin: number;
	/** Seewetter-Warnungen in Bootsnähe: Hinweis ab seaWarnBft, Alarm ab seaAlarmBft */
	seaWarnBft: number;
	seaAlarmBft: number;
	/** Wachalarm: nach so vielen Minuten ohne Quittung volle Lautstärke */
	watchEscalateMin: number;
	guard: [GuardZone, GuardZone];
	aisGuard: boolean; // AIS-Ziele in Guard Zones alarmieren
	sim: boolean;
	sidePanel: boolean;
	sideTab: 'instruments' | 'targets' | 'radar' | 'layers' | 'routes' | 'alarms' | 'watch' | 'log' | 'radio';
	setupTopic: 'boat' | 'polar' | 'display' | 'targets' | 'radar' | 'charts' | 'safety' | 'network' | 'system' | 'help';
	/** Instrumenten-Tab: angezeigte Boxen (Reihenfolge) und SailSteer */
	instBoxes: string[];
	/** Rigg-Boxen einmalig zu gespeicherten Instrumenten hinzugefügt */
	rigAdded: boolean;
	/** Gezeitenkarte im Instrumente-Tab */
	tideCard: boolean;
	/** Wendehilfe: Am-Wind- und Vorwind-Winkel (TWA, Grad) */
	tackTwa: number;
	gybeTwa: number;
	sailsteer: boolean;
	/** Steuer-Fadenkreuz im Instrumente-Tab */
	steerCross: boolean;
	/** Steuer-Fadenkreuz als Ebene über dem Hauptbild, mit Deckkraft */
	steerCrossLayer: boolean;
	steerCrossOpacity: number;
	/** SailSteer-Darstellung: klassisch oder Nemesis-Stil */
	sailsteerStyle: 'classic' | 'nemesis' | 'garmin' | 'zeus' | 'raymarine';
	/** Nemesis: Box-IDs oben links, oben rechts, unten links, unten rechts, Mitte */
	nemesisCorners: string[];
	/** Klassisches SailSteer: Ecken wie oben */
	classicCorners: string[];
	/** Garmin: Ecken, großer Wert im Kasten, kleiner Wert in der Nabe */
	garminCorners: string[];
	/** B&G Zeus und Raymarine: Ecken + Mitte */
	zeusCorners: string[];
	raymarineCorners: string[];
	sortBy: 'danger' | 'cpa' | 'tcpa' | 'range';
	/** Karte unabhängig von der Radar-Range zoomen */
	chartZoomFree: boolean;
	/** Kielspur in Stunden, 0 = aus */
	trackHours: number;
	/** Flachwasser-Alarm in m, 0 = aus */
	shallowAlarm: number;
	/** Wachalarm: Bestätigung alle n Minuten, 0 = aus */
	watchMin: number;
	/** Einbauort der GPS-Antenne relativ zur Radarantenne (m): + voraus, + Steuerbord */
	gpsFwd: number;
	gpsStbd: number;
	/** Wachalarm eingeschaltet (z. B. nur für die Nachtwache) */
	watchOn: boolean;
	/** Passage: Startzeit (ms, 0 = keine) und Ziel-Marker */
	passageStart: number;
	/** Tripzähler B (Start ms, 0 = aus); Trip A ist passageStart */
	tripB: number;
	/** Ende von Trip A/B (ms, 0 = läuft noch) */
	tripAEnd: number;
	tripBEnd: number;
	destId: number | null;
	/** aktive Navigation: Ankunftskreis und erlaubter Kursversatz (m) */
	navArrive: number;
	/** Routen-Check: flacher als das (m) melden */
	routeMinDepth: number;
	/** „Route hierhin“: Mindestabstand zu Land, Flachem und Hindernissen (m) */
	routeClearM: number;
	/** „Route hierhin“: Durchfahrtshöhe (Mast über Wasser) in m, 0 = Brücken/Freileitungen nicht prüfen */
	routeAirDraft: number;
	/** Passage-Rechnung: Motorfahrt (kn) und Abfahrtsstunde für den Abfahrtsplaner */
	passageMotorKn: number;
	passageHour: number;
	navXte: number;
	/** Wettermodelle: Gebiet um das Schiff (Halbseite in sm) */
	wxRadius: number;
	/** Favoriten (Ebenen-IDs, Wettermodelle und Kartenebenen) und Listen nur mit Favoriten */
	wxFavs: string[];
	wxFavOnly: boolean;
	/** Wetter-Liste: nur eingeschaltete Modelle (hat Vorrang vor wxFavOnly) */
	wxActiveOnly: boolean;
	layerFavOnly: boolean;
	/** Ebenen-Liste nach Typ gruppiert (sonst Zeichenreihenfolge) und zugeklappte Gruppen */
	layerGroup: boolean;
	/** Ebenen-Liste: eingeschaltete Ebenen zuerst (hat Vorrang vor layerGroup) */
	layerActive: boolean;
	layerClosed: string[];
	/** Instrumente: zugeklappte Karten (passage, tide, seawarn) */
	cardClosed: string[];
	/** Ebenen-Tab: Karten / Wetter-API / PredictWind-GRIB */
	layerSub: 'charts' | 'wx' | 'grib';
	/** Karten-Ebenen: alle, nur Internet-Quellen oder nur offline (Pi/an Bord) */
	layerShow: 'all' | 'api' | 'local';
	/** Routen-Tab: Subtab und Favoriten (r:<Routen-ID>, m:<Marker-ID>) */
	routeSub: 'routes' | 'wps' | 'anch';
	routeFavs: string[];
	routeFavOnly: boolean;
	/** Sortierung der Wegpunkte (Marker) im Routen-Tab */
	markSort: 'time' | 'name' | 'icon';
	/** eigene Visitenkarte (QR-Code im Tab Ankerplätze) */
	boatCard: { name: string; crew: string; phone: string; email: string; web: string };
}

export const ALARM_PRESETS: Record<Exclude<AlarmPreset, 'custom' | 'off'>, { cpa: number; tcpa: number; label: string }> = {
	harbor: { cpa: 0.1 * NM, tcpa: 5 * 60, label: 'Harbor' },
	coastal: { cpa: 0.5 * NM, tcpa: 20 * 60, label: 'Coastal' },
	offshore: { cpa: 2 * NM, tcpa: 30 * 60, label: 'Offshore' }
};

const zone = (enabled: boolean, inner: number, outer: number): GuardZone => ({
	enabled,
	start: -Math.PI / 4,
	end: Math.PI / 4,
	inner,
	outer,
	sensitivity: 6
});

export const DEFAULTS: Settings = {
	lang: typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('de') ? 'de' : 'en',
	radarBase: '/mayara',
	radarId: 'nav6578A',
	radarIdB: 'nav6578B',
	dualRange: false,
	chartSplit: 'off',
	chartLink: true,
	swipeX: 0.5,
	orientation: 'head',
	motion: 'center',
	offset: [0, 0.4],
	theme: 'dusk',
	palette: 'multicolor',
	echoGamma: 1,
	trails: 0,
	rings: true,
	compass: true,
	headingLine: true,
	chart: false,
	chartOpacity: 0.85,
	nightChart: 'invert',
	coastColor: '#ffffff',
	coastOfflineColor: '#e040fb',
	nightChartPct: 30,
	duskChartPct: 55,
	radarOpacity: 0.9,
	aisShow: true,
	aisNames: true,
	aisVectorMin: 6,
	vectorMode: 'true',
	aisTrackMin: 5,
	hideStaticAis: false,
	arpaShow: true,
	alarmPreset: 'coastal',
	cpaLimit: 0.5 * NM,
	tcpaLimit: 20 * 60,
	alarmSound: true,
	alarmVolume: 0.7,
	lostTargetAlarm: true,
	lostTargetMin: 10,
	squallCpa: 1852,
	squallTcpaMin: 20,
	seaWarnBft: 7,
	seaAlarmBft: 10,
	watchEscalateMin: 2,
	guard: [zone(false, 0.25 * NM, 0.75 * NM), { ...zone(false, 0.5 * NM, 1.5 * NM), start: 0, end: 0 }],
	aisGuard: true,
	sim: false,
	sidePanel: true,
	sideTab: 'targets',
	setupTopic: 'boat',
	sortBy: 'danger',
	chartZoomFree: false,
	trackHours: 6,
	shallowAlarm: 0,
	watchMin: 15,
	watchOn: false,
	gpsFwd: 0,
	gpsStbd: 0,
	passageStart: 0,
	tripB: 0,
	tripAEnd: 0,
	tripBEnd: 0,
	destId: null,
	navArrive: 185,
	routeMinDepth: 3,
	routeClearM: 100,
	routeAirDraft: 0,
	passageMotorKn: 5.5,
	passageHour: 8,
	navXte: 463,
	wxRadius: 100,
	wxFavs: [],
	wxFavOnly: false,
	wxActiveOnly: false,
	layerFavOnly: false,
	layerGroup: true,
	layerActive: false,
	layerClosed: [],
	cardClosed: [],
	layerSub: 'charts',
	layerShow: 'all',
	routeSub: 'routes',
	routeFavs: [],
	routeFavOnly: false,
	markSort: 'time',
	boatCard: { name: '', crew: '', phone: '', email: '', web: '' },
	instBoxes: ['aws', 'awa', 'tws', 'twd', 'sog', 'stw', 'dpt', 'cog', 'rigp', 'rigs'],
	rigAdded: true,
	tideCard: true,
	tackTwa: 45,
	gybeTwa: 150,
	sailsteer: true,
	steerCross: false,
	steerCrossLayer: false,
	steerCrossOpacity: 0.8,
	sailsteerStyle: 'classic',
	nemesisCorners: ['stw', 'dpt', 'sog', 'twa', 'tws'],
	classicCorners: ['stw', 'twa', 'twd', 'tws', 'sog'],
	garminCorners: ['twd', 'awa', 'tws', 'twa', 'aws', 'sog'],
	zeusCorners: ['tws', 'twa', 'stw', 'dpt', 'sog'],
	raymarineCorners: ['stw', 'awa', 'sog', 'aws', 'tws']
};

const KEY = 'suki-radar-settings-v1';

function load(): Settings {
	try {
		const raw = localStorage.getItem(KEY);
		if (raw) {
			const saved = JSON.parse(raw);
			const s: Settings = { ...structuredClone(DEFAULTS), ...saved };
			if (!saved.rigAdded) s.instBoxes = [...s.instBoxes.filter((x) => x !== 'rigp' && x !== 'rigs'), 'rigp', 'rigs']; // neu: Rigg-Last
			if (!(s.watchMin > 0)) s.watchMin = DEFAULTS.watchMin; // früher hieß 0 „aus“
			return s;
		}
	} catch {
		/* privater Modus o. ä. */
	}
	return structuredClone(DEFAULTS);
}

export const settings: Settings = $state(load());

let saveTimer: ReturnType<typeof setTimeout> | undefined;
$effect.root(() => {
	$effect(() => {
		const snap = JSON.stringify(settings);
		clearTimeout(saveTimer);
		saveTimer = setTimeout(() => {
			try {
				localStorage.setItem(KEY, snap);
			} catch {
				/* ignore */
			}
		}, 300);
	});
});

export function applyAlarmPreset(p: AlarmPreset) {
	settings.alarmPreset = p;
	if (p !== 'custom' && p !== 'off') {
		settings.cpaLimit = ALARM_PRESETS[p].cpa;
		settings.tcpaLimit = ALARM_PRESETS[p].tcpa;
	}
}

export function resetSettings() {
	Object.assign(settings, structuredClone(DEFAULTS));
}
