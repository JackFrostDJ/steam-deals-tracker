// Exchange rates (Frankfurter, free, no key; European Central Bank data), cached 12h.
// Only used to say which of you it's cheaper for to buy a one-copy game.

import { cached } from './redis.js';

async function fetchRate(from, to) {
  const tries = [
    [`https://api.frankfurter.dev/v2/rates?base=${from}&quotes=${to}`, (b) => pick(b, to)],
    [`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`, (b) => b?.rates?.[to]],
  ];
  for (const [url, read] of tries) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) continue;
      const rate = Number(read(await res.json()));
      if (Number.isFinite(rate) && rate > 0) return rate;
    } catch { /* try next */ }
  }
  return null;
}

// v2 may answer with {rates:{CAD:x}}, [{quote:'CAD', rate:x}] or {quote, rate}.
function pick(body, to) {
  if (body?.rates?.[to] != null) return body.rates[to];
  const list = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : [body];
  const hit = list.find((r) => String(r?.quote || r?.symbol || '').toUpperCase() === to);
  return hit?.rate;
}

export async function rate(from, to) {
  if (!from || !to) return null;
  if (from === to) return 1;
  return cached(`cache:fx:${from}:${to}`, 12 * 3600, () => fetchRate(from, to)).catch(() => null);
}
