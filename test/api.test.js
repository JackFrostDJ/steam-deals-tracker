// End-to-end test of the API routes with an in-memory fake of Redis and IsThereAnyDeal.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

process.env.KV_REST_API_URL = 'https://redis.test';
process.env.KV_REST_API_TOKEN = 'redis-token';
process.env.ITAD_API_KEY = 'itad-secret-key';
process.env.SESSION_SECRET = 'x'.repeat(48);

const { hashPassword } = await import('../api/_lib/auth.js');
process.env.PASSWORD_HASH_JOEL = hashPassword('joel-password-1');
process.env.PASSWORD_HASH_RASHMI = hashPassword('rashmi-password-1');

const GAME = '018d937f-0000-7000-8000-000000000001';
const db = new Map();
const itadCalls = [];

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const json = (b, status = 200) => ({ ok: status < 400, status, json: async () => b });
  if (u.host === 'redis.test') {
    assert.equal(init.headers.Authorization, 'Bearer redis-token');
    const [cmd, key, ...rest] = JSON.parse(init.body);
    const hash = () => { if (!db.has(key)) db.set(key, new Map()); return db.get(key); };
    switch (cmd) {
      case 'GET': return json({ result: db.get(key) ?? null });
      case 'SET': db.set(key, rest[0]); return json({ result: 'OK' });
      case 'DEL': db.delete(key); return json({ result: 1 });
      case 'INCR': db.set(key, String(Number(db.get(key) || 0) + 1)); return json({ result: Number(db.get(key)) });
      case 'EXPIRE': return json({ result: 1 });
      case 'HSET': hash().set(rest[0], rest[1]); return json({ result: 1 });
      case 'HDEL': return json({ result: rest.filter((f) => hash().delete(f)).length });
      case 'HLEN': return json({ result: hash().size });
      case 'HEXISTS': return json({ result: hash().has(rest[0]) ? 1 : 0 });
      case 'HGETALL': return json({ result: [...hash()].flat() });
      default: throw new Error('unexpected redis ' + cmd);
    }
  }
  assert.equal(u.host, 'api.isthereanydeal.com');
  assert.equal(init.headers['ITAD-API-Key'], 'itad-secret-key');
  assert.equal(u.searchParams.get('key'), null, 'key must not be in the URL');
  itadCalls.push(u.pathname + '?' + u.searchParams);
  if (u.pathname === '/games/search/v1') return json([{ id: GAME, slug: 'stardew-valley', title: 'Stardew Valley', type: 'game', mature: false, assets: { banner400: 'https://assets.isthereanydeal.com/sv/banner400.jpg' } }]);
  if (u.pathname === '/games/info/v2') return json({ id: u.searchParams.get('id'), slug: 'stardew-valley', title: 'Stardew Valley', releaseDate: '2016-02-26', tags: ['Farming Sim'], assets: { banner400: 'https://assets.isthereanydeal.com/sv/banner400.jpg' }, reviews: [{ source: 'Steam', score: 98 }], urls: { game: 'https://isthereanydeal.com/game/stardew-valley/info/' } });
  if (u.pathname === '/games/prices/v3') {
    const cur = u.searchParams.get('country') === 'CA' ? 'CAD' : 'AUD';
    const p = (a) => ({ amount: a, amountInt: a * 100, currency: cur });
    return json(JSON.parse(init.body).map((id) => ({ id, deals: [
      { shop: { id: 61, name: 'Steam' }, price: p(13.48), regular: p(22.45), cut: 40, storeLow: p(11.22), drm: [{ id: 61, name: 'Steam' }], url: 'https://store.steampowered.com/app/413150' },
    ] })));
  }
  if (u.pathname === '/games/history/v2') return json([]);
  throw new Error('unexpected ITAD ' + u.pathname);
};

const session = (await import('../api/session.js')).default;
const games = (await import('../api/games.js')).default;
const search = (await import('../api/search.js')).default;

async function call(handler, { method = 'GET', url = '/', body, cookie, origin = 'https://tracker.test' } = {}) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url, headers: { host: 'tracker.test', 'x-forwarded-for': '1.2.3.4', ...(origin ? { origin } : {}), ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) } });
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b ? JSON.parse(b) : null; } };
  await handler(req, res);
  return res;
}

let joel, rashmi;
before(async () => {
  const j = await call(session, { method: 'POST', body: { username: 'Joel', password: 'joel-password-1' } });
  assert.equal(j.statusCode, 200);
  joel = j.headers['set-cookie'].split(';')[0];
  assert.match(j.headers['set-cookie'], /HttpOnly; Secure; SameSite=Lax/);
  rashmi = (await call(session, { method: 'POST', body: { username: 'rashmi', password: 'rashmi-password-1' } })).headers['set-cookie'].split(';')[0];
});

test('wrong password and anonymous access are refused', async () => {
  assert.equal((await call(session, { method: 'POST', body: { username: 'joel', password: 'nope' } })).statusCode, 401);
  assert.equal((await call(games)).statusCode, 401);
  assert.equal((await call(games, { cookie: 'sdt_session=forged.sig' })).statusCode, 401);
});

test('cross-site writes are blocked', async () => {
  const r = await call(games, { method: 'POST', body: { id: GAME }, cookie: joel, origin: 'https://evil.test' });
  assert.equal(r.statusCode, 403);
});

test('search → add → priced per user currency → batch delete', async () => {
  const s = await call(search, { url: '/api/search?q=stardew', cookie: joel });
  assert.equal(s.body.results[0].id, GAME);
  assert.equal(s.body.results[0].thumbnail, 'https://assets.isthereanydeal.com/sv/banner400.jpg');

  assert.equal((await call(games, { method: 'POST', body: { id: GAME }, cookie: joel })).statusCode, 201);
  assert.equal((await call(games, { method: 'POST', body: { id: GAME }, cookie: rashmi })).statusCode, 409);

  const forJoel = await call(games, { cookie: joel });
  const g = forJoel.body.games[0];
  assert.equal(g.title, 'Stardew Valley');
  assert.equal(g.addedBy, 'joel');
  assert.equal(g.private, false);
  assert.equal(g.key, GAME);
  assert.equal(g.steamReview, 98);
  assert.equal(g.deal.currency, 'AUD');
  assert.equal(g.deal.cut, 40);
  assert.equal(g.deal.low, 11.22);

  const forRashmi = await call(games, { cookie: rashmi });
  assert.equal(forRashmi.body.games[0].deal.currency, 'CAD');

  // prices are cached: a second load makes no new prices call
  const before = itadCalls.filter((c) => c.startsWith('/games/prices')).length;
  await call(games, { cookie: joel });
  assert.equal(itadCalls.filter((c) => c.startsWith('/games/prices')).length, before);

  assert.equal((await call(games, { method: 'DELETE', body: { ids: [GAME] }, cookie: joel })).statusCode, 400);
  const del = await call(games, { method: 'DELETE', body: { keys: [g.key] }, cookie: rashmi });
  assert.equal(del.body.removed, 1);
  assert.equal((await call(games, { cookie: joel })).body.games.length, 0);
});

const GAME2 = '018d937f-0000-7000-8000-000000000002';

test('private games are only visible to, and changeable by, their owner', async () => {
  // private is off by default
  assert.equal((await call(games, { method: 'POST', body: { id: GAME2 }, cookie: joel })).statusCode, 201);
  let shared = (await call(games, { cookie: rashmi })).body.games.find((x) => x.id === GAME2);
  assert.equal(shared.private, false);

  // Rashmi can't make Joel's game private
  assert.equal((await call(games, { method: 'PATCH', body: { key: shared.key, private: true }, cookie: rashmi })).statusCode, 403);

  // Joel makes it private → Rashmi no longer sees it, Joel does
  const patched = await call(games, { method: 'PATCH', body: { key: shared.key, private: true }, cookie: joel });
  assert.equal(patched.body.key, `private:joel:${GAME2}`);
  assert.equal((await call(games, { cookie: rashmi })).body.games.some((x) => x.id === GAME2), false);
  const mine = (await call(games, { cookie: joel })).body.games.find((x) => x.id === GAME2);
  assert.equal(mine.private, true);

  // Rashmi's search doesn't reveal it, and she can't delete it even with the key
  const s = await call(search, { url: '/api/search?q=stardew', cookie: rashmi });
  assert.equal(s.body.results.every((r) => !r.tracked), true);
  assert.equal((await call(games, { method: 'DELETE', body: { keys: [mine.key] }, cookie: rashmi })).body.removed, 0);

  // Rashmi can still track the same game privately for herself
  assert.equal((await call(games, { method: 'POST', body: { id: GAME2, private: true }, cookie: rashmi })).statusCode, 201);
  assert.equal((await call(games, { method: 'POST', body: { id: GAME2, private: true }, cookie: rashmi })).statusCode, 409);
  const hers = (await call(games, { cookie: rashmi })).body.games.find((x) => x.id === GAME2);
  assert.equal(hers.key, `private:rashmi:${GAME2}`);

  // Joel shares his copy again → both see one shared entry
  await call(games, { method: 'PATCH', body: { key: mine.key, private: false }, cookie: joel });
  const forJoel = (await call(games, { cookie: joel })).body.games.filter((x) => x.id === GAME2);
  assert.equal(forJoel.length, 1);
  assert.equal(forJoel[0].private, false);

  // batch delete of mixed keys only removes what the caller can see
  const removed = await call(games, { method: 'DELETE', body: { keys: [GAME2, `private:rashmi:${GAME2}`] }, cookie: joel });
  assert.equal(removed.body.removed, 1);
  assert.equal((await call(games, { cookie: rashmi })).body.games.find((x) => x.id === GAME2)?.private, true);
});

test('no secret ever appears in a response', async () => {
  const r = await call(session, { cookie: joel });
  const text = JSON.stringify(r.body);
  for (const s of ['itad-secret-key', 'redis-token', process.env.PASSWORD_HASH_JOEL, 'passwordEnv']) assert.ok(!text.includes(s), s);
});
