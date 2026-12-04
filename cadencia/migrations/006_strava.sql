-- Provider provenance is trusted server metadata, independent from uploaded JSON.
ALTER TABLE activities ADD COLUMN source_provider TEXT;
ALTER TABLE activities ADD CONSTRAINT activities_source_provider_check CHECK (source_provider IS NULL OR source_provider='strava');
ALTER TABLE activities ADD COLUMN external_id TEXT;
CREATE INDEX activities_source_idx ON activities(athlete_id,source_provider);

CREATE TABLE strava_connections (
  athlete_id TEXT PRIMARY KEY REFERENCES users(id),
  strava_athlete_id TEXT NOT NULL UNIQUE,
  access_token TEXT,
  refresh_token TEXT,
  expires_at TIMESTAMPTZ,
  scope TEXT NOT NULL,
  connected_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  generation INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('connected','disconnected','reauthorize')),
  last_sync_at TIMESTAMPTZ,
  last_error TEXT
);
CREATE TABLE strava_oauth_states (
  state_hash TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES users(id),
  session_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  history_months INTEGER NOT NULL DEFAULT 0 CHECK (history_months IN (0,1,2,3,6)),
  processing BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX strava_states_expiry_idx ON strava_oauth_states(expires_at);
CREATE TABLE strava_jobs (
  id TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('activity','history','revoke')),
  dedupe_key TEXT NOT NULL UNIQUE,
  payload JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','running','completed','failed','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  run_after TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_error TEXT,
  processed INTEGER NOT NULL DEFAULT 0,
  generation INTEGER NOT NULL
);
CREATE INDEX strava_jobs_pending_idx ON strava_jobs(status,run_after);
CREATE INDEX strava_jobs_athlete_idx ON strava_jobs(athlete_id,created_at);
CREATE TABLE strava_imports (
  athlete_id TEXT NOT NULL REFERENCES users(id),
  strava_activity_id TEXT NOT NULL,
  activity_id TEXT UNIQUE REFERENCES activities(id),
  last_event_time BIGINT NOT NULL DEFAULT 0,
  deleted BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (athlete_id,strava_activity_id)
);
CREATE TABLE strava_api_state (
  id TEXT PRIMARY KEY,
  blocked_until TIMESTAMPTZ
);
