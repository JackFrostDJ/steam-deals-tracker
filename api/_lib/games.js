// Every tracked game lives in one Redis hash.
//   shared game  → field "<gameId>"                 (everyone sees it)
//   private game → field "private:<userId>:<gameId>" (only its owner sees it)
// The field is the entry's `key`, which the front end uses to select, delete and toggle.
// Prices are fetched per viewer country, so Joel sees AUD and Rashmi sees CAD.

import config from '../../tracker.config.js';
import { redis, cached, getJSON, setJSON } from './redis.js';
import { gameInfo, gamePrices, gameHistory } from './itad.js';
import { summarize, pickThumbnail, isSteamDrm } from './deals.js';
import { steamAppId, steamDetails, ownedGames } from './steam.js';
import { rate } from './fx.js';
import { playability } from './play.js';

const LIST_KEY = 'tracker:games';
export const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const keyFor = (entry) => (entry.private ? `private:${entry.addedBy}:${entry.id}` : entry.id);
export const isVisibleTo = (entry, user) => !entry.private || entry.addedBy === user.id;

export async function allEntries() {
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
export async function getPrices(ids, country, { fresh = false } = {}) {
  const out = {};
  const missing = fresh ? [...ids] : [];
  if (!fresh) await Promise.all(ids.map(async (id) => {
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

// Prices for one game in one country, without history (used for the other person's price).
function quickDeal(priceEntry, steam) {
  const d = summarize({ priceEntry, history: [], steam, config });
  if (!d.available) return { available: false };
  return { available: true, free: Boolean(d.free), currency: d.currency, current: d.current, regular: d.regular, cut: d.cut, onSale: d.onSale, shop: d.bestShop };
}

/**
 * @param {Array}  entries  stored list entries visible to the viewer
 * @param {object} viewer   signed-in user (internal record)
 * @param {Array}  users    every user (internal records: id, name, country, steamId)
 * @param {object} settings shared settings
 */
export async function enrich(entries, viewer, users, settings = {}) {
  if (entries.length === 0) return [];
  const country = viewer.country;
  const countries = [...new Set(users.map((u) => u.country))];
  const priceMaps = Object.fromEntries(await Promise.all(countries.map(async (c) => [c, await getPrices(entries.map((e) => e.id), c)])));
  const owned = Object.fromEntries(await Promise.all(users.map(async (u) => [u.id, u.steamId ? await ownedGames(u.steamId).catch(() => null) : null])));
  const people = users.map((u) => ({ id: u.id, name: u.name }));

  return Promise.all(entries.map(async (e) => {
    const priceEntry = priceMaps[country][e.id];
    const shops = steamKeyShopIds(priceEntry);
    const [info, history] = await Promise.all([
      getInfo(e.id).catch(() => null),
      cached(`cache:history:${country}:${e.id}:${shops.join('-')}`, config.cacheSeconds.history,
        () => gameHistory(e.id, country, shops)).catch(() => []),
    ]);
    const appid = steamAppId(info, priceEntry);
    const steam = await steamDetails(appid, country);
    const deal = summarize({ priceEntry, history: Array.isArray(history) ? history : [], steam, config });

    const autoOwners = appid ? users.filter((u) => owned[u.id]?.appids?.includes(appid)).map((u) => u.id) : [];
    const play = playability({ entry: e, deal, steam, people, settings, autoOwners });

    // Each player's price in their own store/currency.
    const prices = await Promise.all(play.players.map(async (id) => {
      const u = users.find((x) => x.id === id);
      const q = u.country === country ? quickDeal(priceEntry, steam)
        : quickDeal(priceMaps[u.country]?.[e.id], await steamDetails(appid, u.country));
      const fxRate = q.available && !q.free ? await rate(q.currency, deal.currency || q.currency) : null;
      return { userId: id, name: u.name, country: u.country, ...q, inViewerCurrency: fxRate ? Math.round(q.current * fxRate * 100) / 100 : null };
    }));

    // For one-copy games nobody owns yet: who is it cheaper for to buy?
    let cheapestFor = null;
    if (!play.playable && (play.requirement === 'friendspass' || play.requirement === 'remoteplay') && play.owners.length === 0) {
      const comparable = prices.filter((p) => p.available && !p.free && p.inViewerCurrency != null);
      if (comparable.length > 1) cheapestFor = comparable.reduce((a, b) => (b.inViewerCurrency < a.inViewerCurrency ? b : a)).userId;
    }

    const review = Array.isArray(info?.reviews) ? info.reviews.find((r) => /steam/i.test(r?.source || '')) : null;
    return {
      key: e.key,
      id: e.id,
      appid,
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
      play,
      prices,
      cheapestFor,
      notes: e.notes?.text ? { text: e.notes.text, by: e.notes.by, at: e.notes.at } : null,
      myTarget: typeof e.targets?.[viewer.id] === 'number' ? e.targets[viewer.id] : null,
    };
  }));
}
