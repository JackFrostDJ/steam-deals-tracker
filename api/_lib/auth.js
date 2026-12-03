// Accounts without a user database:
// - tracker.config.js lists who exists (fixed internal id, defaults).
// - Redis key `user:<id>` holds anything the person changed in Account settings
//   (username, display name, colour, country, password hash, session version).
// - Until someone sets a password in the app, their PASSWORD_HASH_<NAME> env var is used.
// Sessions are HMAC-signed cookies carrying the user id and a session version;
// bumping the version (password change, "sign out other devices") kills old cookies.

import crypto from 'node:crypto';
import config from '../../tracker.config.js';
import { redis, getJSON, setJSON } from './redis.js';

const COOKIE = 'sdt_session';
export const SetupError = class extends Error { constructor(m) { super(m); this.status = 500; this.setup = true; } };

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new SetupError('SESSION_SECRET is missing or shorter than 32 characters');
  return s;
}
const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sign = (data) => b64url(crypto.createHmac('sha256', secret()).update(data).digest());

// ---------- countries / currencies ----------
export const COUNTRIES = {
  AU: { name: 'Australia', currency: 'AUD' }, CA: { name: 'Canada', currency: 'CAD' },
  US: { name: 'United States', currency: 'USD' }, GB: { name: 'United Kingdom', currency: 'GBP' },
  NZ: { name: 'New Zealand', currency: 'NZD' }, IE: { name: 'Ireland (Euro)', currency: 'EUR' },
  IN: { name: 'India', currency: 'INR' }, SG: { name: 'Singapore', currency: 'SGD' },
};

// ---------- users ----------
const profileKey = (id) => `user:${id}`;

export async function getUser(id) {
  const base = config.users.find((u) => u.id === id);
  if (!base) return null;
  const saved = (await getJSON(profileKey(id))) || {};
  return {
    id: base.id,
    username: saved.username || base.id,
    name: saved.name || base.name,
    color: saved.color || base.color,
    country: saved.country || base.country,
    avatarVersion: saved.avatarVersion || 0,
    sessionVersion: saved.sessionVersion || 0,
    steamId: saved.steamId || null,
    discordWebhook: saved.discordWebhook || null,
    alertOnLows: saved.alertOnLows !== false,
    passwordHash: saved.passwordHash || process.env[base.passwordEnv] || null,
  };
}

export async function allUsers() {
  return (await Promise.all(config.users.map((u) => getUser(u.id)))).filter(Boolean);
}

export async function findByUsername(username) {
  const wanted = String(username || '').trim().toLowerCase();
  if (!wanted) return null;
  return (await allUsers()).find((u) => u.username === wanted) || null;
}

// Merge changes into the saved profile (read-modify-write; two users, so no contention worth locking).
export async function updateProfile(id, changes) {
  const saved = (await getJSON(profileKey(id))) || {};
  const next = { ...saved, ...changes };
  await setJSON(profileKey(id), next);
  return getUser(id);
}

// What the browser may see about a person. Never includes hashes or versions used for auth.
export function publicUser(u) {
  return {
    id: u.id, username: u.username, name: u.name, color: u.color, country: u.country,
    currency: COUNTRIES[u.country]?.currency || 'USD',
    avatarUrl: u.avatarVersion ? `/api/avatar?u=${encodeURIComponent(u.id)}&v=${u.avatarVersion}` : null,
  };
}

// Extra fields only the person themselves sees (still no secrets: the webhook is masked).
export function selfUser(u) {
  return {
    ...publicUser(u),
    steamLinked: Boolean(u.steamId),
    steamProfile: u.steamId ? `https://steamcommunity.com/profiles/${u.steamId}` : null,
    alerts: { discord: Boolean(u.discordWebhook), onLows: u.alertOnLows },
  };
}

// ---------- passwords ----------
// Hash format: scrypt$<saltB64>$<hashB64>
export function hashPassword(password, salt = crypto.randomBytes(16)) {
  const hash = crypto.scryptSync(password, salt, 32);
  return `scrypt$${b64url(salt)}$${b64url(hash)}`;
}

export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'base64url');
  const expected = Buffer.from(parts[2], 'base64url');
  const actual = crypto.scryptSync(String(password), salt, expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// ---------- sessions ----------
export function makeSessionCookie(user) {
  const exp = Date.now() + config.sessionDays * 24 * 3600 * 1000;
  const payload = b64url(JSON.stringify({ u: user.id, v: user.sessionVersion || 0, exp }));
  return `${COOKIE}=${payload}.${sign(payload)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${config.sessionDays * 24 * 3600}`;
}

export const clearSessionCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export async function readSession(req) {
  const raw = (req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(COOKIE + '='));
  if (!raw) return null;
  const [payload, sig] = raw.slice(COOKIE.length + 1).split('.');
  if (!payload || !sig) return null;
  const good = Buffer.from(sign(payload));
  const given = Buffer.from(sig);
  if (good.length !== given.length || !crypto.timingSafeEqual(good, given)) return null;
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return null; }
  if (!data.exp || data.exp < Date.now()) return null;
  const user = await getUser(data.u);
  if (!user || (data.v || 0) !== user.sessionVersion) return null;
  return user;
}

// Simple per-key attempt limiter (login, password checks).
export async function tooManyAttempts(key, max = 10) {
  const n = Number(await redis('GET', `limit:${key}`).catch(() => 0)) || 0;
  return n >= max;
}
export async function recordFailure(key) {
  await redis('INCR', `limit:${key}`).then(() => redis('EXPIRE', `limit:${key}`, '900')).catch(() => {});
}
export const clearFailures = (key) => redis('DEL', `limit:${key}`).catch(() => {});

