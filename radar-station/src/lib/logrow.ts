// Logbuch-Zeilen vom Pi (Format von log_entries / log_trips in Supabase, ein Datenfeed mit der Pro-App) → Anzeigeform der Radar-App
type V = number | null;
export interface LogRow { id: string; trip_id: string | null; logged_at: string; kind: 'p' | 'h' | 'e' | 'n'; source: string; lat: V; lon: V; cog_deg: V; sog_kn: V; distance_nm: V; wind_speed_kn: V; wind_dir_deg: V; apparent_wind_speed_kn: V; apparent_wind_angle_deg: V; baro_hpa: V; depth_m: V; air_temp_c: V; water_temp_c: V; batt_soc: V; engine_rpm: V; engine_temp_c: V; engine_hours: V; engine_on: boolean; wave_height_m: V; sea_state: V; sails: string | null; notes: string | null; author: string | null }
export interface Entry { id: string; t: number; k: LogRow['kind']; trip: string | null; lat: V; lon: V; cog: V; sog: V; dist: V; tws: V; twd: V; aws: V; awa: V; baro: V; depth: V; air: V; water: V; soc: V; rpm: V; etemp: V; eng: V; on: boolean; wave: V; sea: V; sails: string | null; txt: string | null; by: string | null }
export interface Trip { id: string; name: string | null; from_port: string | null; to_port: string | null; skipper: string | null; crew: string | null; notes: string | null; started_at: string; ended_at: string | null; total_nm: number; sail_nm: number; motor_nm: number; sail_time_s: number; motor_time_s: number; avg_sog_kn: V; max_sog_kn: V; engine_hours: V }

export const toEntry = (r: LogRow): Entry => ({
	id: r.id, t: Date.parse(r.logged_at), k: r.kind, trip: r.trip_id, lat: r.lat, lon: r.lon, cog: r.cog_deg, sog: r.sog_kn, dist: r.distance_nm,
	tws: r.wind_speed_kn, twd: r.wind_dir_deg, aws: r.apparent_wind_speed_kn, awa: r.apparent_wind_angle_deg, baro: r.baro_hpa, depth: r.depth_m,
	air: r.air_temp_c, water: r.water_temp_c, soc: r.batt_soc, rpm: r.engine_rpm, etemp: r.engine_temp_c, eng: r.engine_hours, on: !!r.engine_on,
	wave: r.wave_height_m, sea: r.sea_state, sails: r.sails, txt: r.notes, by: r.author
});

/** Volltextsuche (klein/groß egal, alle Wörter müssen vorkommen) */
export const matches = (q: string, ...fields: (string | null | undefined)[]) => {
	const hay = fields.filter(Boolean).join(' ').toLowerCase();
	return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};

export type TripSort = 'date' | 'nm' | 'time' | 'speed';
export const tripMs = (x: Trip) => (x.ended_at ? Date.parse(x.ended_at) : Date.now()) - Date.parse(x.started_at);
/** Fahrten sortieren; die offene Fahrt bleibt immer oben */
export function sortTrips(list: Trip[], by: TripSort, asc: boolean) {
	const key = (x: Trip) => (by === 'nm' ? x.total_nm : by === 'time' ? tripMs(x) : by === 'speed' ? (x.max_sog_kn ?? 0) : Date.parse(x.started_at));
	return [...list].sort((a, b) => (a.ended_at == null ? -1 : b.ended_at == null ? 1 : (asc ? 1 : -1) * (key(a) - key(b))));
}

const xml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
/** Fahrt als GPX 1.1: Track aus allen Positionen, Ereignisse und Notizen als Wegpunkte */
export function tripGpx(trip: Trip, entries: Entry[]) {
	const pos = entries.filter((e) => e.lat != null && e.lon != null).sort((a, b) => a.t - b.t);
	const ll = (e: Entry) => `lat="${(e.lat as number).toFixed(6)}" lon="${(e.lon as number).toFixed(6)}"`;
	const time = (e: Entry) => `<time>${new Date(e.t).toISOString()}</time>`;
	const wpts = pos.filter((e) => (e.k === 'e' || e.k === 'n') && e.txt).map((e) => `  <wpt ${ll(e)}>${time(e)}<name>${xml(e.txt!)}</name>${e.by ? `<desc>${xml(e.by)}</desc>` : ''}<sym>Flag</sym></wpt>`);
	const pts = pos.filter((e) => e.k === 'p' || e.k === 'h').map((e) => `      <trkpt ${ll(e)}>${time(e)}</trkpt>`);
	const name = xml(trip.name || [trip.from_port, trip.to_port].filter(Boolean).join(' → ') || 'Trip');
	const desc = [trip.skipper && `Skipper: ${trip.skipper}`, trip.crew && `Crew: ${trip.crew}`, `${trip.total_nm.toFixed(1)} nm`, trip.notes].filter(Boolean).join(' · ');
	return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Radar Station" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${name}</name><desc>${xml(desc)}</desc><time>${new Date(trip.started_at).toISOString()}</time></metadata>
${wpts.join('\n')}${wpts.length ? '\n' : ''}  <trk><name>${name}</name><trkseg>
${pts.join('\n')}
  </trkseg></trk>
</gpx>
`;
}
