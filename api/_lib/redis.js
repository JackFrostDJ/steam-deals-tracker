// Redis access with no SDK. Works with either Vercel Marketplace database:
//   - "Redis" (Redis Cloud): sets REDIS_URL → plain TCP/TLS client in resp.js
//   - "Upstash for Redis": sets KV_REST_API_URL / KV_REST_API_TOKEN → REST over HTTPS
import { tcpCommand } from './resp.js';

class SetupError extends Error { constructor(m) { super(m); this.status = 500; this.setup = true; } }

function restConn() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

export async function redis(...command) {
  const rest = restConn();
  if (!rest) {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) throw new SetupError('Database not connected: add a Redis database under Storage (REDIS_URL or KV_REST_API_URL missing), then redeploy');
    try {
      return await tcpCommand(redisUrl, command);
    } catch (e) {
      if (e.redisError) {
        if (/NOAUTH|WRONGPASS|invalid password/i.test(e.message)) throw new SetupError('Database rejected the password in REDIS_URL');
        throw new Error(`Redis error: ${e.message}`);
      }
      throw new SetupError(`Could not reach the database from REDIS_URL (${e.code || e.message})`);
    }
  }
  const { url, token } = rest;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    });
  } catch (e) {
    throw new SetupError(`Could not reach the database at its REST URL (${e.message})`);
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new SetupError('Database rejected the token: check KV_REST_API_TOKEN is the read-write token');
  if (!res.ok || body.error) throw new Error(`Redis error: ${body.error || res.status}`);
  return body.result;
}

export async function getJSON(key) {
  const raw = await redis('GET', key);
  return raw == null ? null : JSON.parse(raw);
}

export async function setJSON(key, value, ttlSeconds) {
  const args = ['SET', key, JSON.stringify(value)];
  if (ttlSeconds) args.push('EX', String(ttlSeconds));
  return redis(...args);
}

// Read-through cache: return the cached value, or compute, store and return it.
export async function cached(key, ttlSeconds, compute) {
  try {
    const hit = await getJSON(key);
    if (hit != null) return hit;
  } catch { /* cache miss on error; still compute */ }
  const value = await compute();
  try { await setJSON(key, value, ttlSeconds); } catch { /* best effort */ }
  return value;
}
