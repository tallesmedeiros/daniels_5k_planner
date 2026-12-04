-- Assessment appointments are independent of plans, so deleting a plan never erases tests.
CREATE TABLE fitness_tests (
  id TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES users(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  protocol_id TEXT NOT NULL,
  scheduled_on DATE NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
  assessment_id TEXT REFERENCES assessments(id),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((status = 'completed' AND assessment_id IS NOT NULL) OR (status <> 'completed' AND assessment_id IS NULL))
);
CREATE INDEX fitness_tests_athlete_day_idx ON fitness_tests(athlete_id,scheduled_on);
