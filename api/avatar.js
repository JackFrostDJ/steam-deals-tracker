// GET /api/avatar?u=<userId>&v=<version> → that person's profile picture (signed-in users only).
// The version in the URL changes when the picture does, so it can be cached for a long time.

import config from '../tracker.config.js';
import { route, send } from './_lib/http.js';
import { loadAvatar } from './_lib/avatar.js';

export default route(async (req, res) => {
  const id = new URL(req.url, 'http://x').searchParams.get('u');
  if (!config.users.some((u) => u.id === id)) return send(res, 404, { error: 'No such user' });
  const img = await loadAvatar(id);
  if (!img) return send(res, 404, { error: 'No picture' });
  res.statusCode = 200;
  res.setHeader('Content-Type', img.type);
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.end(img.bytes);
});
