// Settings shared by everyone on the tracker (one Redis key).
import { getJSON, setJSON } from './redis.js';

const KEY = 'settings:global';
const DEFAULTS = {
  // Remote Play Together streams the game to the other person, who needs a controller
  // (you can't both use one keyboard). Off until you say you have one.
  controllerAvailable: false,
};

export async function getSettings() {
  return { ...DEFAULTS, ...((await getJSON(KEY)) || {}) };
}

export async function updateSettings(changes) {
  const next = { ...(await getSettings()), ...changes };
  await setJSON(KEY, next);
  return next;
}
