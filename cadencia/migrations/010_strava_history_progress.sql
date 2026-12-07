ALTER TABLE strava_jobs ADD COLUMN history_job_id TEXT REFERENCES strava_jobs(id) ON DELETE SET NULL;
ALTER TABLE strava_jobs ADD COLUMN outcome TEXT CHECK (outcome IS NULL OR outcome IN ('imported','updated','existing','filtered','removed','unavailable'));

-- Earlier workers embedded the batch UUID after the 17-character history prefix.
UPDATE strava_jobs SET history_job_id=substring(dedupe_key,18,36) WHERE id IN (
  SELECT activity.id FROM strava_jobs AS activity
  JOIN strava_jobs AS history ON history.id=substring(activity.dedupe_key,18,36)
    AND history.kind='history' AND history.athlete_id=activity.athlete_id AND history.generation=activity.generation
  WHERE activity.kind='activity' AND activity.dedupe_key LIKE 'history-activity:%'
);

-- A desconexão anterior removia o payload, mas a chave ainda continha o ID remoto.
UPDATE strava_jobs SET dedupe_key='cancelled:' || id,history_job_id=NULL
WHERE kind='activity' AND status='cancelled' AND payload='{}'::jsonb AND dedupe_key LIKE 'history-activity:%';

CREATE INDEX strava_jobs_history_progress_idx ON strava_jobs(athlete_id,history_job_id);
