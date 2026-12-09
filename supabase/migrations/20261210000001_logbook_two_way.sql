-- Ein Logbuch für Pro- und Radar-App (Zwei-Wege-Abgleich mit dem Pi über logbook-sync):
--  * updated_at je Zeile (Trigger) → der Pi holt nur Geändertes; bei Konflikten gewinnt die neuere Änderung
--  * log_deleted merkt Löschungen (auch aus der Pro-App), damit der Pi sie nachzieht
--  * kind = Art des Eintrags: p Trackpunkt, h Stundeneintrag, e Ereignis, n Notiz
--  * Logbuch-Felder wie in üblichen Logbuch-Apps: Skipper/Crew je Fahrt, Seegang (Douglas 0–9) und Verfasser je Eintrag

ALTER TABLE public.log_trips
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS skipper    text,
  ADD COLUMN IF NOT EXISTS crew       text;

ALTER TABLE public.log_entries
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS kind       text CHECK (kind IN ('p','h','e','n')),
  ADD COLUMN IF NOT EXISTS sea_state  smallint CHECK (sea_state BETWEEN 0 AND 9),
  ADD COLUMN IF NOT EXISTS author     text;

-- Bestand: Änderungszeit = Anlage, Art aus Quelle/Text; erster Eintrag je Fahrt-Stunde = Stundeneintrag
UPDATE public.log_trips   SET updated_at = COALESCE(created_at, started_at);
UPDATE public.log_entries SET updated_at = COALESCE(created_at, logged_at),
  kind = CASE WHEN source = 'manual' THEN 'n' WHEN notes IS NOT NULL THEN 'e' ELSE 'p' END
  WHERE kind IS NULL;
UPDATE public.log_entries e SET kind = 'h'
  FROM (SELECT DISTINCT ON (trip_id, date_trunc('hour', logged_at)) id
        FROM public.log_entries WHERE trip_id IS NOT NULL AND kind = 'p'
        ORDER BY trip_id, date_trunc('hour', logged_at), logged_at) f
  WHERE e.id = f.id;

CREATE OR REPLACE FUNCTION public.log_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS log_trips_touch ON public.log_trips;
CREATE TRIGGER log_trips_touch BEFORE UPDATE ON public.log_trips FOR EACH ROW EXECUTE FUNCTION public.log_touch();
DROP TRIGGER IF EXISTS log_entries_touch ON public.log_entries;
CREATE TRIGGER log_entries_touch BEFORE UPDATE ON public.log_entries FOR EACH ROW EXECUTE FUNCTION public.log_touch();

CREATE INDEX IF NOT EXISTS log_trips_updated_idx   ON public.log_trips(boat_id, updated_at);
CREATE INDEX IF NOT EXISTS log_entries_updated_idx ON public.log_entries(boat_id, updated_at);

CREATE TABLE IF NOT EXISTS public.log_deleted (
  id         uuid PRIMARY KEY,
  boat_id    uuid NOT NULL REFERENCES public.boats(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('trip','entry')),
  deleted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS log_deleted_boat_idx ON public.log_deleted(boat_id, deleted_at);
ALTER TABLE public.log_deleted ENABLE ROW LEVEL SECURITY; -- nur Service-Role (logbook-sync)

CREATE OR REPLACE FUNCTION public.log_tombstone() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_TABLE_NAME = 'log_trips' THEN
    INSERT INTO log_deleted(id, boat_id, kind) VALUES (OLD.id, OLD.boat_id, 'trip') ON CONFLICT (id) DO UPDATE SET deleted_at = now();
  ELSE
    INSERT INTO log_deleted(id, boat_id, kind) VALUES (OLD.id, OLD.boat_id, 'entry') ON CONFLICT (id) DO UPDATE SET deleted_at = now();
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS log_trips_tombstone ON public.log_trips;
CREATE TRIGGER log_trips_tombstone AFTER DELETE ON public.log_trips FOR EACH ROW EXECUTE FUNCTION public.log_tombstone();
DROP TRIGGER IF EXISTS log_entries_tombstone ON public.log_entries;
CREATE TRIGGER log_entries_tombstone AFTER DELETE ON public.log_entries FOR EACH ROW EXECUTE FUNCTION public.log_tombstone();

-- Löschmerker nach 90 Tagen aufräumen (der Pi gleicht mindestens alle 30 min ab, offline selten länger)
SELECT cron.schedule('log-deleted-cleanup', '15 3 * * *', $$DELETE FROM public.log_deleted WHERE deleted_at < now() - interval '90 days'$$);
