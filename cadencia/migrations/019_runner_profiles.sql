-- Runner profile: the athlete's own account of limitations (sensitive health
-- data under LGPD art. 11), the optional AI suggestion made with specific
-- consent, the category confirmed by the coach and the coach's calibration of
-- the planning heuristics. Kept out of users.profile so that profile reads,
-- plan snapshots and exports never carry this text by accident.
CREATE TABLE runner_profiles (
  athlete_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  narrative TEXT NOT NULL DEFAULT '',
  narrative_updated_at TIMESTAMPTZ,
  llm_consent_at TIMESTAMPTZ,
  llm_consent_version TEXT,
  suggestion JSONB,
  suggestion_error TEXT,
  category TEXT CHECK (category IS NULL OR category IN (
    'beginner_unrestricted','beginner_restricted','intermediate_unrestricted','intermediate_restricted',
    'advanced_unrestricted','advanced_restricted','medical_clearance')),
  restrictions JSONB NOT NULL DEFAULT '[]',
  confirmed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  confirmed_narrative_hash TEXT,
  calibration JSONB NOT NULL DEFAULT '{}',
  calibrated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  calibrated_at TIMESTAMPTZ
);
