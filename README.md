# Our Deal Watchlist

A shared Steam game deal tracker for Joel and Rashmi, powered by the
[IsThereAnyDeal](https://isthereanydeal.com) API.

- Prices only count stores selling **Steam keys** (Steam DRM), in each person's own currency (Joel: AUD, Rashmi: CAD).
- Shows current price, discount, all-time low and when it was last hit, last discount, sale frequency, cheapest store, Steam review score and the game's banner art.
- Search IsThereAnyDeal and add games, remove one or many at once, and select games to compare what they'd cost together.
- Separate logins for each person; "Added by" is recorded automatically.
- **Account settings** (Account button, top right): profile picture, display name, colour, country/currency, username and password, plus "sign out other devices".
- **Playability:** suggested from Steam's feature list: online co-op/PvP → a copy each; local co-op only + Remote Play Together → Remote Play; free → free; Friend's Pass list → one copy; no online play at all → a warning. Feature tags (Online co-op, Local co-op only, Remote Play Together…) show on each card. Each game says what you need to play together: *each needs a copy*, *one copy — Friend's Pass*, *one copy — Remote Play Together* (only offered for games that support it) or *free to play* (nothing to buy, but each of you still marks it once it's in your library). Remote Play only counts as playable while the shared **Controller available** switch (toolbar) is on, since the person joining needs a controller. It's suggested automatically (free games from Steam, Friend's Pass games from `friendsPassAppIds` in `tracker.config.js`) and you can override it. Mark who owns it; once the requirement is met the game moves to **Ready to play**, where prices are hidden and it's left out of totals.
- **Both prices:** each card shows every player's price in their own store and currency (with a converted figure), and for one-copy games says who it's cheaper for to buy.
- **Price alerts:** set a target price on any card (🔔). Once a day the app refreshes prices and sends a Discord message to whoever set up a webhook in Account: when a game you still need is at/under your target, or at its all-time low. Each drop alerts once.
- **Steam library:** link your Steam profile in Account and games you own are ticked automatically (needs `STEAM_API_KEY`, and your profile's *Game details* set to Public).
- **Notes:** a shared note per game (private games: only yours), showing who edited it last.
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
| `CRON_SECRET` | Random string (`npm run new-secret`). Vercel uses it to call the daily refresh/alerts job; nobody else can trigger it. |
| `STEAM_API_KEY` | *Optional.* Steam Web API key from steamcommunity.com/dev/apikey. Enables automatic "owns it" from your Steam libraries. |
| `REDIS_URL` *or* `KV_REST_API_URL` + `KV_REST_API_TOKEN` | Added automatically when you connect a database under Storage. Either "Redis" (Redis Cloud, gives `REDIS_URL`) or "Upstash for Redis" (gives the `KV_REST_API_*` pair) works. |

The `PASSWORD_HASH_*` variables are each person's **starting** password. Once someone changes
their password in Account settings, the new hash is stored in the database and the env var is ignored.

## One-time setup

1. **Database:** Vercel → this project → *Storage* → *Create* → **Redis** or **Upstash for Redis** (free plan) → connect it to the project.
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
- **Change your own details:** use the Account page; no redeploy needed.
- **Forgotten password:** run `npm run hash-password`, put the result in that person's `PASSWORD_HASH_*` env var and redeploy, then in your database's console run `DEL user:<id>` (`<id>` is `joel` or `rashmi`). That restores their starting username (`joel`/`rashmi`), name and colour too. Their games are kept; they will need to re-upload their picture.
- **Daily job:** `vercel.json` runs `/api/cron` once a day (20:00 UTC ≈ 7am Melbourne). Vercel's free plan allows one run a day and may start it any time within that hour. To run it by hand: `curl -H "Authorization: Bearer $CRON_SECRET" https://<your-site>/api/cron`.
- **If something breaks:** the page shows "Setup problem: …" for configuration issues (missing env var, wrong key, database not connected). It names the setting, never its value.
- **Rotate the API key:** replace `ITAD_API_KEY` in Vercel and redeploy. To sign everyone out, change `SESSION_SECRET`.
- **If IsThereAnyDeal changes its API:** all endpoint paths are in `api/_lib/itad.js`; the price maths is in `api/_lib/deals.js`, covered by `test/deals.test.js`.

## How the numbers are worked out

- **Current price:** cheapest current deal among stores whose DRM is Steam (Steam's own store always counts). If IsThereAnyDeal lists no Steam-key store, the price comes straight from Steam's public store API in your region; games Steam marks as free show as *Free to play*.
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
api/account.js    profile, picture, username, password, sign out other devices
api/avatar.js     serves profile pictures
api/settings.js   shared settings (controller switch)
api/cron.js       daily price refresh + alerts
api/_lib/         ITAD + Steam + exchange-rate clients, Redis clients (TCP + REST), auth, price maths, playability, alerts
tracker.config.js non-secret settings
test/             node:test unit + API tests (npm test)
```

No npm dependencies, so there is nothing to keep patched.
