-- intervals.icu v1: PKCE, background sync, webhooks and retained history.
--
-- * OAuth attempts keep the PKCE verifier (encrypted) and the redirect URI
--   used on the authorize URL, so the code exchange can repeat both.
-- * Imports run as jobs (initial import, webhook-triggered windows, daily
--   fallback polling), leased and retried like the other integrations.
-- * Webhook deliveries are recorded by a hash of their identity only (no
--   payload), so a repeated delivery is recognised and ignored.
-- * Disconnecting no longer deletes the imported history: removing it is a
--   separate, explicit action of the athlete.

ALTER TABLE intervals_connections ADD COLUMN athlete_name TEXT;
ALTER TABLE intervals_connections ADD COLUMN disconnected_at TIMESTAMPTZ;
ALTER TABLE intervals_connections ADD COLUMN last_error_code TEXT;

ALTER TABLE intervals_oauth_states ADD COLUMN code_verifier TEXT;
ALTER TABLE intervals_oauth_states ADD COLUMN redirect_uri TEXT;

ALTER TABLE intervals_activities ADD COLUMN elevation_gain DOUBLE PRECISION;
ALTER TABLE intervals_activities ADD COLUMN max_hr DOUBLE PRECISION;
ALTER TABLE intervals_activities ADD COLUMN calories DOUBLE PRECISION;
ALTER TABLE intervals_wellness ADD COLUMN steps DOUBLE PRECISION;

CREATE TABLE intervals_jobs (
  id TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('initial','webhook','poll')),
  dedupe_key TEXT NOT NULL UNIQUE,
  payload JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK (status IN ('pending','running','completed','failed','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  run_after TIMESTAMPTZ NOT NULL,
  locked_until TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX intervals_jobs_due_idx ON intervals_jobs(status, run_after);
CREATE INDEX intervals_jobs_athlete_idx ON intervals_jobs(athlete_id, status);

CREATE TABLE intervals_webhook_events (
  event_key TEXT PRIMARY KEY,
  athlete_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  outcome TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX intervals_webhook_events_age_idx ON intervals_webhook_events(received_at);
