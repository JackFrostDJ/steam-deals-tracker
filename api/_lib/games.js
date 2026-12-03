// The shared list lives in one Redis hash: field = IsThereAnyDeal game id.
// Prices are fetched per viewer country, so Joel sees AUD and Rashmi sees CAD.

import config from '../../tracker.config.js';
import { redis, cached, getJSON, setJSON } from './redis.js';
import { gameInfo, gamePrices, gameHistory } from './itad.js';
import { summarize, pickThumbnail } from './deals.js';

const LIST_KEY = 'tracker:games';
export const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listEntries() {
  const flat = (await redis('HGETALL', LIST_KEY)) || [];
  const out = [];
  for (let i = 0; i < flat.length; i += 2) {
    try { out.push(JSON.parse(flat[i + 1])); } catch { /* skip bad row */ }
  }
  return out.sort((a, b) => String(a.addedAt).localeCompare(String(b.addedAt)));
}

export const countEntries = () => redis('HLEN', LIST_KEY);
export const hasEntry = async (id) => (await redis('HEXISTS', LIST_KEY, id)) === 1;
export const saveEntry = (entry) => redis('HSET', LIST_KEY, entry.id, JSON.stringify(entry));
export const removeEntries = (ids) => (ids.length ? redis('HDEL', LIST_KEY, ...ids) : 0);

export const getInfo = (id) => cached(`cache:info:${id}`, config.cacheSeconds.info, () => gameInfo(id));

// One batched prices call for whatever is not cached yet.
async function getPrices(ids, country) {
  const out = {};
  const missing = [];
  await Promise.all(ids.map(async (id) => {
    try {
      const hit = await getJSON(`cache:prices:${country}:${id}`);
      if (hit) out[id] = hit; else missing.push(id);
    } catch { missing.push(id); }
  }));
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50);
    const rows = await gamePrices(batch, country);
    for (const row of rows || []) {
      out[row.id] = row;
      setJSON(`cache:prices:${country}:${row.id}`, row, config.cacheSeconds.prices).catch(() => {});
    }
  }
  return out;
}

function steamKeyShopIds(priceEntry) {
  const ids = new Set([config.steamShopId]);
  for (const d of priceEntry?.deals || []) {
    if (d.drm?.some((x) => x.id === config.steamDrmId) && d.shop?.id != null) ids.add(d.shop.id);
  }
  return [...ids].sort((a, b) => a - b);
}

export async function enrich(entries, country) {
  if (entries.length === 0) return [];
  const prices = await getPrices(entries.map((e) => e.id), country);
  return Promise.all(entries.map(async (e) => {
    const priceEntry = prices[e.id];
    const shops = steamKeyShopIds(priceEntry);
    const [info, history] = await Promise.all([
      getInfo(e.id).catch(() => null),
      cached(`cache:history:${country}:${e.id}:${shops.join('-')}`, config.cacheSeconds.history,
        () => gameHistory(e.id, country, shops)).catch(() => []),
    ]);
    const deal = summarize({ priceEntry, history: Array.isArray(history) ? history : [], config });
    const review = Array.isArray(info?.reviews) ? info.reviews.find((r) => /steam/i.test(r?.source || '')) : null;
    return {
      id: e.id,
      title: info?.title || e.title,
      slug: info?.slug || e.slug,
      thumbnail: pickThumbnail(info?.assets),
      releaseYear: info?.releaseDate ? String(info.releaseDate).slice(0, 4) : null,
      tags: Array.isArray(info?.tags) ? info.tags.slice(0, 3) : [],
      steamReview: review && typeof review.score === 'number' ? review.score : null,
      itadUrl: info?.urls?.game || `https://isthereanydeal.com/game/${encodeURIComponent(e.slug)}/info/`,
      addedBy: e.addedBy,
      addedAt: e.addedAt,
      deal,
    };
  }));
}
