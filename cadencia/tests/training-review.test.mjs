import assert from 'node:assert/strict';
import test from 'node:test';
import { possibleActivityDuplicates, shiftTrainingDay, summarizeActivityWeeks } from '../public/training-review.mjs';

const today = '2026-12-07';
const start = `${today}T12:00:00Z`;

test('duplicate review requires similar measured efforts from different origins', () => {
  const input = { startedAt: start, durationSeconds: 2400, distanceMeters: 8000 };
  const activity = { id: 'a', sport: 'run', performedOn: today, input };
  const candidates = [
    activity,
    { ...activity, id: 'b', sourceProvider: 'strava', input: { ...input, startedAt: `${today}T12:00:45Z`, distanceMeters: 8090 } },
    { ...activity, id: 'estimated', sourceProvider: 'polar', input: { ...input, distanceEstimated: true } },
    { ...activity, id: 'same-source' },
    { ...activity, id: 'other-sport', sport: 'bike', sourceProvider: 'polar' },
    { ...activity, id: 'other-time', sourceProvider: 'polar', input: { ...input, startedAt: `${today}T12:02:30Z` } },
  ];
  assert.deepEqual(possibleActivityDuplicates(candidates), [
    { date: today, activityIds: ['a', 'b'] },
    { date: today, activityIds: ['same-source', 'b'] },
  ]);
  assert.deepEqual(possibleActivityDuplicates([activity, { ...activity, id: 'missing-clock', input: { ...input, startedAt: null } }]), []);
});

test('volume comparison ignores duplicate candidates and requires coverage across all four reference weeks', () => {
  const run = (day, minutes) => ({ sport: 'run', performedOn: shiftTrainingDay(today, -day), durationSeconds: minutes * 60 });
  const reference = [7, 11, 14, 18, 21, 25, 28, 34].map(day => run(day, 30));
  const current = [run(0, 40), run(6, 35), { ...run(1, 100), duplicateReview: true }, run(-1, 100)];
  const [review, bike] = summarizeActivityWeeks([...reference, ...current], today);
  assert.deepEqual(review, { sport: 'run', minutes: 75, sessions: 2, reference: 60, elevated: true });
  assert.deepEqual(bike, { sport: 'bike', minutes: 0, sessions: 0, reference: null, elevated: false });
  assert.equal(summarizeActivityWeeks([...reference.slice(0, -1), ...current], today)[0].reference, null);
  assert.equal(summarizeActivityWeeks([...reference, run(0, 110)], today)[0].elevated, false);
});
