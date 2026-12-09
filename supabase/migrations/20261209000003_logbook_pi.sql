-- Logbuch zeichnet der Pi auf (Edge Function logbook-sync). logbook_pi_at = letzter Abgleich vom Pi.
-- log-position lässt solche Boote aus; der Cron ruft log-position nur noch auf, wenn ein Boot ohne Pi
-- (oder mit seit 24 h stummem Pi) Auto-Fahrt an hat oder eine offene Fahrt besitzt.
ALTER TABLE public.anchor_config ADD COLUMN IF NOT EXISTS logbook_pi_at timestamptz;

SELECT cron.alter_job(
  job_id  := (SELECT jobid FROM cron.job WHERE jobname = 'log-position-check'),
  command := $cmd$
  SELECT net.http_post(
    url     := 'https://lzvwhzzscsjeivtviyjm.supabase.co/functions/v1/log-position',
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || (
                   SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret' LIMIT 1
                 )
               ),
    body    := '{}'::jsonb
  )
  WHERE EXISTS (
    SELECT 1 FROM public.anchor_config ac
    WHERE ac.boat_id IS NOT NULL
      AND (ac.logbook_pi_at IS NULL OR ac.logbook_pi_at < now() - interval '24 hours')
      AND (ac.auto_trip_enabled OR EXISTS (SELECT 1 FROM public.log_trips t WHERE t.boat_id = ac.boat_id AND t.ended_at IS NULL))
  );
  $cmd$
);
