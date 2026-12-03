// Steam's public store API (no key needed). Used as a fallback when IsThereAnyDeal
// has no Steam-key price (e.g. free-to-play games, or Steam-only listings), and for
// co-op details (Remote Play Together, free to play) that drive playability hints.

import config from '../../tracker.config.js';
import { cached } from './redis.js';

const CAT_REMOTE_PLAY_TOGETHER = 44;
const CAT_ONLINE_COOP = 38;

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
  const cats = Array.isArray(d.categories) ? d.categories.map((c) => c.id) : [];
  const po = d.price_overview;
  return {
    appid,
    isFree: Boolean(d.is_free),
    price: po && typeof po.final === 'number'
      ? { currency: po.currency, current: po.final / 100, regular: (po.initial ?? po.final) / 100, cut: po.discount_percent ?? 0 }
      : null,
    remotePlayTogether: cats.includes(CAT_REMOTE_PLAY_TOGETHER),
    onlineCoop: cats.includes(CAT_ONLINE_COOP),
  };
}

export async function steamDetails(appid, country) {
  if (!appid) return null;
  return cached(`cache:steam:${country}:${appid}`, config.cacheSeconds.prices, () => fetchAppDetails(appid, country))
    .catch(() => null);
}
