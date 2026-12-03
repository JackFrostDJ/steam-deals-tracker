// GET    /api/games          → the shared list, priced for the signed-in user's country
// POST   /api/games {id}     → add a game (IsThereAnyDeal id from /api/search)
// DELETE /api/games {ids:[]} → remove one or many games

import config from '../tracker.config.js';
import { route, send, readBody } from './_lib/http.js';
import { listEntries, enrich, getInfo, saveEntry, removeEntries, countEntries, hasEntry, ID_PATTERN } from './_lib/games.js';

export default route(async (req, res, user) => {
  if (req.method === 'GET') {
    const games = await enrich(await listEntries(), user.country);
    return send(res, 200, { games, country: user.country });
  }

  if (req.method === 'POST') {
    const { id } = await readBody(req);
    if (!ID_PATTERN.test(String(id))) return send(res, 400, { error: 'Unknown game id' });
    if (await hasEntry(id)) return send(res, 409, { error: 'Already on the list' });
    if ((await countEntries()) >= config.maxGames) return send(res, 400, { error: `List is full (${config.maxGames} games)` });
    const info = await getInfo(id);
    if (!info?.id) return send(res, 404, { error: 'Game not found on IsThereAnyDeal' });
    await saveEntry({ id: info.id, slug: info.slug, title: info.title, addedBy: user.id, addedAt: new Date().toISOString() });
    return send(res, 201, { ok: true });
  }

  if (req.method === 'DELETE') {
    const { ids } = await readBody(req);
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > config.maxGames || !ids.every((x) => ID_PATTERN.test(String(x)))) {
      return send(res, 400, { error: 'Send ids: [...] to remove' });
    }
    const removed = await removeEntries(ids);
    return send(res, 200, { removed });
  }

  send(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, POST, DELETE' });
});
