-- Shelly Cloud nicht mehr genutzt (seit 20261217000001: lokal über den Pi)
ALTER TABLE public.anchor_config DROP COLUMN IF EXISTS shelly_cloud_server, DROP COLUMN IF EXISTS shelly_cloud_auth_key;
