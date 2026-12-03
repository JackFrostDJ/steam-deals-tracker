// End-to-end test of the API routes with an in-memory fake of Redis and IsThereAnyDeal.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

process.env.KV_REST_API_URL = 'https://redis.test';
process.env.KV_REST_API_TOKEN = 'redis-token';
process.env.ITAD_API_KEY = 'itad-secret-key';
process.env.SESSION_SECRET = 'x'.repeat(48);
process.env.STEAM_API_KEY = 'steam-secret-key';
process.env.CRON_SECRET = 'cron-secret-value';
const discordPosts = [];
const STEAM_ID_JOEL = '76561198000000001';
const STEAM_ID_RASHMI = '76561198000000002';
const LIBRARIES = { [STEAM_ID_JOEL]: [413150], [STEAM_ID_RASHMI]: [] };

const { hashPassword } = await import('../api/_lib/auth.js');
process.env.PASSWORD_HASH_JOEL = hashPassword('joel-password-1');
process.env.PASSWORD_HASH_RASHMI = hashPassword('rashmi-password-1');

const GAME = '018d937f-0000-7000-8000-000000000001';
const LOCAL_ONLY = '018d937f-0000-7000-8000-000000000009';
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
  if (u.host === 'discord.com') { discordPosts.push(JSON.parse(init.body)); return json({}, 204); }
  if (u.host === 'api.frankfurter.dev') {
    const R = { 'CAD:AUD': 1.1, 'AUD:CAD': 0.91 };
    return json({ rates: { [u.searchParams.get('quotes') || u.searchParams.get('symbols')]: R[`${u.searchParams.get('base')}:${u.searchParams.get('quotes') || u.searchParams.get('symbols')}`] } });
  }
  if (u.host === 'store.steampowered.com') {
    const app = u.searchParams.get('appids');
    const cc = u.searchParams.get('cc');
    const D = {
      413150: { is_free: false, categories: [{ id: 38, description: 'Online Co-op' }, { id: 39, description: 'Shared/Split Screen Co-op' }, { id: 44, description: 'Remote Play Together' }] },
      1225570: { is_free: false, categories: [{ id: 39, description: 'Shared/Split Screen Co-op' }, { id: 44, description: 'Remote Play Together' }], price_overview: { currency: cc === 'ca' ? 'CAD' : 'AUD', initial: 2995, final: cc === 'ca' ? 1200 : 2995, discount_percent: cc === 'ca' ? 60 : 0 } },
    };
    return json({ [app]: D[app] ? { success: true, data: D[app] } : { success: false } });
  }
  if (u.host === 'api.steampowered.com') {
    assert.equal(u.searchParams.get('key'), 'steam-secret-key');
    if (u.pathname.includes('ResolveVanityURL')) return json({ response: u.searchParams.get('vanityurl') === 'jackfrost' ? { success: 1, steamid: STEAM_ID_JOEL } : { success: 42 } });
    if (u.pathname.includes('GetOwnedGames')) {
      const lib = LIBRARIES[u.searchParams.get('steamid')];
      return json({ response: lib ? { game_count: lib.length, games: lib.map((appid) => ({ appid })) } : {} });
    }
  }
  assert.equal(u.host, 'api.isthereanydeal.com');
  assert.equal(init.headers['ITAD-API-Key'], 'itad-secret-key');
  assert.equal(u.searchParams.get('key'), null, 'key must not be in the URL');
  itadCalls.push(u.pathname + '?' + u.searchParams);
  if (u.pathname === '/games/search/v1') return json([{ id: GAME, slug: 'stardew-valley', title: 'Stardew Valley', type: 'game', mature: false, assets: { banner400: 'https://assets.isthereanydeal.com/sv/banner400.jpg' } }]);
  if (u.pathname === '/games/info/v2' && u.searchParams.get('id') === LOCAL_ONLY) return json({ id: LOCAL_ONLY, slug: 'unravel-two', title: 'Unravel Two', appid: 1225570, assets: {}, urls: {} });
  if (u.pathname === '/games/info/v2') return json({ id: u.searchParams.get('id'), appid: u.searchParams.get('id') === GAME ? 413150 : undefined, slug: 'stardew-valley', title: 'Stardew Valley', releaseDate: '2016-02-26', tags: ['Farming Sim'], assets: { banner400: 'https://assets.isthereanydeal.com/sv/banner400.jpg' }, reviews: [{ source: 'Steam', score: 98 }], urls: { game: 'https://isthereanydeal.com/game/stardew-valley/info/' } });
  if (u.pathname === '/games/prices/v3') {
    const cur = u.searchParams.get('country') === 'CA' ? 'CAD' : 'AUD';
    const p = (a) => ({ amount: a, amountInt: a * 100, currency: cur });
    return json(JSON.parse(init.body).map((id) => (id === LOCAL_ONLY ? { id, deals: [] } : { id, deals: [
      { shop: { id: 61, name: 'Steam' }, price: p(13.48), regular: p(22.45), cut: 40, storeLow: p(11.22), drm: [{ id: 61, name: 'Steam' }], url: 'https://store.steampowered.com/app/413150' },
    ] })));
  }
  if (u.pathname === '/games/history/v2') return json([]);
  throw new Error('unexpected ITAD ' + u.pathname);
};

const session = (await import('../api/session.js')).default;
const games = (await import('../api/games.js')).default;
const search = (await import('../api/search.js')).default;
const account = (await import('../api/account.js')).default;
const avatarRoute = (await import('../api/avatar.js')).default;
const settingsRoute = (await import('../api/settings.js')).default;
const cron = (await import('../api/cron.js')).default;

async function call(handler, { method = 'GET', url = '/', body, cookie, auth, origin = 'https://tracker.test' } = {}) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url, headers: { host: 'tracker.test', 'x-forwarded-for': '1.2.3.4', ...(origin ? { origin } : {}), ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...(auth ? { authorization: auth } : {}) } });
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.raw = b; try { this.body = b ? JSON.parse(b) : null; } catch { this.body = null; } } };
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

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('account: profile, picture, username and password', async () => {
  // profile basics
  assert.equal((await call(account, { method: 'PATCH', body: { name: '' }, cookie: joel })).statusCode, 400);
  const p = await call(account, { method: 'PATCH', body: { name: 'Joel J', color: '#123abc', country: 'CA' }, cookie: joel });
  assert.equal(p.body.user.name, 'Joel J');
  assert.equal(p.body.user.color, '#123ABC');
  assert.equal(p.body.user.currency, 'CAD');
  assert.equal((await call(account, { method: 'PATCH', body: { country: 'XX' }, cookie: joel })).statusCode, 400);
  await call(account, { method: 'PATCH', body: { country: 'AU' }, cookie: joel });

  // Rashmi sees the new display name; nothing secret leaks
  const view = await call(session, { cookie: rashmi });
  assert.equal(view.body.people.find((x) => x.id === 'joel').name, 'Joel J');
  assert.ok(!JSON.stringify(view.body).includes('scrypt$'));

  // picture: real image accepted, fake or SVG refused, served back with its type
  assert.equal((await call(account, { method: 'POST', body: { action: 'avatar', dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+' }, cookie: joel })).statusCode, 400);
  assert.equal((await call(account, { method: 'POST', body: { action: 'avatar', dataUrl: 'data:image/png;base64,' + Buffer.from('<script>').toString('base64') }, cookie: joel })).statusCode, 400);
  const av = await call(account, { method: 'POST', body: { action: 'avatar', dataUrl: PNG_1PX }, cookie: joel });
  assert.match(av.body.user.avatarUrl, /^\/api\/avatar\?u=joel&v=\d+$/);
  const img = await call(avatarRoute, { url: av.body.user.avatarUrl, cookie: rashmi });
  assert.equal(img.headers['content-type'], 'image/png');
  assert.equal((await call(avatarRoute, { url: av.body.user.avatarUrl })).statusCode, 401);
  const rm = await call(account, { method: 'POST', body: { action: 'avatar', dataUrl: null }, cookie: joel });
  assert.equal(rm.body.user.avatarUrl, null);

  // username: needs current password, must be free and valid, then works for login
  assert.equal((await call(account, { method: 'POST', body: { action: 'username', username: 'jj', currentPassword: 'joel-password-1' }, cookie: joel })).statusCode, 400);
  assert.equal((await call(account, { method: 'POST', body: { action: 'username', username: 'jfrost', currentPassword: 'wrong' }, cookie: joel })).statusCode, 403);
  assert.equal((await call(account, { method: 'POST', body: { action: 'username', username: 'rashmi', currentPassword: 'joel-password-1' }, cookie: joel })).statusCode, 409);
  const un = await call(account, { method: 'POST', body: { action: 'username', username: 'JFrost', currentPassword: 'joel-password-1' }, cookie: joel });
  assert.equal(un.body.user.username, 'jfrost');
  assert.equal((await call(session, { method: 'POST', body: { username: 'joel', password: 'joel-password-1' } })).statusCode, 401);
  const other = (await call(session, { method: 'POST', body: { username: 'jfrost', password: 'joel-password-1' } })).headers['set-cookie'].split(';')[0];

  // password: change → this device stays in, other device is signed out, new password works
  assert.equal((await call(account, { method: 'POST', body: { action: 'password', currentPassword: 'joel-password-1', newPassword: 'short' }, cookie: joel })).statusCode, 400);
  const pw = await call(account, { method: 'POST', body: { action: 'password', currentPassword: 'joel-password-1', newPassword: 'brand-new-password' }, cookie: joel });
  assert.equal(pw.statusCode, 200);
  const fresh = pw.headers['set-cookie'].split(';')[0];
  assert.equal((await call(games, { cookie: fresh })).statusCode, 200);
  assert.equal((await call(games, { cookie: other })).statusCode, 401);
  assert.equal((await call(games, { cookie: joel })).statusCode, 401);
  assert.equal((await call(session, { method: 'POST', body: { username: 'jfrost', password: 'joel-password-1' } })).statusCode, 401);
  const again = await call(session, { method: 'POST', body: { username: 'jfrost', password: 'brand-new-password' } });
  assert.equal(again.statusCode, 200);

  // sign out other devices
  const so = await call(account, { method: 'POST', body: { action: 'signout-others' }, cookie: fresh });
  const kept = so.headers['set-cookie'].split(';')[0];
  assert.equal((await call(games, { cookie: kept })).statusCode, 200);
  assert.equal((await call(games, { cookie: again.headers['set-cookie'].split(';')[0] })).statusCode, 401);
  joel = kept;
});

test('playability: mark owners and requirement, playable games keep that state', async () => {
  const ID = '018d937f-0000-7000-8000-000000000003';
  await call(games, { method: 'POST', body: { id: ID }, cookie: rashmi });
  let g = (await call(games, { cookie: rashmi })).body.games.find((x) => x.id === ID);
  assert.equal(g.play.requirement, 'each');
  assert.equal(g.play.playable, false);
  assert.equal((await call(games, { method: 'PATCH', body: { key: g.key, play: { owners: ['nobody'] } }, cookie: rashmi })).statusCode, 400);
  assert.equal((await call(games, { method: 'PATCH', body: { key: g.key, play: { requirement: 'lots' } }, cookie: rashmi })).statusCode, 400);
  await call(games, { method: 'PATCH', body: { key: g.key, play: { owners: ['rashmi'] } }, cookie: rashmi });
  await call(games, { method: 'PATCH', body: { key: g.key, play: { owners: ['rashmi', 'joel'] } }, cookie: joel });
  g = (await call(games, { cookie: rashmi })).body.games.find((x) => x.id === ID);
  assert.equal(g.play.playable, true);
  // Remote Play: one owner + shared controller setting
  await call(games, { method: 'PATCH', body: { key: g.key, play: { owners: ['joel'], requirement: 'remoteplay' } }, cookie: joel });
  g = (await call(games, { cookie: rashmi })).body.games.find((x) => x.id === ID);
  assert.equal(g.play.playable, false); assert.equal(g.play.blocker, 'controller');
  assert.equal((await call(settingsRoute, { method: 'PATCH', body: { controllerAvailable: 'yes' }, cookie: rashmi })).statusCode, 400);
  const st = await call(settingsRoute, { method: 'PATCH', body: { controllerAvailable: true }, cookie: rashmi });
  assert.equal(st.body.settings.controllerAvailable, true);
  const after = await call(games, { cookie: joel });
  assert.equal(after.body.settings.controllerAvailable, true);
  assert.equal(after.body.games.find((x) => x.id === ID).play.playable, true);
  await call(settingsRoute, { method: 'PATCH', body: { controllerAvailable: false }, cookie: joel });
  await call(games, { method: 'PATCH', body: { key: g.key, play: { owners: [], requirement: 'free' } }, cookie: joel });
  g = (await call(games, { cookie: joel })).body.games.find((x) => x.id === ID);
  assert.equal(g.play.requirement, 'free'); assert.equal(g.play.playable, false); assert.equal(g.play.custom, true);
  await call(games, { method: 'PATCH', body: { key: g.key, play: { owners: ['joel', 'rashmi'] } }, cookie: rashmi });
  g = (await call(games, { cookie: joel })).body.games.find((x) => x.id === ID);
  assert.equal(g.play.playable, true);
  await call(games, { method: 'DELETE', body: { keys: [g.key] }, cookie: joel });
});

test('Steam library linking ticks ownership automatically and adds co-op tags', async () => {
  assert.equal((await call(account, { method: 'POST', body: { action: 'steam', profile: 'not a profile !!' }, cookie: joel })).statusCode, 400);
  const linked = await call(account, { method: 'POST', body: { action: 'steam', profile: 'https://steamcommunity.com/id/jackfrost/' }, cookie: joel });
  assert.equal(linked.statusCode, 200);
  assert.equal(linked.body.user.steamLinked, true);
  assert.deepEqual(linked.body.library, { visible: true, count: 1 });
  assert.equal((await call(account, { method: 'POST', body: { action: 'steam', profile: STEAM_ID_JOEL }, cookie: rashmi })).statusCode, 409);
  const r = await call(account, { method: 'POST', body: { action: 'steam', profile: `https://steamcommunity.com/profiles/${STEAM_ID_RASHMI}` }, cookie: rashmi });
  assert.equal(r.body.user.steamLinked, true);

  await call(games, { method: 'POST', body: { id: GAME }, cookie: rashmi });
  const g = (await call(games, { cookie: rashmi })).body.games.find((x) => x.id === GAME);
  assert.deepEqual(g.play.autoOwners, ['joel']);
  assert.deepEqual(g.play.owners, ['joel']);
  assert.equal(g.play.summary, 'Rashmi still needs to buy it');
  assert.deepEqual(g.play.tags, ['Online co-op', 'Local co-op', 'Remote Play Together']);
  assert.equal(g.play.suggested, 'each');

  // both people's prices, each in their own currency, plus a converted figure
  const mine = g.prices.find((x) => x.userId === 'rashmi');
  const his = g.prices.find((x) => x.userId === 'joel');
  assert.equal(mine.currency, 'CAD'); assert.equal(his.currency, 'AUD');
  assert.equal(his.inViewerCurrency, Math.round(13.48 * 0.91 * 100) / 100);
  assert.equal(g.cheapestFor, null); // needs a copy each, so no "who should buy"
});

test('local-only games suggest Remote Play and say who it is cheaper for', async () => {
  await call(games, { method: 'POST', body: { id: LOCAL_ONLY }, cookie: joel });
  const g = (await call(games, { cookie: joel })).body.games.find((x) => x.id === LOCAL_ONLY);
  assert.equal(g.play.suggested, 'remoteplay');
  assert.equal(g.play.blocker, 'controller');
  assert.deepEqual(g.play.tags, ['Local co-op only', 'Remote Play Together']);
  assert.equal(g.deal.current, 29.95); assert.equal(g.deal.bestShop, 'Steam'); // Steam store fallback
  const rp = g.prices.find((x) => x.userId === 'rashmi');
  assert.equal(rp.current, 12); assert.equal(rp.currency, 'CAD'); assert.equal(rp.inViewerCurrency, 13.2);
  assert.equal(g.cheapestFor, 'rashmi');
});

test('notes and alert targets', async () => {
  const g = (await call(games, { cookie: joel })).body.games.find((x) => x.id === LOCAL_ONLY);
  assert.equal((await call(games, { method: 'PATCH', body: { key: g.key, notes: 'x'.repeat(1001) }, cookie: joel })).statusCode, 400);
  await call(games, { method: 'PATCH', body: { key: g.key, notes: '  Wait for the summer sale  ' }, cookie: joel });
  assert.equal((await call(games, { method: 'PATCH', body: { key: g.key, target: -1 }, cookie: joel })).statusCode, 400);
  await call(games, { method: 'PATCH', body: { key: g.key, target: 30 }, cookie: joel });
  const forJoel = (await call(games, { cookie: joel })).body.games.find((x) => x.id === LOCAL_ONLY);
  assert.equal(forJoel.notes.text, 'Wait for the summer sale'); assert.equal(forJoel.notes.by, 'joel');
  assert.equal(forJoel.myTarget, 30);
  const forRashmi = (await call(games, { cookie: rashmi })).body.games.find((x) => x.id === LOCAL_ONLY);
  assert.equal(forRashmi.notes.text, 'Wait for the summer sale');
  assert.equal(forRashmi.myTarget, null); // targets are per person
});

test('alerts: webhook settings, test message, and the daily job', async () => {
  assert.equal((await call(account, { method: 'POST', body: { action: 'test-alert' }, cookie: joel })).statusCode, 400);
  assert.equal((await call(account, { method: 'POST', body: { action: 'alerts', discordWebhook: 'https://evil.test/hook' }, cookie: joel })).statusCode, 400);
  const hook = 'https://discord.com/api/webhooks/123/abc-DEF_9';
  const saved = await call(account, { method: 'POST', body: { action: 'alerts', discordWebhook: hook, onLows: true }, cookie: joel });
  assert.deepEqual(saved.body.user.alerts, { discord: true, onLows: true });
  assert.ok(!JSON.stringify(saved.body).includes('abc-DEF_9'), 'webhook is never sent back');
  await call(account, { method: 'POST', body: { action: 'test-alert' }, cookie: joel });
  assert.match(discordPosts.at(-1).content, /Test from Deal Watchlist/);

  assert.equal((await call(cron, { headers: {} })).statusCode, 401);
  assert.equal((await call(cron, { auth: 'Bearer wrong' })).statusCode, 401);
  const before = discordPosts.length;
  const run = await call(cron, { auth: 'Bearer cron-secret-value' });
  assert.equal(run.statusCode, 200);
  assert.equal(run.body.alerts.find((a) => a.user === 'joel').sent, 1);
  assert.match(discordPosts.at(-1).content, /Unravel Two/);
  assert.equal(discordPosts.length, before + 1);
  // same price next day → no repeat
  const again = await call(cron, { auth: 'Bearer cron-secret-value' });
  assert.equal(again.body.alerts.find((a) => a.user === 'joel').sent, 0);
  assert.equal(discordPosts.length, before + 1);
});

test('setup problems are explained without revealing secrets', async () => {
  const saved = { url: process.env.KV_REST_API_URL, redis: process.env.REDIS_URL };
  delete process.env.KV_REST_API_URL; delete process.env.REDIS_URL;
  const r = await call(games, { cookie: rashmi });
  assert.equal(r.statusCode, 500);
  assert.match(r.body.error, /^Setup problem: Database not connected/);
  process.env.KV_REST_API_URL = saved.url;
});

test('no secret ever appears in a response', async () => {
  const r = await call(session, { cookie: joel });
  const text = JSON.stringify(r.body);
  for (const s of ['itad-secret-key', 'redis-token', process.env.PASSWORD_HASH_JOEL, 'passwordEnv', 'steam-secret-key', 'cron-secret-value', 'discord.com/api']) assert.ok(!text.includes(s), s);
});
