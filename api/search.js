// GET /api/search?q=title → IsThereAnyDeal search results with thumbnails.

import config from '../tracker.config.js';
import { route, send } from './_lib/http.js';
import { cached } from './_lib/redis.js';
import { searchGames } from './_lib/itad.js';
import { pickThumbnail } from './_lib/deals.js';
import { listVisible } from './_lib/games.js';

export default route(async (req, res, user) => {
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  const q = String(new URL(req.url, 'http://x').searchParams.get('q') || '').trim().slice(0, 80);
  if (q.length < 2) return send(res, 200, { results: [] });

  const [raw, tracked] = await Promise.all([
    cached(`cache:search:${q.toLowerCase()}`, config.cacheSeconds.search, () => searchGames(q)),
    listVisible(user),
  ]);
  const have = new Set(tracked.map((t) => t.id));
  const results = (Array.isArray(raw) ? raw : [])
    .filter((g) => g && g.id && !g.mature)
    .map((g) => ({ id: g.id, title: g.title, type: g.type, thumbnail: pickThumbnail(g.assets), tracked: have.has(g.id) }));
  send(res, 200, { results });
});
