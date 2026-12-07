CREATE TABLE athlete_training_zone_profiles (
  id TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sport TEXT NOT NULL CHECK (sport IN ('run', 'bike', 'general')),
  basis TEXT NOT NULL CHECK (basis IN ('hr', 'lthr', 'pace', 'ltp', 'cs', 'vdot', 'power', 'ftp', 'cp', 'rpe')),
  reference JSONB,
  zones JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (athlete_id, sport, name)
);
