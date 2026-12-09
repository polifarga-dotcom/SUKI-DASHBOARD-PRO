-- Ankeralarm: der Pi (Node-RED) rechnet die Drift und meldet Beginn/Ende über mfd-anchor 'drift_report'.
-- anchor-check verschickt nur noch Telegram/Pushover und läuft per Cron nur, solange Drift gemeldet oder Alarm aktiv ist.
ALTER TABLE public.anchor_config
  ADD COLUMN IF NOT EXISTS pi_drag boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS pi_drag_dist_m real,
  ADD COLUMN IF NOT EXISTS pi_drag_lat double precision,
  ADD COLUMN IF NOT EXISTS pi_drag_lon double precision,
  ADD COLUMN IF NOT EXISTS pi_drag_at timestamptz;

SELECT cron.alter_job(
  job_id := (SELECT jobid FROM cron.job WHERE jobname = 'anchor-alarm-check'),
  command := $cmd$
  SELECT net.http_post(
    url     := 'https://lzvwhzzscsjeivtviyjm.supabase.co/functions/v1/anchor-check',
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || (
                   SELECT decrypted_secret
                   FROM vault.decrypted_secrets
                   WHERE name = 'cron_secret'
                   LIMIT 1
                 )
               ),
    body    := '{}'::jsonb
  )
  WHERE EXISTS (SELECT 1 FROM public.anchor_config WHERE (pi_drag AND active) OR alarming);
  $cmd$
);
