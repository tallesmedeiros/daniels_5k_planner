-- Additive v2 upgrade; migration 001 remains immutable.
ALTER TABLE users DROP CONSTRAINT users_check;
ALTER TABLE users ADD CONSTRAINT users_role_link_check CHECK (role = 'athlete' OR coach_id IS NULL);
ALTER TABLE users ADD COLUMN coaching_preference TEXT NOT NULL DEFAULT 'solo' CHECK (coaching_preference IN ('solo', 'coach'));
ALTER TABLE users ADD COLUMN profile JSONB NOT NULL DEFAULT '{}';
ALTER TABLE plans ADD COLUMN published_loads JSONB;
CREATE TABLE connection_codes (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  coach_id TEXT NOT NULL REFERENCES users(id),
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  used_by TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX connection_codes_email_idx ON connection_codes(email);
CREATE INDEX connection_codes_coach_idx ON connection_codes(coach_id);
CREATE TABLE assessments (
  id TEXT PRIMARY KEY,
  record_order BIGSERIAL NOT NULL UNIQUE,
  athlete_id TEXT NOT NULL REFERENCES users(id),
  recorded_by TEXT NOT NULL REFERENCES users(id),
  metric TEXT NOT NULL CHECK (metric IN ('VDOT','FTP','CP','CS')),
  value DOUBLE PRECISION NOT NULL CHECK (value > 0),
  unit TEXT NOT NULL,
  method TEXT NOT NULL,
  assessed_at DATE NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  input JSONB NOT NULL,
  details JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX assessments_athlete_idx ON assessments(athlete_id,assessed_at,record_order);
CREATE TABLE personal_sessions (
  id TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES users(id),
  owner_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  levels JSONB NOT NULL,
  session JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX personal_sessions_athlete_idx ON personal_sessions(athlete_id);
