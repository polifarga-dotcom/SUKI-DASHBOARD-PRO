/**
 * anchor-check — Supabase Edge Function
 *
 * Der Pi an Bord (Node-RED) rechnet den Ankeralarm jede Sekunde und meldet Beginn/Ende der Drift
 * über mfd-anchor 'drift_report' (pi_drag, pi_drag_dist_m, pi_drag_lat/lon). Diese Funktion verschickt
 * nur noch die Benachrichtigungen:
 *   1. Keine Drift mehr gemeldet → Alarm beenden, Entwarnung per Telegram/Pushover
 *   2. Drift gemeldet → erste Meldung sofort, dann alle 15 min (≤5×), danach stündlich
 *   Mute: alarm_telegram_muted=true → Pushover läuft weiter, Telegram still
 *
 * Aufruf: von mfd-anchor direkt nach einer Driftmeldung, sonst per pg_cron jede Minute,
 * aber nur solange pi_drag oder alarming gesetzt ist (Bedingung im Cron-Befehl).
 * Fällt der Pi aus, kommen keine Meldungen mehr (bewusst so entschieden, 2026-12-09).
 */
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Module-scope client for the helper functions below (getAppBotToken,
// sendTelegram) which run outside the request handler's own `supabase`
// local. Both point at the same project with the service role key.
const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

// ── Telegram notification ─────────────────────────────────────────────────────
async function sendTelegramRaw(botToken: string, chatIds: string, text: string): Promise<void> {
  const ids = chatIds.split(',').map(s => s.trim()).filter(Boolean);
  for (const chatId of ids) {
    try {
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
      });
    } catch (e) {
      console.error('[anchor-check] Telegram error for chat', chatId, e);
    }
  }
}

// Cached per invocation
let _appBotToken: string | null | undefined = undefined;
async function getAppBotToken(): Promise<string | null> {
  if (_appBotToken !== undefined) return _appBotToken;
  const { data } = await admin.from('system_config').select('value').eq('key', 'telegram_bot_token').single();
  _appBotToken = data?.value ?? null;
  return _appBotToken;
}

async function sendTelegram(
  legacyToken: string | null,
  legacyChatIds: string | null,
  text: string,
  boatId: string
): Promise<void> {
  // Prefer app-wide bot subscribers
  const appToken = await getAppBotToken();
  if (appToken) {
    const { data: subs } = await admin
      .from('telegram_subscribers')
      .select('chat_id')
      .eq('boat_id', boatId);
    if (subs && subs.length > 0) {
      const ids = subs.map((s: any) => s.chat_id).join(',');
      await sendTelegramRaw(appToken, ids, text);
      return;
    }
  }
  // Legacy fallback: per-boat token
  if (legacyToken && legacyChatIds) {
    await sendTelegramRaw(legacyToken, legacyChatIds, text);
  }
}

// ── Pushover notification ─────────────────────────────────────────────────────
async function sendPushover(
  appToken: string | null,
  userKeys: string | null,
  title: string,
  message: string,
  priority = 1,
  tag?: string
): Promise<void> {
  if (!appToken || !userKeys) return;
  const keys = userKeys.split(',').map(s => s.trim()).filter(Boolean);
  for (const userKey of keys) {
    try {
      const body = new URLSearchParams({
        token:    appToken,
        user:     userKey,
        title,
        message,
        priority: String(priority),
      });
      if (priority === 2) {
        body.set('retry',  '60');
        body.set('expire', '3600');
      }
      if (tag) body.set('tags', tag);
      await fetch('https://api.pushover.net/1/messages.json', {
        method: 'POST',
        body,
      });
    } catch (e) {
      console.error('[anchor-check] Pushover error', e);
    }
  }
}

// ── Pushover cancel-by-tag (clears all emergency notifications for that tag) ──
async function cancelPushoverByTag(appToken: string | null, tag: string): Promise<void> {
  if (!appToken) return;
  try {
    await fetch('https://api.pushover.net/1/cancel/bysearch.json', {
      method: 'POST',
      body: new URLSearchParams({ token: appToken, tag }),
    });
  } catch (e) {
    console.error('[anchor-check] Pushover cancel error for tag', tag, e);
  }
}

// ── Main handler ──────────────────────────────────────────────────────────────
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // One query per tick (log-ingestion quota): active watches plus alarms left over from a cleared anchor.
  const { data: rows, error: watchErr } = await supabase
    .from('anchor_config')
    .select('*, boats(name)')
    .or('active.eq.true,alarming.eq.true')
    .not('boat_id', 'is', null);
  const watches = (rows ?? []).filter((w) => w.active);
  const staleAlarms = (rows ?? []).filter((w) => !w.active && w.alarming);

  if (watchErr) {
    console.error('[anchor-check] load error', watchErr.message);
    return json({ error: watchErr.message }, 500);
  }

  // Routine per-tick logging removed (fired every minute regardless of state —
  // was a top driver of this project's log-ingestion quota). Errors/exceptional
  // states below still log; `results` in the response covers routine status.
  const results: { boat: string; status: string; dist_m?: number }[] = [];

  for (const watch of watches) {
    const boatName: string = (watch.boats as { name: string } | null)?.name ?? watch.boat_id ?? 'Unknown';

    // Drift-Zustand meldet der Pi; die Alarmverzögerung hat er bereits abgewartet
    const dragging = !!watch.pi_drag;
    const dist = watch.pi_drag_dist_m ?? 0;
    const gps = { lat: watch.pi_drag_lat as number | null, lon: watch.pi_drag_lon as number | null };

    // Boat-specific Pushover tag — ensures cancel only affects this boat's alarms.
    const pushoverTag = `anchor_${String(watch.boat_id).substring(0, 8)}`;
    const nowMs = Date.now();

    // ── STATE 1: Back in range ────────────────────────────────────────────────
    if (!dragging) {
      if (watch.alarming) {
        await cancelPushoverByTag(watch.pushover_app_token, pushoverTag);

        const msg =
          `✅ <b>Anchor back in range — ${boatName}</b>\n` +
          `Distance: ${Math.round(dist)} m (radius: ${watch.radius_m} m)`;
        await sendTelegram(watch.telegram_token, watch.telegram_chat_ids, msg, watch.boat_id);
        await sendPushover(
          watch.pushover_app_token,
          watch.pushover_user_keys,
          `✅ Anchor back in range — ${boatName}`,
          `Distance: ${Math.round(dist)} m (radius: ${watch.radius_m} m)`,
          0
        );

        await supabase.from('anchor_config').update({
          alarming: false,
          alarm_started_at: null,
          alarm_notify_count: 0,
          alarm_next_notify_at: null,
          alarm_telegram_muted: false,
        }).eq('boat_id', watch.boat_id);

        results.push({ boat: boatName, status: 'alarm_cleared', dist_m: Math.round(dist) });
      } else {
        results.push({ boat: boatName, status: 'ok' });
      }
      continue;
    }

    // ── STATE 2: Dragging — fire or escalate ──────────────────────────────────
    const notifyCount = watch.alarm_notify_count ?? 0;
    const nextNotifyAt = watch.alarm_next_notify_at
      ? new Date(watch.alarm_next_notify_at).getTime()
      : null;

    const shouldNotify =
      notifyCount === 0 ||
      (nextNotifyAt != null && nowMs >= nextNotifyAt);

    if (shouldNotify) {
      const msg =
        `⚓ <b>ANCHOR ALARM — ${boatName}</b>\n` +
        `Distance: <b>${Math.round(dist)} m</b> (radius: ${watch.radius_m} m)\n` +
        (gps.lat != null && gps.lon != null ? `Position: ${gps.lat.toFixed(5)}, ${gps.lon.toFixed(5)}` : '') +
        (notifyCount > 0 ? `\nAlert #${notifyCount + 1}` : '') +
        `\n\nNo access to the app? Reply <b>/mute</b> to this bot to stop repeat Telegram alerts ` +
        `(Pushover keeps firing). <b>/unmute</b> re-enables them.`;

      // Telegram: skip if muted
      if (!watch.alarm_telegram_muted) {
        await sendTelegram(watch.telegram_token, watch.telegram_chat_ids, msg, watch.boat_id);
      }

      // Pushover: always fire (emergency priority with tag for cancel-on-clear)
      await sendPushover(
        watch.pushover_app_token,
        watch.pushover_user_keys,
        `⚓ Anchor Alarm — ${boatName}`,
        `Distance: ${Math.round(dist)} m (radius: ${watch.radius_m} m)` +
          (notifyCount > 0 ? ` · Alert #${notifyCount + 1}` : ''),
        2,
        pushoverTag
      );

      const newCount = notifyCount + 1;
      // Escalation schedule: first 5 alerts every 15 min, then every 60 min
      const nextIntervalMs = newCount <= 5 ? 15 * 60 * 1000 : 60 * 60 * 1000;
      const nextNotify = new Date(nowMs + nextIntervalMs).toISOString();

      await supabase.from('anchor_config').update({
        alarming: true,
        alarm_started_at: watch.alarm_started_at ?? new Date(nowMs).toISOString(),
        alarm_notify_count: newCount,
        alarm_next_notify_at: nextNotify,
      }).eq('boat_id', watch.boat_id);

      results.push({ boat: boatName, status: 'alarm_triggered', dist_m: Math.round(dist) });
    } else {
      // Alarm already active, not yet time for next notification
      results.push({ boat: boatName, status: 'still_alarming', dist_m: Math.round(dist) });
    }
  }

  // ── Cancel lingering alarms for watches that were cleared while alarming ──
  // When a user clears the anchor (active=false) while an alarm is active,
  // anchor-check skips those watches (active=true filter). The Pushover
  // emergency keeps repeating until explicitly cancelled here.
  for (const watch of staleAlarms) {
    const boatName: string = (watch.boats as { name: string } | null)?.name ?? watch.boat_id ?? 'Unknown';
    const pushoverTag = `anchor_${String(watch.boat_id).substring(0, 8)}`;

    console.log(`[anchor-check] cancelling stale alarm for ${boatName} (anchor cleared while alarming)`);

    await cancelPushoverByTag(watch.pushover_app_token, pushoverTag);

    const msg = `✅ <b>Anchor alarm cancelled — ${boatName}</b>\nAnchor watch was cleared.`;
    await sendTelegram(watch.telegram_token, watch.telegram_chat_ids, msg, watch.boat_id);

    await supabase.from('anchor_config').update({
      alarming: false,
      alarm_started_at: null,
      alarm_notify_count: 0,
      alarm_next_notify_at: null,
      alarm_telegram_muted: false,
    }).eq('boat_id', watch.boat_id);

    results.push({ boat: boatName, status: 'stale_alarm_cancelled' });
  }

  return json({ checked: results.length, results });
});
