// Price alerts, sent to each person's own Discord webhook (set in Account settings).
// An alert fires when a game you still need to buy is at or below your target price,
// or (if you leave "all-time lows" on) when it hits its all-time low. Each game alerts
// once per drop: it only alerts again if the price falls further, or after the sale ends.

import { redis, getJSON, setJSON } from './redis.js';
import { listVisible, enrich } from './games.js';

export const WEBHOOK_PATTERN = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;

export async function sendDiscord(webhook, content) {
  if (!WEBHOOK_PATTERN.test(String(webhook || ''))) throw Object.assign(new Error('Not a Discord webhook link'), { status: 400 });
  const res = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'Deal Watchlist', content: content.slice(0, 1900), allowed_mentions: { parse: [] } }),
  });
  if (!res.ok) throw Object.assign(new Error(`Discord refused the message (${res.status}). Check the webhook link.`), { status: 400 });
}

const fmt = (n, cur) => new Intl.NumberFormat('en', { style: 'currency', currency: cur || 'USD' }).format(n);

// Does this person still have to pay for it?
function viewerMustBuy(g, userId) {
  if (g.play.playable || !g.deal?.available || g.deal.free) return false;
  if (g.play.requirement === 'each') return g.play.needs.includes(userId);
  return g.play.owners.length === 0; // one-copy games: either of you could buy
}

export function alertReasons(g, user) {
  const d = g.deal;
  const reasons = [];
  if (g.myTarget != null && d.current <= g.myTarget + 0.005) reasons.push(`at or under your target ${fmt(g.myTarget, d.currency)}`);
  if (user.alertOnLows && d.onSale && d.current <= d.low + 0.005) reasons.push('all-time low');
  return reasons;
}

export async function runAlertsFor(user, users, settings) {
  if (!user.discordWebhook) return { user: user.id, sent: 0, skipped: 'no webhook' };
  const games = await enrich(await listVisible(user), user, users, settings);
  const lines = [];
  for (const g of games) {
    const key = `alerted:${user.id}:${g.id}`;
    const reasons = viewerMustBuy(g, user.id) ? alertReasons(g, user) : [];
    if (!reasons.length) { await redis('DEL', key).catch(() => {}); continue; } // reset so the next drop alerts again
    const prev = await getJSON(key).catch(() => null);
    if (prev && g.deal.current >= prev.price - 0.005) continue; // already told you about this price
    lines.push(`• **${g.title}** — ${fmt(g.deal.current, g.deal.currency)} (-${g.deal.cut}%) at ${g.deal.bestShop}: ${reasons.join(', ')}${g.deal.bestUrl ? `\n  <${g.deal.bestUrl}>` : ''}`);
    await setJSON(key, { price: g.deal.current, at: new Date().toISOString() }, 60 * 24 * 3600);
  }
  if (lines.length) await sendDiscord(user.discordWebhook, `🎮 Deal alert for ${user.name}\n${lines.join('\n')}`);
  return { user: user.id, sent: lines.length };
}
