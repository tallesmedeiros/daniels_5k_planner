-- Keep existing activity snapshots and running CS intact.
ALTER TABLE assessments DROP CONSTRAINT assessments_metric_check;
ALTER TABLE assessments ADD CONSTRAINT assessments_metric_check
  CHECK (metric IN ('VDOT','FTP','CP','CS','LTP','LTHR','CSS'));
ALTER TABLE activities DROP CONSTRAINT activities_sport_check;
ALTER TABLE activities ADD CONSTRAINT activities_sport_check
  CHECK (sport IN ('run','bike','swim','strength','other'));
