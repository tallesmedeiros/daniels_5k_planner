import { fetchAthleteLibrary } from './plan-library-ui.mjs';
import { withStandardZones } from './standard-zones.mjs';

/** Return a complete snapshot only for the latest request and its initiating account. */
export function createAthleteContextLoader({ api, getActorId }) {
  let generation = 0;

  async function load(athleteId) {
    const actorId = getActorId();
    const ticket = ++generation;
    const current = () => ticket === generation && actorId === getActorId();
    if (!actorId || !athleteId) return null;

    const base = `/api/athletes/${encodeURIComponent(athleteId)}`;
    try {
      const [profile, catalog, tests, zones] = await Promise.all([
        api(`${base}/profile`),
        fetchAthleteLibrary(api, athleteId),
        api(`${base}/fitness-tests`),
        api(`${base}/training-zones`),
      ]);
      if (!current()) return null;
      // Calculated zones (Daniels, Coggan, heart rate) come first in the editor's zone picker.
      return { athleteId, actorId, profile, catalog, tests: tests.tests, zones: withStandardZones(zones) };
    } catch (error) {
      if (!current()) return null;
      throw error;
    }
  }

  return { load, invalidate: () => { generation++; } };
}
