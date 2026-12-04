-- Automatic association is separate from the athlete's explicit execution report.
CREATE TABLE automatic_activity_matches (
  activity_id TEXT NOT NULL REFERENCES activities(id),
  plan_id TEXT NOT NULL,
  publication_version INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (activity_id,plan_id,publication_version,session_id),
  FOREIGN KEY (plan_id,publication_version) REFERENCES plan_publications(plan_id,version)
);
CREATE INDEX automatic_matches_session_idx ON automatic_activity_matches(plan_id,publication_version,session_id);
CREATE TABLE session_analyses (
  plan_id TEXT NOT NULL,
  publication_version INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  result JSONB NOT NULL,
  analyzed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (plan_id,publication_version,session_id),
  FOREIGN KEY (plan_id,publication_version) REFERENCES plan_publications(plan_id,version)
);
