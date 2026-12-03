// Tiny Upstash Redis REST client (no SDK). Works with the Upstash integration
// from the Vercel Marketplace, which sets KV_REST_API_URL / KV_REST_API_TOKEN
// (older setups use UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN).

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export async function redis(...command) {
  if (!URL_ || !TOKEN) throw new Error('Redis is not configured (KV_REST_API_URL / KV_REST_API_TOKEN missing)');
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  const body = await res.json().catch(() => ({}));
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
