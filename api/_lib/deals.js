// Pure functions that turn raw IsThereAnyDeal data into the numbers the
// tracker shows. No network calls here, so it is easy to unit test.

const amount = (p) => (p && typeof p.amount === 'number' ? p.amount : null);
const ts = (t) => (t ? new Date(t).getTime() : NaN);

export function isSteamDrm(deal, steamDrmId) {
  return Array.isArray(deal?.drm) && deal.drm.some((d) => d && d.id === steamDrmId);
}

export function pickThumbnail(assets = {}) {
  return assets.banner400 || assets.banner300 || assets.banner600 || assets.banner145 || assets.boxart || null;
}

// Counts how many times a Steam discount *started* inside the window.
export function countSaleStarts(history, shopId, sinceMs) {
  const rows = (history || [])
    .filter((h) => h?.shop?.id === shopId && Number.isFinite(ts(h.timestamp)))
    .sort((a, b) => ts(a.timestamp) - ts(b.timestamp));
  let prevCut = 0;
  let starts = 0;
  for (const h of rows) {
    const cut = h.deal?.cut ?? 0;
    if (cut > 0 && prevCut === 0 && ts(h.timestamp) >= sinceMs) starts++;
    prevCut = cut;
  }
  return starts;
}

export function frequencyLabel(starts, { high, medium }) {
  if (starts >= high) return 'High';
  if (starts >= medium) return 'Medium';
  return 'Low';
}

/**
 * @param {object} args
 * @param {object} args.priceEntry  one element of /games/prices/v3
 * @param {Array}  args.history     /games/history/v2 rows (already limited to Steam-key shops)
 * @param {object} args.config      tracker.config.js
 * @param {number} [args.now]
 */
export function summarize({ priceEntry, history = [], config, now = Date.now() }) {
  const deals = (priceEntry?.deals || []).filter((d) => isSteamDrm(d, config.steamDrmId) && amount(d.price) != null);
  if (deals.length === 0) {
    return { available: false };
  }

  const best = deals.reduce((a, b) => (amount(b.price) < amount(a.price) ? b : a));
  const steamStore = deals.find((d) => d.shop?.id === config.steamShopId);
  const regular = amount(steamStore?.regular) ?? Math.max(...deals.map((d) => amount(d.regular) ?? 0));
  const current = amount(best.price);
  const currency = best.price.currency;
  const cut = regular > 0 ? Math.max(0, Math.round((1 - current / regular) * 100)) : 0;

  // All-time low across Steam-key stores: the lower of the stores' own lows and the history log.
  const storeLows = deals.map((d) => amount(d.storeLow)).filter((n) => n != null);
  const histRows = history.filter((h) => amount(h?.deal?.price) != null && Number.isFinite(ts(h.timestamp)));
  const histLow = histRows.length ? Math.min(...histRows.map((h) => amount(h.deal.price))) : null;
  const candidates = [...storeLows, histLow, current].filter((n) => n != null);
  const low = Math.min(...candidates);
  const lowRow = histRows
    .filter((h) => Math.abs(amount(h.deal.price) - low) < 0.005)
    .sort((a, b) => ts(b.timestamp) - ts(a.timestamp))[0];

  const lastDiscountRow = histRows
    .filter((h) => (h.deal?.cut ?? 0) > 0)
    .sort((a, b) => ts(b.timestamp) - ts(a.timestamp))[0];

  const saleStarts = countSaleStarts(history, config.steamShopId, now - 365 * 24 * 3600 * 1000);
  const nearLow = current <= low * (1 + config.nearLowMargin);

  let verdict;
  if (cut === 0) verdict = 'Full price — wait';
  else if (current <= low + 0.005) verdict = 'All-time low!';
  else if (nearLow) verdict = 'Near all-time low';
  else verdict = 'Decent, not the best';

  return {
    available: true,
    currency,
    current,
    regular,
    cut,
    onSale: cut > 0,
    low,
    lowCut: regular > 0 ? Math.max(0, Math.round((1 - low / regular) * 100)) : 0,
    lowDate: lowRow ? new Date(ts(lowRow.timestamp)).toISOString() : null,
    lastDiscountDate: lastDiscountRow ? new Date(ts(lastDiscountRow.timestamp)).toISOString() : null,
    saleStarts12m: saleStarts,
    frequency: frequencyLabel(saleStarts, config.frequency),
    nearLow,
    verdict,
    bestShop: best.shop?.name || 'Unknown store',
    bestUrl: typeof best.url === 'string' && best.url.startsWith('https://') ? best.url : null,
    voucher: best.voucher || null,
  };
}
