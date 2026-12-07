ALTER TABLE users ADD COLUMN professional_required BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE coach_professionals (
  coach_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','changes_requested','verified')),
  region TEXT NOT NULL,
  registration TEXT NOT NULL,
  verified_registration TEXT UNIQUE,
  city TEXT NOT NULL,
  specialties JSONB NOT NULL,
  remote BOOLEAN NOT NULL,
  curriculum TEXT NOT NULL,
  listed BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  cref_evidence JSONB,
  verified_at TIMESTAMPTZ,
  reviewed_by TEXT REFERENCES users(id),
  review_note TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX coach_professionals_directory_idx ON coach_professionals(status,listed,region);

CREATE TABLE coach_credentials (
  id TEXT PRIMARY KEY,
  coach_id TEXT NOT NULL REFERENCES coach_professionals(coach_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('diploma','certificate')),
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 6),
  title TEXT NOT NULL,
  media_type TEXT NOT NULL,
  contents BYTEA NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','reviewed','not_verified')),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(coach_id,slot),
  CHECK ((kind='diploma' AND slot=0) OR (kind='certificate' AND slot>0))
);
CREATE INDEX coach_credentials_coach_idx ON coach_credentials(coach_id);

CREATE TABLE coach_directory_requests (
  id TEXT PRIMARY KEY,
  coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  athlete_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','cancelled')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  responded_at TIMESTAMPTZ,
  UNIQUE(coach_id,athlete_id)
);
CREATE INDEX coach_directory_requests_coach_idx ON coach_directory_requests(coach_id,status);
CREATE INDEX coach_directory_requests_athlete_idx ON coach_directory_requests(athlete_id,status);
