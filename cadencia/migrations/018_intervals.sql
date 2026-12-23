-- intervals.icu: the athlete's own history of load and wellness, read-only.
-- Kept apart from `activities`: these rows are reference history computed by
-- intervals.icu with the athlete's settings there, not Cadencia TSS records.
CREATE TABLE intervals_connections (
  athlete_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  external_athlete_id TEXT UNIQUE,
  auth_kind TEXT CHECK (auth_kind IS NULL OR auth_kind IN ('oauth','api_key')),
  credential TEXT,
  status TEXT NOT NULL CHECK (status IN ('connected','disconnected','reauthorize')),
  generation INTEGER NOT NULL DEFAULT 1,
  share_with_coach BOOLEAN NOT NULL DEFAULT FALSE,
  connected_at TIMESTAMPTZ,
  history_from DATE,
  history_to DATE,
  last_sync_at TIMESTAMPTZ,
  last_error TEXT
);

CREATE TABLE intervals_oauth_states (
  state_hash TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  share_with_coach BOOLEAN NOT NULL DEFAULT FALSE,
  history_months SMALLINT NOT NULL,
  processing BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX intervals_states_expiry_idx ON intervals_oauth_states(expires_at);

-- One row per local day, as intervals.icu reports it. NULL means "not reported".
CREATE TABLE intervals_wellness (
  athlete_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  ctl DOUBLE PRECISION, atl DOUBLE PRECISION, ramp_rate DOUBLE PRECISION, ctl_load DOUBLE PRECISION, atl_load DOUBLE PRECISION,
  resting_hr DOUBLE PRECISION, hrv DOUBLE PRECISION, hrv_sdnn DOUBLE PRECISION,
  sleep_secs DOUBLE PRECISION, sleep_score DOUBLE PRECISION, sleep_quality DOUBLE PRECISION, avg_sleeping_hr DOUBLE PRECISION,
  readiness DOUBLE PRECISION, soreness DOUBLE PRECISION, fatigue DOUBLE PRECISION, stress DOUBLE PRECISION, mood DOUBLE PRECISION, motivation DOUBLE PRECISION,
  spo2 DOUBLE PRECISION, weight DOUBLE PRECISION, vo2max DOUBLE PRECISION,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (athlete_id, day)
);

CREATE TABLE intervals_activities (
  athlete_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  performed_on DATE NOT NULL,
  started_at TEXT,
  type TEXT,
  name TEXT,
  moving_time INTEGER,
  elapsed_time INTEGER,
  distance DOUBLE PRECISION,
  training_load DOUBLE PRECISION,
  intensity DOUBLE PRECISION,
  average_hr DOUBLE PRECISION,
  trimp DOUBLE PRECISION,
  session_rpe DOUBLE PRECISION,
  origin TEXT,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (athlete_id, external_id)
);
CREATE INDEX intervals_activities_day_idx ON intervals_activities(athlete_id, performed_on);
