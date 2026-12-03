// Every tracked game lives in one Redis hash.
//   shared game  → field "<gameId>"                 (everyone sees it)
//   private game → field "private:<userId>:<gameId>" (only its owner sees it)
// The field is the entry's `key`, which the front end uses to select, delete and toggle.
// Prices are fetched per viewer country, so Joel sees AUD and Rashmi sees CAD.

import config from '../../tracker.config.js';
import { redis, cached, getJSON, setJSON } from './redis.js';
import { gameInfo, gamePrices, gameHistory } from './itad.js';
import { summarize, pickThumbnail, isSteamDrm } from './deals.js';
import { steamAppId, steamDetails } from './steam.js';
import { playability } from './play.js';

const LIST_KEY = 'tracker:games';
export const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const keyFor = (entry) => (entry.private ? `private:${entry.addedBy}:${entry.id}` : entry.id);
export const isVisibleTo = (entry, user) => !entry.private || entry.addedBy === user.id;

async function allEntries() {
  const flat = (await redis('HGETALL', LIST_KEY)) || [];
  const out = [];
  for (let i = 0; i < flat.length; i += 2) {
    try { out.push({ ...JSON.parse(flat[i + 1]), key: flat[i] }); } catch { /* skip bad row */ }
  }
  return out;
}

// What one user can see: all shared games plus their own private ones.
// If a game is both shared and in their private list, the shared copy wins.
export async function listVisible(user) {
  const seen = new Map();
  for (const e of await allEntries()) {
    if (!isVisibleTo(e, user)) continue;
    const prev = seen.get(e.id);
    if (!prev || (prev.private && !e.private)) seen.set(e.id, e);
  }
  return [...seen.values()].sort((a, b) => String(a.addedAt).localeCompare(String(b.addedAt)));
}

export const countEntries = () => redis('HLEN', LIST_KEY);
export const saveEntry = (entry) => redis('HSET', LIST_KEY, keyFor(entry), JSON.stringify({ ...entry, key: undefined }));
export const removeKeys = (keys) => (keys.length ? redis('HDEL', LIST_KEY, ...keys) : 0);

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
    if (isSteamDrm(d, config) && d.shop?.id != null) ids.add(d.shop.id);
  }
  return [...ids].sort((a, b) => a - b);
}

export async function enrich(entries, viewer, people, settings = {}) {
  const country = viewer.country;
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
    const steam = await steamDetails(steamAppId(info, priceEntry), country);
    const deal = summarize({ priceEntry, history: Array.isArray(history) ? history : [], steam, config });
    const review = Array.isArray(info?.reviews) ? info.reviews.find((r) => /steam/i.test(r?.source || '')) : null;
    return {
      key: e.key,
      id: e.id,
      private: Boolean(e.private),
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
      play: playability({ entry: e, deal, steam, people, settings }),
    };
  }));
}
