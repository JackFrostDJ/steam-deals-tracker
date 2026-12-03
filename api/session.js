// GET    /api/session                       → who is signed in (+ everyone's public profile)
// POST   /api/session {username, password}  → sign in
// DELETE /api/session                       → sign out

import { route, send, readBody } from './_lib/http.js';
import {
  findByUsername, verifyPassword, makeSessionCookie, clearSessionCookie, publicUser, selfUser, allUsers,
  tooManyAttempts, recordFailure, clearFailures, COUNTRIES,
} from './_lib/auth.js';

const people = async () => (await allUsers()).map(publicUser);
const countries = Object.entries(COUNTRIES).map(([code, c]) => ({ code, ...c }));

export default route(async (req, res, user) => {
  if (req.method === 'GET') {
    return send(res, 200, user ? { user: selfUser(user), people: await people(), countries, steamApi: Boolean(process.env.STEAM_API_KEY) } : { user: null });
  }

  if (req.method === 'DELETE') {
    return send(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
  }

  if (req.method === 'POST') {
    const ip = String(req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
    if (await tooManyAttempts(`login:${ip}`)) return send(res, 429, { error: 'Too many attempts. Try again in 15 minutes.' });
    const { username, password } = await readBody(req);
    const candidate = await findByUsername(username);
    const ok = candidate && verifyPassword(password, candidate.passwordHash);
    if (!ok) {
      await recordFailure(`login:${ip}`);
      return send(res, 401, { error: 'Wrong username or password' });
    }
    await clearFailures(`login:${ip}`);
    return send(res, 200, { user: selfUser(candidate), people: await people(), countries, steamApi: Boolean(process.env.STEAM_API_KEY) }, { 'Set-Cookie': makeSessionCookie(candidate) });
  }

  send(res, 405, { error: 'Method not allowed' });
}, { auth: false });
