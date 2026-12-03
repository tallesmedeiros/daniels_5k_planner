-- Preserve every published prescription before recording execution or feedback.
CREATE TABLE plan_publications (
  plan_id TEXT NOT NULL REFERENCES plans(id),
  version INTEGER NOT NULL CHECK (version >= 1),
  document JSONB NOT NULL,
  loads JSONB,
  prescriptions JSONB,
  published_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (plan_id, version)
);
-- The app freezes the legacy catalog prescriptions once on its first startup.
INSERT INTO plan_publications(plan_id,version,document,loads,published_at)
SELECT id,COALESCE(published_version,version),published_document,published_loads,updated_at
FROM plans WHERE published_document IS NOT NULL;

CREATE TABLE session_executions (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  publication_version INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('unreported','completed','partial','substituted','not_done')),
  reason TEXT NOT NULL DEFAULT '',
  feedback JSONB,
  feedback_by TEXT REFERENCES users(id),
  feedback_at TIMESTAMPTZ,
  recorded_by TEXT NOT NULL REFERENCES users(id),
  updated_by TEXT NOT NULL REFERENCES users(id),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (plan_id,publication_version,session_id),
  FOREIGN KEY (plan_id,publication_version) REFERENCES plan_publications(plan_id,version)
);

-- An activity has one logical prescription owner, even across publications.
CREATE TABLE activity_assignments (
  activity_id TEXT PRIMARY KEY REFERENCES activities(id),
  plan_id TEXT NOT NULL REFERENCES plans(id),
  session_id TEXT NOT NULL
);
CREATE TABLE execution_activities (
  execution_id TEXT NOT NULL REFERENCES session_executions(id),
  activity_id TEXT NOT NULL REFERENCES activities(id),
  PRIMARY KEY (execution_id,activity_id)
);
CREATE INDEX execution_activities_activity_idx ON execution_activities(activity_id);

CREATE TABLE session_comments (
  id TEXT PRIMARY KEY,
  record_order BIGSERIAL NOT NULL UNIQUE,
  plan_id TEXT NOT NULL,
  publication_version INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  author_id TEXT NOT NULL REFERENCES users(id),
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL CHECK (author_role IN ('athlete','coach')),
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (plan_id,publication_version) REFERENCES plan_publications(plan_id,version)
);
CREATE INDEX session_comments_session_idx ON session_comments(plan_id,publication_version,session_id,created_at);
