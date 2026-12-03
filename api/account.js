// Account settings for the signed-in user. Every change is for yourself only.
//
// PATCH /api/account {name?, color?, country?}                 → profile basics
// POST  /api/account {action:'username', username, currentPassword}
// POST  /api/account {action:'password', currentPassword, newPassword}  (signs out other devices)
// POST  /api/account {action:'avatar', dataUrl}                 → set picture (256px JPEG/PNG/WebP)
// POST  /api/account {action:'avatar', dataUrl: null}           → remove picture
// POST  /api/account {action:'signout-others'}
// POST  /api/account {action:'steam', profile}                  → link Steam (profile URL or SteamID); null unlinks
// POST  /api/account {action:'alerts', discordWebhook?, onLows?} → alert settings (webhook null removes it)
// POST  /api/account {action:'test-alert'}                      → send a test message to your webhook

import { route, send, readBody } from './_lib/http.js';
import {
  allUsers, updateProfile, selfUser, verifyPassword, hashPassword, makeSessionCookie,
  tooManyAttempts, recordFailure, clearFailures, COUNTRIES,
} from './_lib/auth.js';
import { saveAvatar, deleteAvatar } from './_lib/avatar.js';
import { resolveSteamId, ownedGames, steamApiEnabled } from './_lib/steam.js';
import { sendDiscord, WEBHOOK_PATTERN } from './_lib/alerts.js';

const USERNAME = /^[a-z0-9][a-z0-9_.-]{2,23}$/;
const COLOR = /^#[0-9a-f]{6}$/i;

const bad = (res, error) => send(res, 400, { error });

async function checkCurrentPassword(res, user, password) {
  const key = `pw:${user.id}`;
  if (await tooManyAttempts(key, 8)) { send(res, 429, { error: 'Too many wrong passwords. Try again in 15 minutes.' }); return false; }
  if (!verifyPassword(password, user.passwordHash)) {
    await recordFailure(key);
    send(res, 403, { error: 'Current password is wrong' });
    return false;
  }
  await clearFailures(key);
  return true;
}

export default route(async (req, res, user) => {
  if (req.method === 'PATCH') {
    const body = await readBody(req);
    const changes = {};
    if (body.name !== undefined) {
      const name = String(body.name).trim().replace(/\s+/g, ' ');
      if (name.length < 1 || name.length > 40) return bad(res, 'Display name must be 1–40 characters');
      changes.name = name;
    }
    if (body.color !== undefined) {
      if (!COLOR.test(String(body.color))) return bad(res, 'Pick a colour like #F5B544');
      changes.color = String(body.color).toUpperCase();
    }
    if (body.country !== undefined) {
      if (!COUNTRIES[body.country]) return bad(res, 'Unsupported country');
      changes.country = body.country;
    }
    if (!Object.keys(changes).length) return bad(res, 'Nothing to change');
    const updated = await updateProfile(user.id, changes);
    return send(res, 200, { user: selfUser(updated) });
  }

  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  const body = await readBody(req);

  switch (body.action) {
    case 'username': {
      const username = String(body.username || '').trim().toLowerCase();
      if (!USERNAME.test(username)) return bad(res, 'Username: 3–24 characters, lowercase letters, numbers, . _ -');
      if (!(await checkCurrentPassword(res, user, body.currentPassword))) return;
      const taken = (await allUsers()).some((u) => u.id !== user.id && (u.username === username || u.id === username));
      if (taken) return send(res, 409, { error: 'That username is taken' });
      const updated = await updateProfile(user.id, { username });
      return send(res, 200, { user: selfUser(updated) });
    }

    case 'password': {
      const next = String(body.newPassword || '');
      if (next.length < 10 || next.length > 200) return bad(res, 'New password must be at least 10 characters');
      if (!(await checkCurrentPassword(res, user, body.currentPassword))) return;
      const updated = await updateProfile(user.id, { passwordHash: hashPassword(next), sessionVersion: user.sessionVersion + 1 });
      // Keep this device signed in; every other device's cookie is now invalid.
      return send(res, 200, { user: selfUser(updated) }, { 'Set-Cookie': makeSessionCookie(updated) });
    }

    case 'avatar': {
      if (body.dataUrl === null) {
        await deleteAvatar(user.id);
        return send(res, 200, { user: selfUser(await updateProfile(user.id, { avatarVersion: 0 })) });
      }
      const version = await saveAvatar(user.id, body.dataUrl); // throws 400 on anything that isn't a small real image
      return send(res, 200, { user: selfUser(await updateProfile(user.id, { avatarVersion: version })) });
    }

    case 'signout-others': {
      const updated = await updateProfile(user.id, { sessionVersion: user.sessionVersion + 1 });
      return send(res, 200, { ok: true }, { 'Set-Cookie': makeSessionCookie(updated) });
    }

    case 'steam': {
      if (body.profile === null) return send(res, 200, { user: selfUser(await updateProfile(user.id, { steamId: null })) });
      const steamId = await resolveSteamId(body.profile);
      const taken = (await allUsers()).some((u) => u.id !== user.id && u.steamId === steamId);
      if (taken) return send(res, 409, { error: 'That Steam account is linked to someone else' });
      const updated = await updateProfile(user.id, { steamId });
      let library = null;
      if (steamApiEnabled()) {
        const owned = await ownedGames(steamId, { fresh: true });
        library = owned ? { visible: owned.visible, count: owned.appids.length } : null;
      }
      return send(res, 200, { user: selfUser(updated), library, steamApi: steamApiEnabled() });
    }

    case 'alerts': {
      const changes = {};
      if ('discordWebhook' in body) {
        const hook = body.discordWebhook === null ? null : String(body.discordWebhook).trim();
        if (hook && !WEBHOOK_PATTERN.test(hook)) return bad(res, 'Paste a Discord webhook link (https://discord.com/api/webhooks/…)');
        changes.discordWebhook = hook || null;
      }
      if ('onLows' in body) changes.alertOnLows = Boolean(body.onLows);
      if (!Object.keys(changes).length) return bad(res, 'Nothing to change');
      return send(res, 200, { user: selfUser(await updateProfile(user.id, changes)) });
    }

    case 'test-alert': {
      if (!user.discordWebhook) return bad(res, 'Add a Discord webhook first');
      await sendDiscord(user.discordWebhook, `✅ Test from Deal Watchlist: alerts for ${user.name} will arrive here.`);
      return send(res, 200, { ok: true });
    }

    default:
      return bad(res, 'Unknown action');
  }
});

