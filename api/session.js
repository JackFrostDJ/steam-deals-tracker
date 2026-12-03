// GET    /api/session                       → who is signed in
// POST   /api/session {username, password}  → sign in
// DELETE /api/session                       → sign out

import config from '../tracker.config.js';
import { route, send, readBody } from './_lib/http.js';
import { findUser, verifyPassword, makeSessionCookie, clearSessionCookie } from './_lib/auth.js';
import { redis } from './_lib/redis.js';

const publicUser = (u) => ({ id: u.id, name: u.name, country: u.country, color: u.color });
const people = () => config.users.map(publicUser);

export default route(async (req, res, user) => {
  if (req.method === 'GET') {
    return send(res, 200, { user: user ? publicUser(user) : null, people: user ? people() : [] });
  }

  if (req.method === 'DELETE') {
    return send(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
  }

  if (req.method === 'POST') {
    const ip = String(req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
    const failKey = `login:fail:${ip}`;
    const fails = Number(await redis('GET', failKey).catch(() => 0)) || 0;
    if (fails >= 10) return send(res, 429, { error: 'Too many attempts. Try again in 15 minutes.' });

    const { username, password } = await readBody(req);
    const candidate = findUser(username);
    const ok = candidate && verifyPassword(password, process.env[candidate.passwordEnv]);
    if (!ok) {
      await redis('INCR', failKey).then(() => redis('EXPIRE', failKey, '900')).catch(() => {});
      return send(res, 401, { error: 'Wrong username or password' });
    }
    await redis('DEL', failKey).catch(() => {});
    return send(res, 200, { user: publicUser(candidate), people: people() }, { 'Set-Cookie': makeSessionCookie(candidate.id) });
  }

  send(res, 405, { error: 'Method not allowed' });
}, { auth: false });
