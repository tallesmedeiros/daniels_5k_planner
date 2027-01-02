/**
 * Maps intervals.icu records to Cadencia rows. A value outside its plausible
 * physiological or technical range becomes NULL ("not reported"); it is never
 * clamped, so a bad sensor reading cannot pass for a real one.
 */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EXTERNAL_ID = /^[A-Za-z0-9_-]{1,64}$/;

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const inRange = (value, min, max) => (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null);
const integer = (value, min, max) => {
  const number = inRange(value, min, max);
  return number === null ? null : Math.round(number);
};
const label = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

export function validIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

/** Wellness fields: [intervals.icu name, column, min, max]. */
export const WELLNESS_FIELDS = [
  ['ctl', 'ctl', 0, 1000],
  ['atl', 'atl', 0, 2000],
  ['rampRate', 'ramp_rate', -500, 500],
  ['ctlLoad', 'ctl_load', 0, 5000],
  ['atlLoad', 'atl_load', 0, 5000],
  ['restingHR', 'resting_hr', 20, 250],
  ['hrv', 'hrv', 1, 500],
  ['hrvSDNN', 'hrv_sdnn', 1, 1000],
  ['sleepSecs', 'sleep_secs', 0, 86400],
  ['sleepScore', 'sleep_score', 0, 100],
  ['sleepQuality', 'sleep_quality', 1, 4],
  ['avgSleepingHR', 'avg_sleeping_hr', 20, 250],
  ['readiness', 'readiness', 0, 100],
  ['soreness', 'soreness', 1, 4],
  ['fatigue', 'fatigue', 1, 4],
  ['stress', 'stress', 1, 4],
  ['mood', 'mood', 1, 4],
  ['motivation', 'motivation', 1, 4],
  ['spO2', 'spo2', 50, 100],
  ['weight', 'weight', 20, 400],
  ['vo2max', 'vo2max', 10, 100],
  ['steps', 'steps', 0, 200000],
];
export const WELLNESS_COLUMNS = WELLNESS_FIELDS.map(([, column]) => column);

/** A day with no reported value is dropped: it carries no information. */
export function wellnessRow(record, { from, to } = {}) {
  if (!object(record) || !validIsoDate(record.id)) return null;
  if ((from && record.id < from) || (to && record.id > to)) return null;
  const row = { day: record.id };
  let reported = false;
  for (const [field, column, min, max] of WELLNESS_FIELDS) {
    row[column] = inRange(record[field], min, max);
    reported ||= row[column] !== null;
  }
  return reported ? row : null;
}

/**
 * An activity row keeps only summary fields. Activities that intervals.icu
 * received from Strava may come back without them through the API: they are
 * kept with their date so the day is not mistaken for a rest day.
 */
export function activityRow(record, { from, to } = {}) {
  if (!object(record)) return null;
  const id = typeof record.id === 'number' && Number.isSafeInteger(record.id) ? String(record.id) : record.id;
  if (typeof id !== 'string' || !EXTERNAL_ID.test(id)) return null;
  const start = typeof record.start_date_local === 'string' ? record.start_date_local : '';
  const day = start.slice(0, 10);
  if (!validIsoDate(day) || (from && day < from) || (to && day > to)) return null;
  return {
    external_id: id,
    performed_on: day,
    started_at: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?/.test(start) ? start.slice(0, 19) : null,
    type: label(record.type, 64),
    name: label(record.name, 200),
    moving_time: integer(record.moving_time, 0, 172800),
    elapsed_time: integer(record.elapsed_time, 0, 172800),
    distance: inRange(record.distance, 0, 2_000_000),
    training_load: inRange(record.icu_training_load, 0, 5000),
    intensity: inRange(record.icu_intensity, 0, 500),
    average_hr: inRange(record.average_heartrate, 20, 250),
    max_hr: inRange(record.max_heartrate, 20, 250),
    elevation_gain: inRange(record.total_elevation_gain, 0, 20000),
    calories: inRange(record.calories, 0, 30000),
    trimp: inRange(record.trimp, 0, 5000),
    session_rpe: inRange(record.session_rpe, 0, 100000),
    origin: label(record.source, 32),
  };
}

export function mapHistory({ wellness = [], activities = [] }, window = {}) {
  const days = new Map(), items = new Map();
  for (const record of wellness) {
    const row = wellnessRow(record, window);
    if (row) days.set(row.day, row);
  }
  for (const record of activities) {
    const row = activityRow(record, window);
    if (row) items.set(row.external_id, row);
  }
  return {
    wellness: [...days.values()],
    activities: [...items.values()],
    skipped: wellness.length - days.size + activities.length - items.size,
  };
}

/**
 * Sport settings: the thresholds the athlete keeps in intervals.icu, one entry
 * per group of activity types. Shown as reference next to the Cadencia
 * assessments; they never replace an assessment on their own.
 */
const SPORT_GROUPS = [
  ['run', /run|walk|hike/i],
  ['bike', /ride|cycl|bike/i],
  ['swim', /swim/i],
];
export function mapSportSettings(list) {
  if (!Array.isArray(list)) return [];
  const result = [];
  for (const item of list.slice(0, 50)) {
    if (!object(item)) continue;
    const types = Array.isArray(item.types) ? item.types.filter(type => typeof type === 'string' && /^[A-Za-z]{2,40}$/.test(type)).slice(0, 20) : [];
    const sport = SPORT_GROUPS.find(([, pattern]) => types.some(type => pattern.test(type)))?.[0] ?? 'other';
    const speed = inRange(item.threshold_pace, 0.3, 12); // m/s
    const entry = {
      sport, types,
      ftp: integer(item.ftp, 1, 2000),
      lthr: integer(item.lthr, 40, 230),
      maxHr: integer(item.max_hr, 60, 250),
      thresholdPace: speed === null ? null : Math.round(1000 / speed), // s/km
    };
    if (entry.ftp !== null || entry.lthr !== null || entry.maxHr !== null || entry.thresholdPace !== null) result.push(entry);
  }
  return result;
}
