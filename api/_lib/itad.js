// IsThereAnyDeal API client. The key is read from the server environment only
// and sent as a header, so it never appears in URLs, logs or the browser.
// Endpoint paths are kept here in one place in case IsThereAnyDeal versions them.

const BASE = 'https://api.isthereanydeal.com';
const PATHS = {
  search: '/games/search/v1',
  info: '/games/info/v2',
  prices: '/games/prices/v3',
  history: '/games/history/v2',
};

class SetupError extends Error { constructor(m) { super(m); this.status = 500; this.setup = true; } }

function key() {
  const k = process.env.ITAD_API_KEY;
  if (!k) throw new SetupError('ITAD_API_KEY is not set in Vercel');
  return k.trim();
}

async function call(path, { query = {}, body } = {}) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(query)) if (v != null) url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { 'ITAD-API-Key': key(), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 || res.status === 403) throw new SetupError(`IsThereAnyDeal rejected the API key (${res.status}). Check ITAD_API_KEY is the app's API key, not the OAuth client id/secret`);
  if (res.status === 429) throw Object.assign(new Error('IsThereAnyDeal rate limit hit, try again shortly'), { status: 503 });
  if (!res.ok) throw Object.assign(new Error(`IsThereAnyDeal ${path} returned ${res.status}`), { status: 502 });
  return res.json();
}

export const searchGames = (title) => call(PATHS.search, { query: { title, results: 12 } });
export const gameInfo = (id) => call(PATHS.info, { query: { id } });
// deals=false returns every current price (not only discounted ones), which we need for store lows.
export const gamePrices = (ids, country) => call(PATHS.prices, { query: { country, deals: false, vouchers: true }, body: ids });
export const gameHistory = (id, country, shops) =>
  call(PATHS.history, { query: { id, country, shops: shops?.length ? shops.join(',') : undefined } });
