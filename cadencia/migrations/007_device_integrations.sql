-- Trusted imported provenance; user-submitted JSON cannot change these columns.
ALTER TABLE activities DROP CONSTRAINT activities_source_provider_check;
ALTER TABLE activities ADD CONSTRAINT activities_source_provider_check CHECK (source_provider IS NULL OR source_provider IN ('strava','polar','garmin'));
ALTER TABLE activities ADD COLUMN source_private BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE import_preferences (
  athlete_id TEXT PRIMARY KEY REFERENCES users(id),
  version INTEGER NOT NULL DEFAULT 1,
  document JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE integration_devices (
  athlete_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL CHECK (provider IN ('strava','polar','garmin')),
  device_id TEXT NOT NULL,
  name TEXT NOT NULL,
  last_seen TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (athlete_id,provider,device_id)
);
CREATE TABLE device_connections (
  athlete_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL CHECK (provider IN ('polar','garmin')),
  external_user_id TEXT,
  access_token TEXT,
  refresh_token TEXT,
  expires_at TIMESTAMPTZ,
  connected_at TIMESTAMPTZ,
  generation INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('connected','disconnected','reauthorize')),
  share_with_coach BOOLEAN NOT NULL DEFAULT FALSE,
  last_sync_at TIMESTAMPTZ,
  last_error TEXT,
  PRIMARY KEY (athlete_id,provider),
  UNIQUE (provider,external_user_id)
);
CREATE TABLE device_oauth_states (
  state_hash TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL CHECK (provider IN ('polar','garmin')),
  session_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  processing BOOLEAN NOT NULL DEFAULT FALSE,
  share_with_coach BOOLEAN NOT NULL DEFAULT FALSE,
  code_verifier TEXT
);
CREATE INDEX device_states_expiry_idx ON device_oauth_states(expires_at);
CREATE TABLE device_jobs (
  id TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL CHECK (provider IN ('polar','garmin')),
  kind TEXT NOT NULL CHECK (kind IN ('activity','reconcile','revoke')),
  dedupe_key TEXT NOT NULL UNIQUE,
  payload JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','running','completed','failed','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  run_after TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_error TEXT,
  generation INTEGER NOT NULL
);
CREATE INDEX device_jobs_pending_idx ON device_jobs(status,run_after);
CREATE INDEX device_jobs_athlete_idx ON device_jobs(athlete_id,provider,created_at);
CREATE TABLE device_imports (
  athlete_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL CHECK (provider IN ('polar','garmin')),
  external_id TEXT NOT NULL,
  activity_id TEXT UNIQUE REFERENCES activities(id),
  status TEXT NOT NULL CHECK (status IN ('imported','filtered','deleted')),
  reason TEXT,
  PRIMARY KEY (athlete_id,provider,external_id)
);
CREATE TABLE device_api_state (
  provider TEXT PRIMARY KEY CHECK (provider IN ('polar','garmin')),
  blocked_until TIMESTAMPTZ
);
