CREATE TABLE athlete_readiness (
  athlete_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  checked_on DATE NOT NULL,
  sleep_quality SMALLINT NOT NULL CHECK (sleep_quality BETWEEN 1 AND 5),
  fatigue SMALLINT NOT NULL CHECK (fatigue BETWEEN 1 AND 5),
  discomfort SMALLINT NOT NULL CHECK (discomfort BETWEEN 0 AND 10),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (athlete_id, checked_on)
);

CREATE TABLE athlete_readiness_sharing (
  athlete_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  coach_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (athlete_id <> coach_id)
);
