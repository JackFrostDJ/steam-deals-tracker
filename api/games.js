// GET    /api/games                     → games this user can see (shared + their private ones),
//                                         priced for their country
// POST   /api/games {id, private?}      → add a game (private defaults to false)
// PATCH  /api/games {key, private}      → make one of your games private or shared again
// PATCH  /api/games {key, notes: string}                → shared note (private games: just yours)
// PATCH  /api/games {key, target: number|null}         → your alert price for this game, in your currency
// PATCH  /api/games {key, play: {requirement?, owners?}} → playability: 'each'|'friendspass'|'remoteplay'|'free'|null (auto), owner ids
// DELETE /api/games {keys:[]}           → remove one or many games you can see

import config from '../tracker.config.js';
import { route, send, readBody } from './_lib/http.js';
import { listVisible, enrich, getInfo, saveEntry, removeKeys, countEntries, keyFor, ID_PATTERN } from './_lib/games.js';
import { allUsers } from './_lib/auth.js';
import { REQUIREMENTS } from './_lib/play.js';
import { getSettings } from './_lib/settings.js';

const validKey = (k) => typeof k === 'string' && k.length <= 120;

export default route(async (req, res, user) => {
  if (req.method === 'GET') {
    const [users, settings] = await Promise.all([allUsers(), getSettings()]);
    const games = await enrich(await listVisible(user), user, users, settings);
    return send(res, 200, { games, country: user.country, settings });
  }

  if (req.method === 'POST') {
    const body = await readBody(req);
    const id = String(body.id);
    const isPrivate = body.private === true;
    if (!ID_PATTERN.test(id)) return send(res, 400, { error: 'Unknown game id' });
    const visible = await listVisible(user);
    if (visible.some((e) => e.id === id)) return send(res, 409, { error: 'Already on your list' });
    if ((await countEntries()) >= config.maxGames) return send(res, 400, { error: `List is full (${config.maxGames} games)` });
    const info = await getInfo(id);
    if (!info?.id) return send(res, 404, { error: 'Game not found on IsThereAnyDeal' });
    await saveEntry({ id: info.id, slug: info.slug, title: info.title, addedBy: user.id, addedAt: new Date().toISOString(), private: isPrivate });
    return send(res, 201, { ok: true });
  }

  if (req.method === 'PATCH') {
    const body = await readBody(req);
    if (body.play !== undefined) return patchPlay(res, user, body);
    if (body.notes !== undefined) return patchNotes(res, user, body);
    if (body.target !== undefined) return patchTarget(res, user, body);
    const { key, private: makePrivate } = body;
    if (!validKey(key) || typeof makePrivate !== 'boolean') return send(res, 400, { error: 'Send key and private: true/false' });
    const visible = await listVisible(user);
    const entry = visible.find((e) => e.key === key);
    if (!entry) return send(res, 404, { error: 'Game not found' });
    if (entry.addedBy !== user.id) return send(res, 403, { error: 'Only the person who added a game can change its privacy' });
    if (Boolean(entry.private) === makePrivate) return send(res, 200, { ok: true, key });
    const moved = { ...entry, private: makePrivate };
    await saveEntry(moved);
    await removeKeys([entry.key]);
    return send(res, 200, { ok: true, key: keyFor(moved) });
  }

  if (req.method === 'DELETE') {
    const { keys } = await readBody(req);
    if (!Array.isArray(keys) || keys.length === 0 || keys.length > config.maxGames || !keys.every(validKey)) {
      return send(res, 400, { error: 'Send keys: [...] to remove' });
    }
    // Only remove games this user can actually see; someone else's private games are untouchable.
    const allowed = new Set((await listVisible(user)).map((e) => e.key));
    const removed = await removeKeys(keys.filter((k) => allowed.has(k)));
    return send(res, 200, { removed });
  }

  send(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, POST, PATCH, DELETE' });
});

// Anyone who can see a game can mark ownership and the requirement (it's a shared fact).
async function patchPlay(res, user, { key, play }) {
  if (!validKey(key) || !play || typeof play !== 'object') return send(res, 400, { error: 'Send key and play: {...}' });
  const entry = (await listVisible(user)).find((e) => e.key === key);
  if (!entry) return send(res, 404, { error: 'Game not found' });
  const next = { ...(entry.play || {}) };
  if ('requirement' in play) {
    if (play.requirement !== null && !REQUIREMENTS.includes(play.requirement)) return send(res, 400, { error: 'Unknown requirement' });
    next.requirement = play.requirement;
  }
  if ('owners' in play) {
    const ids = new Set(config.users.map((u) => u.id));
    if (!Array.isArray(play.owners) || !play.owners.every((o) => ids.has(o))) return send(res, 400, { error: 'Unknown owner' });
    if (entry.private && play.owners.some((o) => o !== entry.addedBy)) return send(res, 400, { error: 'Private games only have one player' });
    next.owners = [...new Set(play.owners)];
  }
  await saveEntry({ ...entry, play: next });
  return send(res, 200, { ok: true });
}

async function findVisible(res, user, key) {
  if (!validKey(key)) { send(res, 400, { error: 'Missing key' }); return null; }
  const entry = (await listVisible(user)).find((e) => e.key === key);
  if (!entry) send(res, 404, { error: 'Game not found' });
  return entry;
}

async function patchNotes(res, user, { key, notes }) {
  const text = String(notes ?? '').replace(/\r\n/g, '\n').trim();
  if (text.length > 1000) return send(res, 400, { error: 'Notes can be up to 1000 characters' });
  const entry = await findVisible(res, user, key);
  if (!entry) return;
  await saveEntry({ ...entry, notes: text ? { text, by: user.id, at: new Date().toISOString() } : null });
  return send(res, 200, { ok: true });
}

async function patchTarget(res, user, { key, target }) {
  if (target !== null && !(typeof target === 'number' && Number.isFinite(target) && target >= 0 && target < 100000)) {
    return send(res, 400, { error: 'Target must be a price, or empty to remove it' });
  }
  const entry = await findVisible(res, user, key);
  if (!entry) return;
  const targets = { ...(entry.targets || {}) };
  if (target === null) delete targets[user.id]; else targets[user.id] = Math.round(target * 100) / 100;
  await saveEntry({ ...entry, targets });
  return send(res, 200, { ok: true });
}
