// Steam data.
// 1. Public store API (no key): price fallback, free-to-play flag, and the store's
//    feature categories (online co-op, local co-op, Remote Play Together…) that drive
//    playability suggestions.
// 2. Steam Web API (needs STEAM_API_KEY, optional): reads each person's owned games so
//    "owns it" can be ticked automatically. Profiles' "Game details" must be public.

import config from '../../tracker.config.js';
import { cached } from './redis.js';

// Store categories, matched by id and by English description (whichever Steam sends).
const CATS = {
  onlineCoop: { ids: [38], re: /^online co-?op$/i },
  onlinePvp: { ids: [36], re: /^online pvp$/i },
  localCoop: { ids: [39, 48, 24], re: /^(shared\/split screen( co-op)?|lan co-?op)$/i },
  remotePlayTogether: { ids: [44], re: /^remote play together$/i },
  crossPlatform: { ids: [27], re: /^cross-platform multiplayer$/i },
};

export function readCategories(categories = []) {
  const has = (spec) => categories.some((c) => spec.ids.includes(c?.id) || spec.re.test(String(c?.description || '').trim()));
  const out = {};
  for (const [k, spec] of Object.entries(CATS)) out[k] = has(spec);
  out.online = out.onlineCoop || out.onlinePvp;
  return out;
}

export function steamAppId(info, priceEntry) {
  if (Number.isInteger(info?.appid)) return info.appid;
  for (const d of priceEntry?.deals || []) {
    const m = /store\.steampowered\.com\/(?:app|sub)\/(\d+)/.exec(String(d?.url || ''));
    if (m) return Number(m[1]);
  }
  return null;
}

async function fetchAppDetails(appid, country) {
  const url = `https://store.steampowered.com/api/appdetails?appids=${appid}&cc=${country.toLowerCase()}&l=en`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  const body = await res.json().catch(() => null);
  const entry = body?.[appid];
  if (!entry?.success || !entry.data) return null;
  const d = entry.data;
  const po = d.price_overview;
  return {
    appid,
    isFree: Boolean(d.is_free),
    price: po && typeof po.final === 'number'
      ? { currency: po.currency, current: po.final / 100, regular: (po.initial ?? po.final) / 100, cut: po.discount_percent ?? 0 }
      : null,
    hasCategories: Array.isArray(d.categories) && d.categories.length > 0,
    ...readCategories(Array.isArray(d.categories) ? d.categories : []),
  };
}

export async function steamDetails(appid, country, { fresh = false } = {}) {
  if (!appid) return null;
  const key = `cache:steam:${country}:${appid}`;
  const compute = () => fetchAppDetails(appid, country);
  if (fresh) return compute().catch(() => null);
  return cached(key, config.cacheSeconds.prices, compute).catch(() => null);
}

// ---------- Steam Web API (optional) ----------

const WEB = 'https://api.steampowered.com';
export const steamApiEnabled = () => Boolean(process.env.STEAM_API_KEY);
const badRequest = (m) => Object.assign(new Error(m), { status: 400 });

// Accepts a SteamID64, a /profiles/<id> URL, a /id/<vanity> URL or a bare vanity name.
export async function resolveSteamId(input) {
  const raw = String(input || '').trim();
  if (!raw) throw badRequest('Enter your Steam profile link or SteamID');
  let m = /(?:steamcommunity\.com\/profiles\/)?(7656119\d{10})\/?$/.exec(raw);
  if (m) return m[1];
  m = /(?:steamcommunity\.com\/id\/)?([A-Za-z0-9_-]{2,32})\/?$/.exec(raw);
  if (!m) throw badRequest("That doesn't look like a Steam profile link");
  if (!steamApiEnabled()) throw badRequest('Paste the steamcommunity.com/profiles/… link (custom /id/ links need the Steam API key)');
  const url = `${WEB}/ISteamUser/ResolveVanityURL/v1/?key=${encodeURIComponent(process.env.STEAM_API_KEY)}&vanityurl=${encodeURIComponent(m[1])}`;
  const body = await fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (body?.response?.success === 1 && body.response.steamid) return body.response.steamid;
  throw badRequest("Couldn't find that Steam profile");
}

// → { appids: number[], visible: boolean }. visible=false means the library is private.
export async function fetchOwnedGames(steamId) {
  if (!steamApiEnabled() || !steamId) return null;
  const url = `${WEB}/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(process.env.STEAM_API_KEY)}&steamid=${steamId}&include_played_free_games=1&include_appinfo=0`;
  const res = await fetch(url).catch(() => null);
  if (!res) return null;
  if (res.status === 401 || res.status === 403) {
    throw Object.assign(new Error('Steam rejected STEAM_API_KEY'), { status: 500, setup: true });
  }
  if (!res.ok) return null;
  const body = await res.json().catch(() => null);
  const games = body?.response?.games;
  if (!Array.isArray(games)) return { appids: [], visible: false, checkedAt: new Date().toISOString() };
  return { appids: games.map((g) => g.appid).filter(Number.isInteger), visible: true, checkedAt: new Date().toISOString() };
}

export async function ownedGames(steamId, { fresh = false } = {}) {
  if (!steamId) return null;
  const key = `cache:owned:${steamId}`;
  const compute = () => fetchOwnedGames(steamId);
  if (fresh) {
    const v = await compute();
    if (v) await import('./redis.js').then(({ setJSON }) => setJSON(key, v, config.cacheSeconds.owned)).catch(() => {});
    return v;
  }
  return cached(key, config.cacheSeconds.owned, compute).catch((e) => { if (e.setup) throw e; return null; });
}
