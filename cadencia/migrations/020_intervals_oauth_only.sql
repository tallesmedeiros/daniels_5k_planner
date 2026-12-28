-- intervals.icu: Cadencia is a multi-user app and connects only through OAuth.
-- Records the scopes each athlete granted, the thresholds read from the
-- athlete's sport settings, and a per-day request count, since an OAuth app
-- may make about 100 requests per user per day.
ALTER TABLE intervals_connections ADD COLUMN scopes TEXT;
ALTER TABLE intervals_connections ADD COLUMN sport_settings JSONB;
ALTER TABLE intervals_connections ADD COLUMN settings_synced_at TIMESTAMPTZ;
ALTER TABLE intervals_connections ADD COLUMN api_day DATE;
ALTER TABLE intervals_connections ADD COLUMN api_calls INTEGER NOT NULL DEFAULT 0;

-- Connections made with a personal API key stop working: the key is erased
-- and the athlete is asked to connect again through intervals.icu. The
-- imported history stays until they reconnect or disconnect.
UPDATE intervals_connections
   SET status = 'reauthorize', credential = NULL,
       last_error = 'A conexão por chave pessoal foi desativada. Conecte novamente pelo intervals.icu para autorizar o Cadencia.'
 WHERE auth_kind = 'api_key' AND status = 'connected';
