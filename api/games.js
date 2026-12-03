// GET    /api/games                     → games this user can see (shared + their private ones),
//                                         priced for their country
// POST   /api/games {id, private?}      → add a game (private defaults to false)
// PATCH  /api/games {key, private}      → make one of your games private or shared again
// DELETE /api/games {keys:[]}           → remove one or many games you can see

import config from '../tracker.config.js';
import { route, send, readBody } from './_lib/http.js';
import { listVisible, enrich, getInfo, saveEntry, removeKeys, countEntries, keyFor, ID_PATTERN } from './_lib/games.js';

const validKey = (k) => typeof k === 'string' && k.length <= 120;

export default route(async (req, res, user) => {
  if (req.method === 'GET') {
    const games = await enrich(await listVisible(user), user.country);
    return send(res, 200, { games, country: user.country });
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
    const { key, private: makePrivate } = await readBody(req);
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
