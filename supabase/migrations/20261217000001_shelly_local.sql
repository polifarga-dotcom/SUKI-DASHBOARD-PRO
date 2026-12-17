-- Shelly über den Pi (chart-proxy) im Bord-LAN statt Shelly Cloud
ALTER TABLE public.anchor_config ADD COLUMN IF NOT EXISTS shelly_local_url text;
