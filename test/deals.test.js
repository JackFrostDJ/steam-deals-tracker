import { test } from 'node:test';
import assert from 'node:assert/strict';
import config from '../tracker.config.js';
import { summarize, countSaleStarts, frequencyLabel, pickThumbnail } from '../api/_lib/deals.js';

const P = (amount, currency = 'AUD') => ({ amount, amountInt: Math.round(amount * 100), currency });
const STEAM_DRM = [{ id: 61, name: 'Steam' }];
const deal = (shopId, name, price, regular, extra = {}) => ({
  shop: { id: shopId, name }, price: P(price), regular: P(regular), cut: Math.round((1 - price / regular) * 100),
  storeLow: P(extra.storeLow ?? price), drm: extra.drm ?? STEAM_DRM, url: `https://shop.example/${shopId}`, voucher: extra.voucher ?? null,
});
const NOW = Date.parse('2026-12-03T00:00:00Z');
const day = (iso) => new Date(iso).toISOString();
const hist = (shopId, iso, price, regular) => ({ timestamp: day(iso), shop: { id: shopId, name: 's' }, deal: { price: P(price), regular: P(regular), cut: Math.round((1 - price / regular) * 100) } });

test('ignores deals without Steam DRM and picks the cheapest Steam-key store', () => {
  const r = summarize({
    config, now: NOW,
    priceEntry: { deals: [
      deal(61, 'Steam', 59.95, 59.95, { storeLow: 11.98 }),
      deal(37, 'Humble', 40.00, 59.95, { storeLow: 14.00 }),
      deal(16, 'Epic', 5.00, 59.95, { drm: [{ id: 99, name: 'Epic' }] }), // not Steam → ignored
    ] },
  });
  assert.equal(r.available, true);
  assert.equal(r.current, 40);
  assert.equal(r.bestShop, 'Humble');
  assert.equal(r.regular, 59.95);
  assert.equal(r.cut, 33);
  assert.equal(r.low, 11.98);
  assert.equal(r.verdict, 'Decent, not the best');
});

test('full price → wait; at low → all-time low', () => {
  const full = summarize({ config, now: NOW, priceEntry: { deals: [deal(61, 'Steam', 22.95, 22.95, { storeLow: 11.47 })] } });
  assert.equal(full.onSale, false);
  assert.equal(full.verdict, 'Full price — wait');
  const atLow = summarize({ config, now: NOW, priceEntry: { deals: [deal(61, 'Steam', 3.0, 29.95, { storeLow: 3.0 })] } });
  assert.equal(atLow.verdict, 'All-time low!');
  assert.equal(atLow.nearLow, true);
});

test('unavailable when no Steam-key store sells it', () => {
  assert.deepEqual(summarize({ config, priceEntry: { deals: [] } }), { available: false });
  assert.deepEqual(summarize({ config, priceEntry: undefined }), { available: false });
});

test('history gives low date, last discount and frequency', () => {
  const history = [
    hist(61, '2025-06-01', 29.95, 29.95),
    hist(61, '2026-01-10', 7.48, 29.95), // sale 1 (also all-time low)
    hist(61, '2026-01-20', 29.95, 29.95),
    hist(61, '2026-06-25', 9.0, 29.95), // sale 2
    hist(61, '2026-07-09', 29.95, 29.95),
    hist(61, '2026-11-25', 12.0, 29.95), // sale 3
    hist(61, '2026-12-02', 29.95, 29.95),
    hist(37, '2026-10-01', 15.0, 29.95), // other store, not counted for frequency
  ];
  const r = summarize({ config, now: NOW, history, priceEntry: { deals: [deal(61, 'Steam', 29.95, 29.95, { storeLow: 8 })] } });
  assert.equal(r.low, 7.48);
  assert.equal(r.lowDate.slice(0, 10), '2026-01-10');
  assert.equal(r.lastDiscountDate.slice(0, 10), '2026-11-25');
  assert.equal(r.saleStarts12m, 3);
  assert.equal(r.frequency, 'Medium');
});

test('frequency thresholds and sale counting', () => {
  assert.equal(frequencyLabel(8, config.frequency), 'High');
  assert.equal(frequencyLabel(3, config.frequency), 'Medium');
  assert.equal(frequencyLabel(1, config.frequency), 'Low');
  // two consecutive discounted rows are one sale, not two
  const h = [hist(61, '2026-03-01', 10, 20), hist(61, '2026-03-03', 8, 20), hist(61, '2026-03-10', 20, 20)];
  assert.equal(countSaleStarts(h, 61, 0), 1);
});

test('rejects non-https buy links and picks a banner thumbnail', () => {
  const d = deal(61, 'Steam', 5, 10); d.url = 'javascript:alert(1)';
  assert.equal(summarize({ config, priceEntry: { deals: [d] } }).bestUrl, null);
  assert.equal(pickThumbnail({ boxart: 'b', banner400: 'x' }), 'x');
  assert.equal(pickThumbnail({}), null);
});

test("Steam's own store counts even when its DRM list is empty", () => {
  const r = summarize({ config, now: NOW, priceEntry: { deals: [
    deal(61, 'Steam', 13.48, 22.45, { drm: [], storeLow: 11.22 }),
    deal(16, 'Epic', 5, 22.45, { drm: [{ id: 99 }] }),
  ] } });
  assert.equal(r.available, true);
  assert.equal(r.bestShop, 'Steam');
  assert.equal(r.current, 13.48);
});

test('falls back to the Steam store price when no Steam-key store is listed', () => {
  const steam = { appid: 413150, isFree: false, price: { currency: 'CAD', current: 10.49, regular: 17.49, cut: 40 } };
  const r = summarize({ config, now: NOW, steam, priceEntry: { deals: [deal(16, 'Epic', 5, 17.49, { drm: [{ id: 99 }] })] } });
  assert.equal(r.available, true);
  assert.equal(r.currency, 'CAD');
  assert.equal(r.current, 10.49);
  assert.equal(r.cut, 40);
  assert.equal(r.bestUrl, 'https://store.steampowered.com/app/413150/');
});

test('free games are free, not unavailable', () => {
  const r = summarize({ config, steam: { appid: 570, isFree: true, price: null }, priceEntry: { deals: [] } });
  assert.equal(r.available, true);
  assert.equal(r.free, true);
  assert.equal(r.verdict, 'Free to play');
  const zero = summarize({ config, priceEntry: { deals: [deal(61, 'Steam', 0, 0, { drm: [] })] } });
  assert.equal(zero.free, true);
});
