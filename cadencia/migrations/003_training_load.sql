-- Training Stress Score activities are separate from prescribed sessions.
-- Preserve previously published load snapshots and the released migrations.
ALTER TABLE assessments DROP CONSTRAINT assessments_metric_check;
ALTER TABLE assessments ADD CONSTRAINT assessments_metric_check CHECK (metric IN ('VDOT','FTP','CP','CS','LTP','LTHR'));
CREATE TABLE activities (
  id TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL REFERENCES users(id),
  recorded_by TEXT NOT NULL REFERENCES users(id),
  updated_by TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  performed_on DATE NOT NULL,
  sport TEXT NOT NULL CHECK (sport IN ('run','bike','strength','other')),
  input JSONB NOT NULL,
  load JSONB NOT NULL,
  thresholds JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ
);
CREATE INDEX activities_athlete_date_idx ON activities(athlete_id,performed_on);
CREATE INDEX assessments_metric_date_idx ON assessments(athlete_id,metric,assessed_at,record_order);
