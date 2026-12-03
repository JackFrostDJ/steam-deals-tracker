// GET /api/cron — run once a day by Vercel Cron (see vercel.json).
// Refreshes every game's prices for each person's country and their Steam libraries
// (so the site loads fast from cache), then sends price alerts.
// Vercel sends "Authorization: Bearer <CRON_SECRET>" automatically when CRON_SECRET is set.

import crypto from 'node:crypto';
import { route, send } from './_lib/http.js';
import { allUsers } from './_lib/auth.js';
import { getSettings } from './_lib/settings.js';
import { allEntries, getPrices } from './_lib/games.js';
import { ownedGames } from './_lib/steam.js';
import { runAlertsFor } from './_lib/alerts.js';

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw Object.assign(new Error('CRON_SECRET is not set in Vercel'), { status: 500, setup: true });
  const given = Buffer.from(String(req.headers.authorization || ''));
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

export default route(async (req, res) => {
  if (!authorized(req)) return send(res, 401, { error: 'Unauthorized' });
  const started = Date.now();
  const [users, settings, entries] = await Promise.all([allUsers(), getSettings(), allEntries()]);
  const ids = [...new Set(entries.map((e) => e.id))];
  const countries = [...new Set(users.map((u) => u.country))];

  await Promise.all(countries.map((c) => (ids.length ? getPrices(ids, c, { fresh: true }) : null)));
  await Promise.all(users.filter((u) => u.steamId).map((u) => ownedGames(u.steamId, { fresh: true }).catch(() => null)));

  const alerts = [];
  for (const u of users) {
    try { alerts.push(await runAlertsFor(u, users, settings)); }
    catch (e) { alerts.push({ user: u.id, error: e.message }); }
  }
  send(res, 200, { ok: true, games: ids.length, countries, alerts, ms: Date.now() - started });
}, { auth: false });
