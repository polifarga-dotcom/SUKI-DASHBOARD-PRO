-- Log-Menge und Funktionsaufrufe senken (Free-Plan): Fahrtenbuch-Position und VRM-Abfrage alle 10 min.
-- anchor-alarm-check bleibt jede Minute, sensor-alarm-check alle 2 min.
SELECT cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'log-position-check'), schedule := '*/10 * * * *');
SELECT cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'vrm-poll'), schedule := '*/10 * * * *');
