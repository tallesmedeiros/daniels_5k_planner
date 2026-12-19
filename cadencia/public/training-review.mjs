const dayMilliseconds = 86400000;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const dayTime = date => Date.parse(`${date}T12:00:00Z`);
export const shiftTrainingDay = (date, offset) => new Date(dayTime(date) + offset * dayMilliseconds).toISOString().slice(0, 10);

const minutes = activity => (activity.durationSeconds ?? activity.input?.durationSeconds) / 60;
const sportOf = activity => activity.sport ?? activity.input?.sport;
const sourceOf = activity => activity.sourceProvider || activity.input?.source?.format || 'cadencia';

// Different records may describe the same effort. These pairs require review;
// no record is merged or deleted based on similar measurements.
export function possibleActivityDuplicates(activities) {
  const candidates = activities.filter(activity => ['run', 'bike', 'swim'].includes(sportOf(activity))).map(activity => ({
    id: activity.id, date: activity.performedOn, sport: sportOf(activity), source: sourceOf(activity),
    start: Date.parse(activity.input?.startedAt), seconds: activity.input?.durationSeconds,
    distance: activity.input?.distanceMeters, distanceEstimated: activity.input?.distanceEstimated,
  })).filter(item => finite(item.start) && item.seconds > 0 && item.distance > 0 && !item.distanceEstimated);
  candidates.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const pairs = [];
  for (const [index, activity] of candidates.entries()) {
    for (let i = index + 1; i < candidates.length; i++) {
      const other = candidates[i];
      if (other.start - activity.start > 90000) break;
      if (activity.sport !== other.sport || activity.date !== other.date || activity.source === other.source) continue;
      const similarTime = Math.abs(activity.seconds - other.seconds) <= Math.max(30, Math.min(activity.seconds, other.seconds) * .04);
      const similarDistance = Math.abs(activity.distance - other.distance) <= Math.max(100, Math.min(activity.distance, other.distance) * .03);
      if (similarTime && similarDistance) pairs.push({ date: activity.date, activityIds: [activity.id, other.id] });
    }
  }
  return pairs;
}

// Only dates actually represented by usable records inform this comparison.
// The product threshold is a review cue, not a readiness or injury score.
export function summarizeActivityWeeks(activities, through) {
  const end = dayTime(through);
  if (!finite(end)) return [];
  return ['run', 'bike', 'swim'].map(sport => {
    const weeks = Array.from({ length: 5 }, () => ({ minutes: 0, sessions: 0 }));
    for (const activity of activities) {
      const day = dayTime(activity.performedOn), duration = minutes(activity);
      if (sportOf(activity) !== sport || !finite(day) || day > end || !finite(duration) || duration <= 0 || activity.duplicateReview) continue;
      const week = weeks[Math.floor((end - day) / (7 * dayMilliseconds))];
      if (!week) continue;
      week.minutes += duration;
      week.sessions++;
    }
    const [current, ...previous] = weeks;
    const reference = previous.every(week => week.sessions >= 2) ? previous.reduce((sum, week) => sum + week.minutes, 0) / previous.length : null;
    return { sport, ...current, reference, elevated: current.sessions >= 2 && reference !== null && current.minutes > reference * 1.2 };
  });
}
