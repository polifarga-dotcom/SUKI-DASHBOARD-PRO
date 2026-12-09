/**
 * logbook-sync — Zwei-Wege-Abgleich des Logbuchs zwischen Pi (chart-proxy) und Supabase (log_trips / log_entries).
 * Supabase ist die eine Datenquelle für Pro- und Radar-App; der Pi zeichnet auf und hält eine Offline-Kopie.
 *
 * POST { api_key, trips, edits, entries, changed, delete: { entries, trips }, since }
 *   trips   = Fahrten des Recorders (Statistik, Start/Ende; Ortsnamen sucht diese Funktion)
 *   edits   = auf dem Pi geänderte Fahrten { id, u (ms), name, from_port, to_port, skipper, crew, notes }
 *   entries = neue Einträge des Recorders – nur anlegen, nie überschreiben (Wiederholen ist harmlos)
 *   changed = auf dem Pi geänderte Einträge mit u (ms) – die neuere Änderung gewinnt
 *   delete  = auf dem Pi gelöschte Einträge / Fahrten
 * → { now, more, auto, closed, open, trips, entries, deleted: { entries, trips } }
 *   trips/entries/deleted = alles, was sich seit `since` in Supabase geändert hat (auch in der Pro-App), seitenweise (more)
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
  const ids = (v: unknown, n: number) => (Array.isArray(v) ? v : []).filter((id: unknown) => typeof id === 'string' && UUID.test(id)).slice(0, n) as string[];
  const delEntries = ids(body.delete?.entries, 500), delTrips = ids(body.delete?.trips, 50);
  const edits = Array.isArray(body.edits) ? body.edits.slice(0, 50) : [];
  const changed = Array.isArray(body.changed) ? body.changed.slice(0, 500) : [];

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

  // auf dem Pi bearbeitete Fahrten (Name, Häfen, Skipper, Crew, Notizen): die neuere Änderung gewinnt
  for (const ed of edits) {
    if (typeof ed?.id !== 'string' || !UUID.test(ed.id)) continue;
    const { data: c } = await sb.from('log_trips').select('updated_at').eq('id', ed.id).eq('boat_id', boatId).maybeSingle();
    if (!c || Date.parse(c.updated_at) > (num(ed.u) ?? 0)) continue;
    await sb.from('log_trips').update({
      name: str(ed.name, 200), from_port: str(ed.from_port, 200), to_port: str(ed.to_port, 200),
      skipper: str(ed.skipper, 200), crew: str(ed.crew, 1000), notes: str(ed.notes, 4000),
    }).eq('id', ed.id).eq('boat_id', boatId);
  }

  // ── Einträge ─────────────────────────────────────────────────────────────
  const entryTrips = [...new Set(entries.map((e: { trip_id?: unknown }) => e?.trip_id).filter((id: unknown) => typeof id === 'string'))] as string[];
  const { data: own } = entryTrips.length
    ? await sb.from('log_trips').select('id').eq('boat_id', boatId).in('id', entryTrips)
    : { data: [] };
  const ownTrips = new Set((own ?? []).map((t) => t.id));
  // deno-lint-ignore no-explicit-any
  const toRow = (e: any) => ({
    id: e.id, boat_id: boatId, trip_id: ownTrips.has(e.trip_id) ? e.trip_id : null, logged_at: e.logged_at,
    kind: ['p', 'h', 'e', 'n'].includes(e.kind) ? e.kind : null,
    lat: num(e.lat), lon: num(e.lon), cog_deg: num(e.cog_deg), sog_kn: num(e.sog_kn),
    wind_speed_kn: num(e.wind_speed_kn), wind_dir_deg: num(e.wind_dir_deg), apparent_wind_speed_kn: num(e.apparent_wind_speed_kn),
    baro_hpa: num(e.baro_hpa), depth_m: num(e.depth_m), engine_hours: num(e.engine_hours), engine_on: e.engine_on === true,
    distance_nm: num(e.distance_nm), source: e.source === 'manual' ? 'manual' : 'auto', notes: str(e.notes, 2000),
    apparent_wind_angle_deg: num(e.apparent_wind_angle_deg), batt_soc: num(e.batt_soc), engine_rpm: num(e.engine_rpm) != null ? Math.round(e.engine_rpm) : null,
    engine_temp_c: num(e.engine_temp_c), air_temp_c: num(e.air_temp_c), water_temp_c: num(e.water_temp_c),
    wave_height_m: num(e.wave_height_m), wave_period_s: num(e.wave_period_s), sails: str(e.sails), author: str(e.author, 80),
    sea_state: num(e.sea_state) != null && e.sea_state >= 0 && e.sea_state <= 9 ? Math.round(e.sea_state) : null,
  });
  const valid = (e: { id?: unknown; logged_at?: unknown }) => typeof e?.id === 'string' && UUID.test(e.id) && time(e.logged_at);
  const rows = entries.filter(valid).map(toRow);
  const sentIds = new Set<string>([...rows.map((r: { id: string }) => r.id), ...changed.map((e: { id?: string }) => String(e?.id))]);
  for (let i = 0; i < rows.length; i += 500) {
    // nur anlegen: ein erneut gesendeter Recorder-Eintrag überschreibt nie eine Änderung aus der Pro-App
    const { error } = await sb.from('log_entries').upsert(rows.slice(i, i + 500), { onConflict: 'id', ignoreDuplicates: true });
    if (error) { console.error('[logbook-sync] entries', error.message); return json({ error: 'entries failed' }, 500); }
  }
  // auf dem Pi geänderte Einträge: die neuere Änderung gewinnt (updated_at in Supabase vs. u vom Pi)
  const ch = changed.filter(valid);
  if (ch.length) {
    const { data: cur } = await sb.from('log_entries').select('id, boat_id, updated_at').in('id', ch.map((e: { id: string }) => e.id));
    const curBy = new Map((cur ?? []).map((r) => [r.id, r]));
    for (const e of ch) {
      const c = curBy.get(e.id);
      if (c && c.boat_id !== boatId) continue;
      if (c && Date.parse(c.updated_at) > (num(e.u) ?? 0)) continue; // in der Pro-App neuer geändert
      const { error } = await sb.from('log_entries').upsert(toRow(e), { onConflict: 'id' });
      if (error) { console.error('[logbook-sync] changed', error.message); return json({ error: 'entries failed' }, 500); }
    }
  }
  if (delEntries.length) await sb.from('log_entries').delete().eq('boat_id', boatId).in('id', delEntries);
  if (delTrips.length) await sb.from('log_trips').delete().eq('boat_id', boatId).in('id', delTrips);

  // ── Rückweg: alles Geänderte seit `since` (60 s Überlappung, Übernehmen ist idempotent) ─────────────
  const { data: open } = await sb.from('log_trips')
    .select('id, started_at, engine_hours_start, total_nm, sail_nm, motor_nm, sail_time_s, motor_time_s, max_sog_kn')
    .eq('boat_id', boatId).is('ended_at', null).order('started_at').limit(1).maybeSingle();
  const since = time(body.since);
  let now = new Date().toISOString(), more = false;
  let downTrips: unknown[] = [], downEntries: { updated_at: string }[] = [];
  const deleted = { entries: [] as string[], trips: [] as string[] };
  if (since) {
    const from = new Date(Date.parse(since) - 60_000).toISOString();
    const PAGE = 1000;
    const [t, e, d] = await Promise.all([
      sb.from('log_trips').select('*').eq('boat_id', boatId).gt('updated_at', from).order('updated_at').limit(200),
      sb.from('log_entries').select('*').eq('boat_id', boatId).gt('updated_at', from).order('updated_at').limit(PAGE),
      sb.from('log_deleted').select('id, kind').eq('boat_id', boatId).gt('deleted_at', from).order('deleted_at').limit(20000) // shortcut: >20000 Löschungen zwischen zwei Abgleichen gehen verloren, dann seitenweise holen,
    ]);
    downTrips = t.data ?? [];
    downEntries = e.data ?? [];
    for (const x of d.data ?? []) deleted[x.kind === 'trip' ? 'trips' : 'entries'].push(x.id);
    if (downEntries.length === PAGE) { more = true; now = downEntries.at(-1)!.updated_at; } // Rest beim nächsten Aufruf
  }

  return json({
    now, more, auto: cfg.auto_trip_enabled !== false, closed,
    open: open && !tripIds.includes(open.id) ? open : null,
    // eigene, gerade gesendete Einträge nicht zurückschicken
    trips: downTrips, entries: downEntries.filter((x) => !sentIds.has((x as unknown as { id: string }).id)), deleted,
  });
});
