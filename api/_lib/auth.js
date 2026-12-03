// Logins without a database: each user's password hash is an env var, and the
// session is an HMAC-signed cookie. Nothing secret is ever sent to the browser.

import crypto from 'node:crypto';
import config from '../../tracker.config.js';

const COOKIE = 'sdt_session';

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set (32+ characters)');
  return s;
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sign = (data) => b64url(crypto.createHmac('sha256', secret()).update(data).digest());

export function findUser(id) {
  return config.users.find((u) => u.id === String(id || '').toLowerCase().trim()) || null;
}

// Hash format: scrypt$<saltB64>$<hashB64>  (made by scripts/hash-password.mjs)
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

export function makeSessionCookie(userId) {
  const exp = Date.now() + config.sessionDays * 24 * 3600 * 1000;
  const payload = b64url(JSON.stringify({ u: userId, exp }));
  const value = `${payload}.${sign(payload)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${config.sessionDays * 24 * 3600}`;
}

export const clearSessionCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function readSession(req) {
  const raw = (req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(COOKIE + '='));
  if (!raw) return null;
  const [payload, sig] = raw.slice(COOKIE.length + 1).split('.');
  if (!payload || !sig) return null;
  const good = Buffer.from(sign(payload));
  const given = Buffer.from(sig);
  if (good.length !== given.length || !crypto.timingSafeEqual(good, given)) return null;
  try {
    const { u, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (!exp || exp < Date.now()) return null;
    return findUser(u);
  } catch {
    return null;
  }
}
