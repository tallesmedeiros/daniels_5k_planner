CREATE TABLE plan_library_batches (
  athlete_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  request_digest TEXT NOT NULL,
  saved JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (athlete_id, owner_id, batch_id)
);

CREATE INDEX plan_library_batches_plan_idx ON plan_library_batches(plan_id);
CREATE INDEX personal_sessions_page_idx ON personal_sessions(athlete_id,id);
