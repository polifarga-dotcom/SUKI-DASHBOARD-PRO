/**
 * logbook-sync — Logbuch-Abgleich vom Pi (chart-proxy) in log_trips / log_entries.
 *
 * Der Pi erkennt Fahrten selbst (früher log-position), puffert offline und schickt alle ~30 min ein Paket:
 * POST { api_key, trips: TripRow[], entries: LogRow[], delete: uuid[], since: iso | null }
 *   → { now, auto, closed: uuid[], open: Trip | null, notes: LogRow[] }
 * - Fahrten und Einträge werden per id upserted (Wiederholen ist harmlos).
 * - Eine in der Pro-App beendete Fahrt wird nie wieder geöffnet (→ closed); eine dort gestartete kommt als open zurück.
 * - notes = manuelle Einträge der Pro-App seit `since`, damit die Radar-App sie zeigt.
 * - anchor_config.logbook_pi_at markiert das Boot: log-position lässt es dann aus.
 * Schutz: Boot-Key (anchor_config.plugin_api_key), nicht der Service-Role-Key.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, n = 500) => (typeof v === 'string' ? v.slice(0, n) : null);
const time = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);
type Pos = { lat: number; lon: number } | null;
const pos = (v: unknown): Pos => {
  const p = v as { lat?: unknown; lon?: unknown } | null;
  return p && num(p.lat) != null && num(p.lon) != null ? { lat: p.lat as number, lon: p.lon as number } : null;
};

async function reverseGeocode({ lat, lon }: { lat: number; lon: number }): Promise<string> {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&zoom=10&accept-language=en`, {
      headers: { 'User-Agent': 'SUKI-Dashboard-Pro/1.0 sailing@suki.boat' }, signal: AbortSignal.timeout(6_000),
    });
    if (!r.ok) throw new Error();
    const j = await r.json(), a = j.address ?? {};
    return a.bay ?? a.sea ?? a.body_of_water ?? a.island ?? a.archipelago ?? a.village ?? a.town ?? a.city_district ?? a.city ??
      a.county ?? j.name ?? `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`;
  } catch {
    return `${lat.toFixed(3)}°, ${lon.toFixed(3)}°`;
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  // deno-lint-ignore no-explicit-any
  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
  if (typeof body?.api_key !== 'string' || !body.api_key) return json({ error: 'Unauthorized' }, 401);
  const trips = Array.isArray(body.trips) ? body.trips.slice(0, 20) : [];
  const entries = Array.isArray(body.entries) ? body.entries.slice(0, 1000) : [];
  const del = (Array.isArray(body.delete) ? body.delete : []).filter((id: unknown) => typeof id === 'string' && UUID.test(id)).slice(0, 200);

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: cfg } = await sb.from('anchor_config').select('boat_id, auto_trip_enabled').eq('plugin_api_key', body.api_key).maybeSingle();
  if (!cfg?.boat_id) return json({ error: 'Unauthorized' }, 401);
  const boatId = cfg.boat_id as string;
  await sb.from('anchor_config').update({ logbook_pi_at: new Date().toISOString() }).eq('boat_id', boatId);

  // ── Fahrten ──────────────────────────────────────────────────────────────
  const tripIds = trips.map((t: { id?: unknown }) => t?.id).filter((id: unknown) => typeof id === 'string' && UUID.test(id));
  const { data: known } = tripIds.length
    ? await sb.from('log_trips').select('id, boat_id, name, from_port, to_port, ended_at').in('id', tripIds)
    : { data: [] };
  const byId = new Map((known ?? []).map((t) => [t.id, t]));
  const closed: string[] = [];
  for (const t of trips) {
    if (!tripIds.includes(t?.id)) continue;
    const old = byId.get(t.id);
    if (old && old.boat_id !== boatId) continue; // fremde Fahrt-ID
    const endedAt = time(t.ended_at);
    if (old?.ended_at && !endedAt) { closed.push(t.id); continue; } // in der Pro-App beendet: nicht wieder öffnen
    const stats = {
      total_nm: num(t.total_nm), sail_nm: num(t.sail_nm), motor_nm: num(t.motor_nm),
      sail_time_s: Math.round(num(t.sail_time_s) ?? 0), motor_time_s: Math.round(num(t.motor_time_s) ?? 0),
      avg_sog_kn: num(t.avg_sog_kn), max_sog_kn: num(t.max_sog_kn), engine_hours: num(t.engine_hours),
    };
    let fromPort = old?.from_port ?? null;
    if (!old) {
      const from = pos(t.from);
      fromPort = from ? await reverseGeocode(from) : null;
      const startedAt = time(t.started_at);
      if (!startedAt) continue;
      const { error } = await sb.from('log_trips').insert({
        id: t.id, boat_id: boatId, started_at: startedAt, name: fromPort ?? 'Auto trip', from_port: fromPort,
        is_auto: true, engine_hours_start: num(t.engine_hours_start), ...stats,
      });
      // Fehler → ganzes Paket ablehnen: der Pi behält Fahrt und Einträge und schickt beides erneut (sonst Einträge ohne Fahrt)
      if (error) { console.error('[logbook-sync] trip insert', error.message); return json({ error: 'trip failed' }, 500); }
    }
    const patch: Record<string, unknown> = { ...stats };
    if (endedAt && !old?.ended_at) {
      const to = pos(t.to);
      const toPort = old?.to_port ?? (to ? await reverseGeocode(to) : null);
      Object.assign(patch, { ended_at: endedAt, to_port: toPort, is_auto: false, auto_slow_since: null });
      const name = old?.name ?? fromPort; // nur automatischen Namen ersetzen, nie einen in der Pro-App vergebenen
      if (fromPort && toPort && (name == null || name === fromPort)) patch.name = `${fromPort} → ${toPort}`;
    }
    await sb.from('log_trips').update(patch).eq('id', t.id).eq('boat_id', boatId);
  }

  // ── Einträge ─────────────────────────────────────────────────────────────
  const entryTrips = [...new Set(entries.map((e: { trip_id?: unknown }) => e?.trip_id).filter((id: unknown) => typeof id === 'string'))] as string[];
  const { data: own } = entryTrips.length
    ? await sb.from('log_trips').select('id').eq('boat_id', boatId).in('id', entryTrips)
    : { data: [] };
  const ownTrips = new Set((own ?? []).map((t) => t.id));
  // deno-lint-ignore no-explicit-any
  const rows = entries.filter((e: any) => typeof e?.id === 'string' && UUID.test(e.id) && time(e.logged_at)).map((e: any) => ({
    id: e.id, boat_id: boatId, trip_id: ownTrips.has(e.trip_id) ? e.trip_id : null, logged_at: e.logged_at,
    lat: num(e.lat), lon: num(e.lon), cog_deg: num(e.cog_deg), sog_kn: num(e.sog_kn),
    wind_speed_kn: num(e.wind_speed_kn), wind_dir_deg: num(e.wind_dir_deg), apparent_wind_speed_kn: num(e.apparent_wind_speed_kn),
    baro_hpa: num(e.baro_hpa), depth_m: num(e.depth_m), engine_hours: num(e.engine_hours), engine_on: e.engine_on === true,
    distance_nm: num(e.distance_nm), source: e.source === 'manual' ? 'manual' : 'auto', notes: str(e.notes),
    apparent_wind_angle_deg: num(e.apparent_wind_angle_deg), batt_soc: num(e.batt_soc), engine_rpm: num(e.engine_rpm) != null ? Math.round(e.engine_rpm) : null,
    engine_temp_c: num(e.engine_temp_c), air_temp_c: num(e.air_temp_c), water_temp_c: num(e.water_temp_c),
  }));
  let errors = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('log_entries').upsert(rows.slice(i, i + 500), { onConflict: 'id' });
    if (error) { console.error('[logbook-sync] entries', error.message); errors++; }
  }
  if (errors) return json({ error: 'entries failed' }, 500); // Pi behält den Cursor und versucht es erneut
  if (del.length) await sb.from('log_entries').delete().eq('boat_id', boatId).eq('source', 'manual').in('id', del);

  // ── Rückweg: Pro-App-Zustand ─────────────────────────────────────────────
  let now = new Date().toISOString();
  const { data: open } = await sb.from('log_trips')
    .select('id, started_at, engine_hours_start, total_nm, sail_nm, motor_nm, sail_time_s, motor_time_s, max_sog_kn')
    .eq('boat_id', boatId).is('ended_at', null).order('started_at').limit(1).maybeSingle();
  const since = time(body.since);
  const sent = new Set(rows.map((r: { id: string }) => r.id));
  const { data: notes } = since
    ? await sb.from('log_entries')
      .select('id, created_at, logged_at, lat, lon, cog_deg, sog_kn, wind_speed_kn, wind_dir_deg, apparent_wind_speed_kn, baro_hpa, depth_m, engine_hours, notes, sails')
      .eq('boat_id', boatId).eq('source', 'manual').gt('created_at', since).order('created_at').limit(200)
    : { data: [] };
  const moreNotes = (notes?.length ?? 0) === 200;
  if (moreNotes) now = notes!.at(-1)!.created_at; // Rest beim nächsten Aufruf

  // Ortsnamen/Namen der gesendeten Fahrten zurück (Fahrtenliste der Radar-App)
  const { data: ports } = tripIds.length
    ? await sb.from('log_trips').select('id, name, from_port, to_port, notes').eq('boat_id', boatId).in('id', tripIds)
    : { data: [] };

  return json({
    now, moreNotes, ports: ports ?? [], auto: cfg.auto_trip_enabled !== false, closed,
    open: open && !tripIds.includes(open.id) ? open : null,
    notes: (notes ?? []).filter((n) => !sent.has(n.id)),
  });
});
