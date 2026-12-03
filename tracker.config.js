// Everything in this file is safe to commit: no secrets here.
// Secrets (API key, password hashes, session secret, Redis token) live in
// Vercel → Project → Settings → Environment Variables. See README.md.

export default {
  // Who can sign in. `id` is the username typed on the login screen.
  // Each user's password hash lives in the env var named by `passwordEnv`.
  // `country` decides the currency they see (ISO 3166-1 alpha-2).
  users: [
    { id: 'joel', name: 'Joel', country: 'AU', color: '#F5B544', passwordEnv: 'PASSWORD_HASH_JOEL' },
    { id: 'rashmi', name: 'Rashmi', country: 'CA', color: '#3CC6B0', passwordEnv: 'PASSWORD_HASH_RASHMI' },
  ],

  // Only deals that activate on Steam count. 61 is Steam's DRM id on IsThereAnyDeal.
  steamDrmId: 61,
  // Steam's own store id, used for "last discount" and sale frequency.
  steamShopId: 61,

  // Sale frequency = Steam discounts started in the last 12 months.
  frequency: { high: 6, medium: 3 }, // >= high → High, >= medium → Medium, else Low

  // Steam app ids of games with a Friend's Pass (one owner can invite a friend for free).
  // Used only to suggest "one copy is enough"; you can always change it per game.
  // 1426210 = It Takes Two, 2001120 = Split Fiction. Add more as you find them.
  friendsPassAppIds: [1426210, 2001120],

  // A price counts as "near the low" when within this fraction of the all-time low.
  nearLowMargin: 0.10,

  // How long IsThereAnyDeal responses are cached (seconds). Keeps us well under rate limits.
  cacheSeconds: {
    info: 7 * 24 * 3600,
    prices: 60 * 60,
    history: 12 * 3600,
    search: 24 * 3600,
    owned: 6 * 3600, // Steam library ownership
  },

  sessionDays: 30,
  maxGames: 200,
};
