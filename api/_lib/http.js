// Shared request helpers for the API routes.
import { readSession } from './auth.js';

export function send(res, status, body, extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

// Blocks cross-site form posts: state-changing requests must be JSON from our own origin.
export function sameOrigin(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host && String(req.headers['content-type'] || '').includes('application/json');
  } catch {
    return false;
  }
}

export async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString();
  if (text.length > 400000) throw Object.assign(new Error('Body too large'), { status: 413 });
  return text ? JSON.parse(text) : {};
}

// Wraps a handler: checks origin, optionally requires a signed-in user, maps errors to JSON.
export function route(handler, { auth = true } = {}) {
  return async (req, res) => {
    try {
      if (!sameOrigin(req)) return send(res, 403, { error: 'Bad origin' });
      const user = await readSession(req);
      if (auth && !user) return send(res, 401, { error: 'Please sign in' });
      await handler(req, res, user);
    } catch (err) {
      if (!err.status || err.status >= 500) console.error(err);
      // Setup problems (missing env vars, wrong keys) are safe to show: they name settings, never values.
      const message = err.setup ? `Setup problem: ${err.message}` : err.status ? err.message : `Something went wrong on the server (${err.message})`;
      send(res, err.status || 500, { error: message });
    }
  };
}
