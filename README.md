# Our Deal Watchlist

A shared Steam game deal tracker for Joel and Rashmi, powered by the
[IsThereAnyDeal](https://isthereanydeal.com) API.

- Prices only count stores selling **Steam keys** (Steam DRM), in each person's own currency (Joel: AUD, Rashmi: CAD).
- Shows current price, discount, all-time low and when it was last hit, last discount, sale frequency, cheapest store, Steam review score and the game's banner art.
- Search IsThereAnyDeal and add games, remove one or many at once, and select games to compare what they'd cost together.
- Separate logins for each person; "Added by" is recorded automatically.
- **Private games:** switch on *Private* when adding (off by default), or use *Make private* / *Share* on any card you added. A private game is visible only to you: it is hidden from the other person's list, totals and search, and they can't delete or change it. Both of you can privately track the same game.

## How secrets are kept safe

The browser only ever talks to this app's own `/api/*` routes. The IsThereAnyDeal key,
password hashes, session secret and database token live **only** in Vercel environment
variables and are read on the server. Nothing secret is in this repo, and none of it is
sent to the browser (there's a test that checks this).

| Env var | What it is |
|---|---|
| `ITAD_API_KEY` | Your IsThereAnyDeal API key |
| `SESSION_SECRET` | Random string, 32+ chars, signs login cookies (`npm run new-secret`) |
| `PASSWORD_HASH_JOEL` | Joel's password hash (`npm run hash-password`) |
| `PASSWORD_HASH_RASHMI` | Rashmi's password hash |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Added automatically by the Upstash Redis integration |

## One-time setup

1. **Database:** Vercel → this project → *Storage* → *Create* → **Upstash for Redis** (free plan) → connect it to the project. This adds the `KV_REST_API_*` variables.
2. **Secrets:** on your computer, in this repo folder (Node 20+ needed, no `npm install` required):
   ```bash
   npm run new-secret        # copy output → SESSION_SECRET
   npm run hash-password     # type Joel's password → PASSWORD_HASH_JOEL
   npm run hash-password     # type Rashmi's password → PASSWORD_HASH_RASHMI
   ```
   Add those plus `ITAD_API_KEY` in Vercel → *Settings* → *Environment Variables* (Production).
3. **Redeploy** (Deployments → ⋯ → Redeploy), open the site, sign in as `joel` or `rashmi`.

Rashmi can also run `npm run hash-password` herself and send you only the hash, so you never see her password.

## Everyday maintenance

- **Change something:** edit, `npm test`, push to `main`. Vercel deploys automatically; pull requests get preview links.
- **Settings without code:** `tracker.config.js`: users and their countries, sale-frequency thresholds, the "near low" margin, cache times.
- **Add a person:** add them to `users` in `tracker.config.js`, then add their `PASSWORD_HASH_<NAME>` env var.
- **Reset a password:** run `npm run hash-password` and replace the env var, then redeploy.
- **Rotate the API key:** replace `ITAD_API_KEY` in Vercel and redeploy. To sign everyone out, change `SESSION_SECRET`.
- **If IsThereAnyDeal changes its API:** all endpoint paths are in `api/_lib/itad.js`; the price maths is in `api/_lib/deals.js`, covered by `test/deals.test.js`.

## How the numbers are worked out

- **Current price:** cheapest current deal among stores whose DRM is Steam.
- **Regular price / discount:** relative to Steam's own regular price.
- **All-time low:** lowest of those stores' recorded lows and the price history log.
- **Sale frequency:** number of Steam sales that *started* in the last 12 months: High ≥ 6, Medium ≥ 3, else Low.
- Responses are cached in Redis (prices 1 hour, history 12 hours, game info 7 days) to stay well inside IsThereAnyDeal's rate limits.

## Layout

```
public/           front end (plain HTML/CSS/JS, no build step)
api/session.js    sign in / out
api/games.js      list, add, make private/shared, batch remove
api/search.js     IsThereAnyDeal search
api/_lib/         ITAD client, Redis client, auth, price maths
tracker.config.js non-secret settings
test/             node:test unit + API tests (npm test)
```

No npm dependencies, so there is nothing to keep patched.
