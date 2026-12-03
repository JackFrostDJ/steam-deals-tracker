// Front end for the shared deal tracker. Plain JS, no build step.
// It only talks to this site's own /api routes; the IsThereAnyDeal key never reaches the browser.

const app = document.getElementById('app');
const state = {
  user: null, people: [], countries: [], view: 'list', settings: { controllerAvailable: false }, games: [], loading: false, error: '',
  query: '', filter: 'all', sort: 'added',
  selected: new Set(),
  showAdd: false, addQuery: '', addPrivate: false, results: [], searching: false,
};

// ---------- helpers ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}
const svg = (path, size = 18) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = path; // static, trusted icon paths only
  return s;
};
const ICON = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  pad: '<path d="M6 11h4M8 9v4"/><circle cx="15.5" cy="10.5" r=".6" fill="currentColor"/><circle cx="17.5" cy="12.5" r=".6" fill="currentColor"/><path d="M17.3 5H6.7a4 4 0 0 0-4 3.6L2 15.4a2.6 2.6 0 0 0 4.7 1.8L8.5 15h7l1.8 2.2a2.6 2.6 0 0 0 4.7-1.8l-.7-6.8A4 4 0 0 0 17.3 5z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
};
// If a thumbnail fails to load, swap in the initials placeholder.
const img = (src, alt, fallbackText = '') => h('img', { src, alt, loading: 'lazy', onerror: (e) => e.currentTarget.replaceWith(h('span', { class: 'ph' }, fallbackText)) });
const safeUrl = (u) => (typeof u === 'string' && u.startsWith('https://') ? u : null);
const initials = (t) => String(t).replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const locale = () => (state.user?.country === 'CA' ? 'en-CA' : state.user?.country === 'AU' ? 'en-AU' : undefined);
const money = (n, cur = state.user?.currency || 'USD') => (n == null ? '—' : new Intl.NumberFormat(locale(), { style: 'currency', currency: cur }).format(n));
const date = (iso) => (iso ? new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
function avatar(p, size = 36, extraClass = '') {
  if (!p) return h('span');
  const el = h('span', { class: `avatar ${extraClass}`, style: `width:${size}px;height:${size}px;background:${p.color};font-size:${Math.round(size * 0.42)}px`, title: p.name }, (p.name || '?')[0].toUpperCase());
  if (p.avatarUrl) el.replaceChildren(h('img', { src: p.avatarUrl, alt: '', onerror: (e) => e.currentTarget.replaceWith((p.name || '?')[0].toUpperCase()) }));
  return el;
}
const personName = (id) => state.people.find((p) => p.id === id)?.name || id || '—';

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.method && opts.method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : opts.method && opts.method !== 'GET' ? '{}' : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/session') { state.user = null; render(); }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
function toast(msg) {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts', class: 'toasts', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  box.append(t);
  setTimeout(() => t.remove(), 3500);
}

// ---------- data ----------
async function loadGames() {
  state.loading = true; state.error = ''; render();
  try {
    const { games, settings } = await api('/api/games');
    state.games = games;
    if (settings) state.settings = settings;
    const keys = new Set(games.map((g) => g.key));
    state.selected = new Set([...state.selected].filter((k) => keys.has(k)));
  } catch (e) { state.error = e.message; }
  state.loading = false; render();
}

let searchTimer;
function onAddInput(e) {
  state.addQuery = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const q = state.addQuery.trim();
    if (q.length < 2) { state.results = []; renderAdd(); return; }
    state.searching = true; renderAdd();
    try { state.results = (await api(`/api/search?q=${encodeURIComponent(q)}`)).results; }
    catch (err) { toast(err.message); }
    state.searching = false; renderAdd();
  }, 350);
}
async function addGame(id, btn) {
  btn.disabled = true; btn.textContent = 'Adding…';
  try {
    await api('/api/games', { method: 'POST', body: { id, private: state.addPrivate } });
    state.results = state.results.map((r) => (r.id === id ? { ...r, tracked: true } : r));
    toast(state.addPrivate ? 'Added to your private list' : 'Added to the shared list');
    await loadGames();
  } catch (e) { toast(e.message); btn.disabled = false; btn.textContent = 'Add to list'; }
}
async function removeGames(keys) {
  const picked = state.games.filter((g) => keys.includes(g.key));
  const names = picked.map((g) => g.title);
  const ids = picked.map((g) => g.id);
  const dlg = document.getElementById('confirm');
  document.getElementById('confirm-title').textContent = keys.length === 1 ? 'Remove this game?' : `Remove ${keys.length} games?`;
  const sharedCount = picked.filter((g) => !g.private).length;
  document.getElementById('confirm-body').textContent = `${names.join(', ')} will be removed${sharedCount ? ' for both of you' : ' from your private list'}.`;
  dlg.returnValue = '';
  dlg.showModal();
  const answer = await new Promise((r) => dlg.addEventListener('close', () => r(dlg.returnValue), { once: true }));
  if (answer !== 'ok') return;
  try {
    await api('/api/games', { method: 'DELETE', body: { keys } });
    keys.forEach((k) => state.selected.delete(k));
    state.results = state.results.map((r) => (ids.includes(r.id) ? { ...r, tracked: false } : r));
    toast(keys.length === 1 ? 'Removed' : `Removed ${keys.length} games`);
    await loadGames();
  } catch (e) { toast(e.message); }
}

async function setController(on, el) {
  el.disabled = true;
  try {
    const { settings } = await api('/api/settings', { method: 'PATCH', body: { controllerAvailable: on } });
    state.settings = settings;
    toast(on ? 'Controller on: Remote Play games now count as playable' : 'Controller off: Remote Play no longer counts');
    await loadGames();
  } catch (e) { toast(e.message); el.disabled = false; }
}

async function setPlay(g, play) {
  try {
    await api('/api/games', { method: 'PATCH', body: { key: g.key, play } });
    const before = g.play.playable;
    await loadGames();
    const now = state.games.find((x) => x.key === g.key);
    if (now && now.play.playable !== before) toast(now.play.playable ? `${g.title} is playable — moved to Ready to play` : `${g.title} moved back to the buying list`);
  } catch (e) { toast(e.message); }
}

async function setPrivate(g, makePrivate, btn) {
  btn.disabled = true;
  try {
    const { key } = await api('/api/games', { method: 'PATCH', body: { key: g.key, private: makePrivate } });
    if (state.selected.delete(g.key)) state.selected.add(key);
    toast(makePrivate ? `${g.title} is now private — only you can see it` : `${g.title} is now shared`);
    await loadGames();
  } catch (e) { toast(e.message); btn.disabled = false; }
}

// ---------- views ----------
function renderLogin(err = '') {
  const user = h('input', { id: 'u', name: 'username', autocomplete: 'username', required: true, autocapitalize: 'none' });
  const pass = h('input', { id: 'p', name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const msg = h('p', { class: 'error', role: 'alert' }, err);
  const form = h('form', {
    class: 'login',
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        const data = await api('/api/session', { method: 'POST', body: { username: user.value, password: pass.value } });
        state.user = data.user; state.people = data.people; state.countries = data.countries || []; state.steamApi = Boolean(data.steamApi);
        render(); loadGames();
      } catch (er) { msg.textContent = er.message; }
    },
  },
  h('div', { class: 'eyebrow' }, svg(ICON.tag, 16), 'Steam deal tracker'),
  h('h1', {}, 'Sign in'),
  h('label', { for: 'u' }, 'Username', user),
  h('label', { for: 'p' }, 'Password', pass),
  msg,
  h('button', { class: 'btn primary', type: 'submit' }, 'Sign in'));
  app.replaceChildren(form);
  user.focus();
}

const isReady = (g) => Boolean(g.play?.playable);
const toBuy = () => state.games.filter((g) => !isReady(g));

function searchMatch(g) {
  const q = state.query.trim().toLowerCase();
  return !q || g.title.toLowerCase().includes(q);
}

function readyView() {
  return state.games.filter((g) => isReady(g) && searchMatch(g) && (state.filter !== 'private' || g.private) && (state.filter !== 'shared' || !g.private))
    .sort((a, b) => a.title.localeCompare(b.title));
}

function computeView() {
  let list = toBuy().filter(searchMatch);
  if (state.filter === 'sale') list = list.filter((g) => g.deal?.onSale);
  if (state.filter === 'low') list = list.filter((g) => g.deal?.nearLow);
  if (state.filter === 'private') list = list.filter((g) => g.private);
  if (state.filter === 'shared') list = list.filter((g) => !g.private);
  const by = {
    added: (a, b) => String(b.addedAt).localeCompare(String(a.addedAt)),
    discount: (a, b) => (b.deal?.cut ?? -1) - (a.deal?.cut ?? -1),
    cheapest: (a, b) => (a.deal?.current ?? 1e9) - (b.deal?.current ?? 1e9),
    title: (a, b) => a.title.localeCompare(b.title),
  }[state.sort];
  return [...list].sort(by);
}

function sum(games, key) { return games.reduce((t, g) => t + (g.deal?.available && !g.deal.free ? g.deal[key] : 0), 0); }

function renderStats() {
  const g = toBuy();
  const ready = state.games.length - g.length;
  const total = sum(g, 'current'), full = sum(g, 'regular');
  const tile = (label, value, color, sub) => h('div', { class: 'stat' },
    h('span', { class: 'small muted' }, label), h('b', { style: color ? `color:${color}` : '' }, value), sub && h('span', { class: 'small muted' }, sub));
  return h('section', { class: 'stats', 'aria-label': 'Summary' },
    tile('Still to buy', g.length, null, `${ready} ready to play`),
    tile('On sale right now', g.filter((x) => x.deal?.onSale).length, 'var(--amber)'),
    tile('Near their all-time low', g.filter((x) => x.deal?.nearLow).length, 'var(--teal)'),
    tile('Buy the lot today', money(total), null, `saving ${money(full - total)} vs full price`));
}

function renderToolbar() {
  const filters = [['all', 'All'], ['sale', 'On sale'], ['low', 'Near lowest'], ['shared', 'Shared'], ['private', 'Private']];
  const visible = [...computeView(), ...readyView()];
  const allSelected = visible.length > 0 && visible.every((g) => state.selected.has(g.key));
  return h('div', { class: 'row toolbar' },
    h('label', { class: 'field', for: 'q' }, svg(ICON.search), h('span', { class: 'sr' }, 'Search your list'),
      h('input', { id: 'q', type: 'search', placeholder: 'Search your list…', value: state.query,
        oninput: (e) => { state.query = e.target.value; renderList(); } })),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Filter' },
      filters.map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(state.filter === k), onclick: () => { state.filter = k; render(); } }, label))),
    h('label', { class: 'sr', for: 'sort' }, 'Sort'),
    h('select', { id: 'sort', class: 'sort', onchange: (e) => { state.sort = e.target.value; renderList(); } },
      [['added', 'Recently added'], ['discount', 'Biggest discount'], ['cheapest', 'Cheapest now'], ['title', 'A–Z']]
        .map(([v, l]) => h('option', { value: v, selected: state.sort === v }, l))),
    h('button', { type: 'button', class: 'btn', onclick: () => {
      if (allSelected) visible.forEach((g) => state.selected.delete(g.key)); else visible.forEach((g) => state.selected.add(g.key));
      render();
    } }, allSelected ? 'Clear selection' : 'Select all'),
    h('label', { class: 'switch ctrl', title: 'Shared with everyone. Remote Play Together needs a controller for the person joining.' },
      h('input', { id: 'ctrl', type: 'checkbox', role: 'switch', checked: state.settings.controllerAvailable, onchange: (e) => setController(e.target.checked, e.target) }),
      h('span', { class: 'track', 'aria-hidden': 'true' }),
      svg(ICON.pad, 20), h('span', { style: 'font-weight:600;font-size:14px' }, 'Controller available')),
    h('button', { type: 'button', class: 'btn primary', 'aria-expanded': String(state.showAdd), onclick: () => { state.showAdd = !state.showAdd; render(); if (state.showAdd) document.getElementById('addq')?.focus(); } },
      svg(ICON.plus), state.showAdd ? 'Close' : 'Add game'));
}

function renderAdd() {
  const box = document.getElementById('addbox');
  if (!box) return;
  const list = box.querySelector('.results');
  const items = state.results.map((r) => h('div', { class: 'result' },
    safeUrl(r.thumbnail) ? img(safeUrl(r.thumbnail), '') : h('span', { class: 'ph' }),
    h('div', { class: 'grow' }, h('strong', {}, r.title), h('span', { class: 'small muted' }, r.type || 'game')),
    r.tracked ? h('span', { class: 'small muted' }, 'On your list')
      : h('button', { type: 'button', class: 'btn outline', onclick: (e) => addGame(r.id, e.currentTarget) }, 'Add to list')));
  const note = state.searching ? h('p', { class: 'muted small' }, 'Searching IsThereAnyDeal…')
    : state.addQuery.trim().length >= 2 && !items.length ? h('p', { class: 'muted small' }, 'No matches.') : null;
  list.replaceChildren(...items, ...(note ? [note] : []));
}

function addPanel() {
  return h('section', { id: 'addbox', class: 'add', 'aria-label': 'Add a game' },
    h('div', { class: 'row', style: 'justify-content:space-between' },
      h('h2', { style: 'font-size:20px' }, 'Add a game from IsThereAnyDeal'),
      h('span', { class: 'small muted' }, 'Prices only count stores selling Steam keys')),
    h('label', { class: 'field', for: 'addq' }, svg(ICON.search), h('span', { class: 'sr' }, 'Search games'),
      h('input', { id: 'addq', type: 'search', placeholder: 'Type a game title…', value: state.addQuery, oninput: onAddInput, autocomplete: 'off' })),
    h('label', { class: 'switch' },
      h('input', { id: 'addpriv', type: 'checkbox', role: 'switch', checked: state.addPrivate, onchange: (e) => { state.addPrivate = e.target.checked; render(); } }),
      h('span', { class: 'track', 'aria-hidden': 'true' }),
      h('span', {}, h('strong', {}, 'Private'), h('span', { class: 'small muted' },
        state.addPrivate ? ' — games you add now are only visible to you' : ' — off: games you add are shared with everyone'))),
    h('div', { class: 'results', style: 'display:flex;flex-direction:column;gap:8px' }));
}

function card(g) {
  const d = g.deal || {};
  const dm = (n) => money(n, d.currency || state.user.currency);
  const sel = state.selected.has(g.key);
  const mine = g.addedBy === state.user.id;
  const thumb = safeUrl(g.thumbnail);
  const barPct = d.available && d.regular > d.low ? Math.max(3, Math.min(100, Math.round(((d.current - d.low) / (d.regular - d.low)) * 100))) : 100;
  const verdictClass = !d.onSale ? 'wait' : d.nearLow ? 'good' : 'ok';
  const meta = [g.releaseYear, ...(g.tags || [])].filter(Boolean).join(' · ');
  return h('article', { class: `card${sel ? ' selected' : ''}${g.private ? ' private' : ''}` },
    h('div', { class: 'thumb' },
      thumb ? img(thumb, `${g.title} banner`, initials(g.title)) : h('span', { class: 'ph' }, initials(g.title)),
      h('label', { class: 'pick' }, h('input', { type: 'checkbox', checked: sel, onchange: (e) => { e.target.checked ? state.selected.add(g.key) : state.selected.delete(g.key); render(); } }),
        h('span', {}, sel ? 'Selected' : 'Select'), h('span', { class: 'sr' }, g.title)),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': `Remove ${g.title}`, onclick: () => removeGames([g.key]) }, svg(ICON.trash)),
      g.private ? h('span', { class: 'privbadge' }, svg(ICON.lock, 14), 'Private') : null,
      d.onSale ? h('span', { class: 'badge' }, `-${d.cut}%`) : d.free ? h('span', { class: 'badge free' }, 'Free') : null),
    h('div', { class: 'body' },
      h('div', { class: 'titlerow' },
        h('div', { style: 'min-width:0' }, h('h3', { style: 'font-size:21px' }, g.title), meta && h('span', { class: 'small muted' }, meta)),
        d.available && !d.free ? h('span', { class: `pill ${d.frequency}`, title: `${d.saleStarts12m} Steam sales in the last 12 months` }, `${d.frequency} sale freq.`) : null),
      d.free ? h('p', { class: 'verdict good', style: 'margin:0' }, 'Free to play on Steam') : d.available ? [
        h('div', { class: 'price' }, h('span', { class: 'now' }, dm(d.current)), d.onSale ? h('s', {}, dm(d.regular)) : null,
          h('span', { class: `verdict ${verdictClass}` }, d.verdict)),
        h('div', {}, h('div', { class: 'bar', role: 'img', 'aria-label': `Price is ${barPct}% of the way from all-time low to full price` }, h('span', { style: `width:${barPct}%` })),
          h('div', { class: 'barlabels' }, h('span', {}, `Lowest ${dm(d.low)}`), h('span', {}, `Full ${dm(d.regular)}`))),
        h('dl', { class: 'facts' },
          fact('Regular price', dm(d.regular)),
          fact('Discount now', d.onSale ? `-${d.cut}%` : 'None'),
          fact('All-time low', `${dm(d.low)} (-${d.lowCut}%)`),
          fact('Last at that low', date(d.lowDate)),
          fact('Last discount', d.onSale ? 'On sale now' : date(d.lastDiscountDate)),
          fact('Cheapest at', d.bestShop + (d.voucher ? ` (code ${d.voucher})` : '')),
          g.steamReview != null ? fact('Steam reviews', `${g.steamReview}% positive`) : null,
          fact('Steam sales / year', String(d.saleStarts12m))),
      ] : h('p', { class: 'muted' }, 'No store is selling a Steam key for this game right now.'),
      priceCompare(g),
      playBlock(g),
      extras(g),
      h('div', { class: 'foot' },
        h('span', { class: 'row', style: 'gap:10px' },
          h('span', { class: 'row', style: 'gap:8px' }, g.private ? 'Only you can see this'
            : [avatar(state.people.find((p) => p.id === g.addedBy), 22), h('span', {}, 'Added by ', h('strong', { style: 'color:var(--text)' }, personName(g.addedBy)))]),
          mine ? h('button', { type: 'button', class: 'linkbtn', onclick: (e) => setPrivate(g, !g.private, e.currentTarget) },
            svg(g.private ? ICON.users : ICON.lock, 14), g.private ? 'Share' : 'Make private') : null),
        h('span', { class: 'row', style: 'gap:14px' },
          d.bestUrl ? h('a', { href: d.bestUrl, target: '_blank', rel: 'noopener noreferrer' }, `Buy at ${d.bestShop}`) : null,
          h('a', { href: safeUrl(g.itadUrl) || '#', target: '_blank', rel: 'noopener noreferrer' }, 'IsThereAnyDeal')))));
}
const REQ_LABEL = {
  each: 'Each of us needs a copy',
  friendspass: "One copy — Friend's Pass",
  remoteplay: 'One copy — Remote Play (needs controller)',
  free: 'Free to play',
};

function ownLabel(person, owns, free) {
  const me = person.id === state.user.id;
  if (free) return me ? (owns ? 'You have it' : "You don't have it") : (owns ? `${person.name} has it` : `${person.name} doesn't have it`);
  if (me) return owns ? 'You own it' : "You don't own it";
  return owns ? `${person.name} owns it` : `${person.name} doesn't own it`;
}

function playBlock(g, compact = false) {
  const p = g.play;
  if (!p) return null;
  const selId = `req-${g.key}`;
  const select = h('select', { id: selId, class: 'reqsel', title: p.suggestedReason, onchange: (e) => setPlay(g, { requirement: e.target.value === 'auto' ? null : e.target.value }) },
    h('option', { value: 'auto', selected: !p.custom }, `Auto: ${REQ_LABEL[p.suggested]}`),
    Object.entries(REQ_LABEL)
      .filter(([v]) => v !== 'remoteplay' || p.remotePlayTogether || p.requirement === 'remoteplay')
      .map(([v, l]) => h('option', { value: v, selected: p.custom && p.requirement === v }, l)));
  const chips = h('div', { class: 'row', style: 'gap:8px', role: 'group', 'aria-label': 'Who owns it' },
    p.players.map((id) => {
      const person = state.people.find((x) => x.id === id) || { id, name: id, color: '#888' };
      const owns = p.owners.includes(id);
      const fromSteam = (p.autoOwners || []).includes(id);
      return h('button', { type: 'button', class: `chip${owns ? ' on' : ''}`, 'aria-pressed': String(owns), disabled: fromSteam,
        title: fromSteam ? 'Found in their Steam library' : null,
        onclick: () => setPlay(g, { owners: owns ? p.owners.filter((o) => o !== id && !(p.autoOwners || []).includes(o)) : [...p.owners.filter((o) => !(p.autoOwners || []).includes(o)), id] }) },
        avatar(person, 22), ownLabel(person, owns, p.requirement === 'free'),
        fromSteam ? h('span', { class: 'steamtag' }, 'Steam') : owns ? svg(ICON.check, 14) : null);
    }));
  const tags = p.tags?.length ? h('div', { class: 'tags', 'aria-label': 'Steam features' }, p.tags.map((t) => h('span', { class: 'tag' }, t))) : null;
  let hint = null;
  if (p.blocker === 'controller') {
    hint = h('p', { class: 'small warn', style: 'margin:0' }, svg(ICON.pad, 16),
      ' Remote Play needs a controller for the person joining. Switch on “Controller available” at the top once you have one.');
  } else if (p.warning === 'no-online') {
    hint = h('p', { class: 'small warn', style: 'margin:0' }, '⚠ Steam lists no online play or Remote Play Together, so you may not be able to play this together from different countries.');
  } else if (!compact && p.requirement === 'remoteplay') {
    hint = h('p', { class: 'small muted', style: 'margin:0' }, 'Streamed from the owner’s PC, so AU ↔ CA lag may be noticeable.');
  }
  return h('div', { class: `play${p.playable ? ' ok' : ''}` },
    h('div', { class: 'row', style: 'justify-content:space-between;gap:8px' },
      h('strong', { style: 'font-size:14px' }, p.playable ? [svg(ICON.check, 15), ' Playable'] : 'Playability'),
      h('span', { class: `small ${p.playable ? 'okmsg' : 'muted'}` }, p.summary)),
    tags,
    h('label', { class: 'sr', for: selId }, 'What you need to play together'), select,
    chips, hint);
}

// Everyone's price in their own store, and who should buy a one-copy game.
function priceCompare(g) {
  const list = (g.prices || []).filter((x) => x.available);
  if (list.length < 2 || g.deal?.free) return null;
  const fmt = (x) => (x.free ? 'Free' : money(x.current, x.currency));
  const rows = list.map((x) => {
    const me = x.userId === state.user.id;
    const approx = !me && x.inViewerCurrency != null && x.currency !== state.user.currency ? ` ≈ ${money(x.inViewerCurrency)}` : '';
    return h('span', { class: `pp${g.cheapestFor === x.userId ? ' best' : ''}` },
      avatar(state.people.find((p) => p.id === x.userId), 18), `${me ? 'You' : x.name}: `, h('strong', {}, fmt(x)), approx,
      x.onSale ? h('span', { class: 'muted' }, ` (-${x.cut}%)`) : null);
  });
  const who = g.cheapestFor ? state.people.find((p) => p.id === g.cheapestFor) : null;
  return h('div', { class: 'compare' }, h('div', { class: 'row', style: 'gap:6px 16px' }, rows),
    who ? h('p', { class: 'small okmsg', style: 'margin:0' }, `Cheaper for ${who.id === state.user.id ? 'you' : who.name} to buy — only one copy is needed.`) : null);
}

// Price alert + notes, folded away so cards stay short.
function extras(g, { alert = true } = {}) {
  const d = g.deal || {};
  const out = [];
  if (alert && d.available && !d.free) {
    const id = `tgt-${g.key}`;
    const inp = h('input', { id, type: 'number', min: '0', step: '0.01', inputmode: 'decimal', placeholder: d.low ? d.low.toFixed(2) : '', value: g.myTarget ?? '' });
    const save = async (val) => {
      try {
        await api('/api/games', { method: 'PATCH', body: { key: g.key, target: val === '' ? null : Number(val) } });
        toast(val === '' ? 'Alert removed' : `You'll be alerted at ${money(Number(val), d.currency)} or less`);
        await loadGames();
      } catch (e) { toast(e.message); }
    };
    const hasHook = state.user.alerts?.discord;
    out.push(h('details', { class: 'extra' },
      h('summary', {}, '🔔 ', g.myTarget != null ? `Alert at ${money(g.myTarget, d.currency)}` : 'Price alert'),
      h('form', { class: 'row', style: 'gap:8px;margin-top:10px', onsubmit: (e) => { e.preventDefault(); save(inp.value.trim()); } },
        h('label', { for: id, class: 'small muted' }, `Alert me at or under (${d.currency || state.user.currency})`), inp,
        h('button', { class: 'btn', type: 'submit' }, 'Save'),
        g.myTarget != null ? h('button', { class: 'btn ghost', type: 'button', onclick: () => save('') }, 'Remove') : null),
      !hasHook ? h('p', { class: 'small warn', style: 'margin:8px 0 0' }, 'Add your Discord webhook in Account to receive alerts.') : null));
  }
  const n = g.notes;
  const ta = h('textarea', { id: `note-${g.key}`, rows: '3', maxlength: '1000', placeholder: g.private ? 'Private note' : 'Shared note, e.g. “wait for the summer sale”' }, n?.text || '');
  out.push(h('details', { class: 'extra' },
    h('summary', {}, '📝 ', n?.text ? `Note: ${n.text.length > 40 ? n.text.slice(0, 40) + '…' : n.text}` : 'Add a note'),
    h('form', { style: 'display:flex;flex-direction:column;gap:8px;margin-top:10px', onsubmit: async (e) => {
      e.preventDefault();
      try { await api('/api/games', { method: 'PATCH', body: { key: g.key, notes: ta.value } }); toast('Note saved'); await loadGames(); }
      catch (er) { toast(er.message); }
    } },
      h('label', { class: 'sr', for: `note-${g.key}` }, 'Note'), ta,
      h('div', { class: 'row', style: 'justify-content:space-between' },
        n?.text ? h('span', { class: 'small muted' }, `Last edited by ${personName(n.by)} · ${date(n.at)}`) : h('span'),
        h('button', { class: 'btn', type: 'submit' }, 'Save note')))));
  return h('div', { class: 'extras' }, out);
}

function readyCard(g) {
  const sel = state.selected.has(g.key);
  const thumb = safeUrl(g.thumbnail);
  return h('article', { class: `card ready${sel ? ' selected' : ''}${g.private ? ' private' : ''}` },
    h('div', { class: 'thumb' },
      thumb ? img(thumb, `${g.title} banner`, initials(g.title)) : h('span', { class: 'ph' }, initials(g.title)),
      h('label', { class: 'pick' }, h('input', { type: 'checkbox', checked: sel, onchange: (e) => { e.target.checked ? state.selected.add(g.key) : state.selected.delete(g.key); render(); } }),
        h('span', {}, sel ? 'Selected' : 'Select'), h('span', { class: 'sr' }, g.title)),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': `Remove ${g.title}`, onclick: () => removeGames([g.key]) }, svg(ICON.trash)),
      g.private ? h('span', { class: 'privbadge' }, svg(ICON.lock, 14), 'Private') : null,
      h('span', { class: 'badge ok' }, svg(ICON.check, 14), ' Playable')),
    h('div', { class: 'body' },
      h('h3', { style: 'font-size:19px' }, g.title),
      playBlock(g, true),
      extras(g, { alert: false }),
      h('div', { class: 'foot' },
        h('a', { href: g.deal?.bestUrl || safeUrl(g.itadUrl) || '#', target: '_blank', rel: 'noopener noreferrer' }, 'Open store page'),
        h('a', { href: safeUrl(g.itadUrl) || '#', target: '_blank', rel: 'noopener noreferrer' }, 'IsThereAnyDeal'))));
}

const fact = (dt, dd) => h('div', {}, h('dt', {}, dt), h('dd', {}, dd));

function renderList() {
  const holder = document.getElementById('list');
  if (!holder) return;
  const view = computeView();
  if (state.loading && !state.games.length) return holder.replaceChildren(h('p', { class: 'empty' }, 'Fetching prices…'));
  if (state.error) return holder.replaceChildren(h('p', { class: 'empty error' }, state.error));
  const ready = readyView();
  if (!state.games.length) return holder.replaceChildren(h('p', { class: 'empty' }, 'Your list is empty. Use “Add game” to start.'));
  holder.replaceChildren(
    h('h2', { class: 'sechead' }, `To buy (${view.length})`),
    view.length ? h('section', { class: 'grid', 'aria-label': 'Games to buy' }, view.map(card))
      : h('p', { class: 'empty' }, toBuy().length ? 'Nothing matches. Clear the search or filter.' : 'Nothing left to buy. Everything on your list is playable!'),
    h('details', { class: 'readysec', open: state.readyOpen !== false, ontoggle: (e) => { state.readyOpen = e.currentTarget.open; } },
      h('summary', {}, h('h2', { class: 'sechead', style: 'display:inline' }, `Ready to play (${ready.length})`),
        h('span', { class: 'small muted' }, ' — everyone who needs it has it, so prices are hidden')),
      ready.length ? h('section', { class: 'grid', 'aria-label': 'Ready to play' }, ready.map(readyCard))
        : h('p', { class: 'empty' }, 'Mark who owns a game and it will move here once you can both play it.')));
}

function selectionBar() {
  const picked = state.games.filter((g) => state.selected.has(g.key));
  if (!picked.length) return null;
  const buying = picked.filter((g) => !isReady(g));
  const today = sum(buying, 'current'), full = sum(buying, 'regular'), lows = sum(buying, 'low');
  const unpriced = buying.filter((g) => !g.deal?.available).length;
  const readyPicked = picked.length - buying.length;
  return h('aside', { class: 'selbar', 'aria-label': 'Selected games' },
    h('div', { class: 'totals' },
      h('div', {}, h('span', { class: 'small muted' }, `${picked.length} selected — cost today`), h('b', {}, money(today))),
      h('div', {}, h('span', { class: 'small muted' }, 'You save'), h('b', { style: 'color:var(--amber)' }, money(full - today))),
      h('div', {}, h('span', { class: 'small muted' }, 'At all-time lows'), h('b', { style: 'color:var(--teal)' }, money(lows))),
      h('div', {}, h('span', { class: 'small muted' }, 'Full price'), h('b', {}, money(full))),
      unpriced || readyPicked ? h('span', { class: 'small muted', style: 'align-self:center' },
        [unpriced ? `${unpriced} without a Steam price` : null, readyPicked ? `${readyPicked} already playable` : null].filter(Boolean).join(' · ') + ' not counted') : null),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn ghost', onclick: () => { state.selected.clear(); render(); } }, 'Clear'),
      h('button', { type: 'button', class: 'btn danger', onclick: () => removeGames([...state.selected]) }, svg(ICON.trash), `Delete ${picked.length}`)));
}

function render() {
  if (!state.user) return renderLogin();
  if (state.view === 'account') return renderAccount();
  const focusedId = document.activeElement?.id;
  const others = state.people.filter((p) => p.id !== state.user.id).map((p) => p.name).join(' and ');
  app.replaceChildren(...[
    h('header', { class: 'top' },
      h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
        h('div', { class: 'eyebrow' }, svg(ICON.tag, 16), 'Steam-key prices only'),
        h('h1', {}, 'Our Deal Watchlist'),
        h('p', { class: 'muted', style: 'margin:0' }, `Shared between ${state.people.map((p) => p.name).join(' and ')}.`)),
      h('div', { class: 'row' },
        h('div', { class: 'avatars' }, state.people.map((p) => avatar(p))),
        h('span', { class: 'small muted' }, `Prices in ${state.user.currency} (${state.user.country})`),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => { state.view = 'account'; render(); } }, avatar(state.user, 26), 'Account'),
        h('button', { type: 'button', class: 'btn ghost', 'aria-label': 'Refresh prices', onclick: loadGames }, svg(ICON.refresh)),
        h('button', { type: 'button', class: 'btn ghost', onclick: async () => { await api('/api/session', { method: 'DELETE' }); state.user = null; state.games = []; render(); } }, 'Sign out'))),
    renderStats(),
    renderToolbar(),
    state.showAdd ? addPanel() : null,
    h('div', { id: 'list' }),
    h('p', { class: 'small muted', style: 'margin:0' },
      `Prices come from IsThereAnyDeal for ${state.user.country} and only include stores selling Steam keys. ${others ? `${others} sees prices in their own currency.` : ''} Private games are visible only to the person who added them. Prices refresh about hourly.`),
    selectionBar()].filter(Boolean));
  renderList();
  if (state.showAdd) renderAdd();
  if (focusedId) document.getElementById(focusedId)?.focus();
}

// ---------- account ----------
function applyUser(user) {
  const countryChanged = user.country !== state.user.country;
  state.user = user;
  state.people = state.people.map((p) => (p.id === user.id ? user : p));
  if (countryChanged) { state.games = []; loadGames(); }
}

// Centre-crop to a square and shrink to 256px so uploads are small (~10–40 KB).
async function shrinkImage(file) {
  if (!/^image\/(jpeg|png|webp|gif|heic|heif)$/.test(file.type) && !file.type.startsWith('image/')) throw new Error('Pick an image file');
  if (file.size > 15 * 1024 * 1024) throw new Error('That image is over 15 MB');
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
  let url = c.toDataURL('image/webp', 0.85);
  if (!url.startsWith('data:image/webp')) url = c.toDataURL('image/jpeg', 0.85);
  return url;
}

function section(title, desc, ...body) {
  return h('section', { class: 'panel' }, h('div', {}, h('h2', { style: 'font-size:19px' }, title), desc && h('p', { class: 'muted small', style: 'margin:4px 0 0' }, desc)), ...body);
}
function formMsg() { return h('p', { class: 'small', role: 'status', style: 'margin:0;min-height:1.2em' }); }
function setMsg(el, text, ok) { el.textContent = text; el.className = `small ${ok ? 'okmsg' : 'error'}`; }
function input(id, label, attrs = {}) {
  const el = h('input', { id, ...attrs });
  return [h('label', { class: 'flabel', for: id }, label, el), el];
}

function renderAccount() {
  const u = state.user;

  // Picture
  const picMsg = formMsg();
  const fileIn = h('input', { type: 'file', accept: 'image/*', class: 'sr', id: 'pic', onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    setMsg(picMsg, 'Uploading…', true);
    try {
      const dataUrl = await shrinkImage(f);
      const { user } = await api('/api/account', { method: 'POST', body: { action: 'avatar', dataUrl } });
      applyUser(user); render(); toast('Picture updated');
    } catch (er) { setMsg(picMsg, er.message, false); }
  } });
  const pic = section('Profile picture', 'Shown next to games you add. Square-cropped to 256 px; JPEG, PNG or WebP.',
    h('div', { class: 'row' }, avatar(u, 88),
      h('label', { class: 'btn', for: 'pic', tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } } }, u.avatarUrl ? 'Change picture' : 'Upload picture'),
      fileIn,
      u.avatarUrl ? h('button', { type: 'button', class: 'btn ghost', onclick: async () => {
        try { const { user } = await api('/api/account', { method: 'POST', body: { action: 'avatar', dataUrl: null } }); applyUser(user); render(); toast('Picture removed'); }
        catch (er) { setMsg(picMsg, er.message, false); }
      } }, 'Remove') : null),
    picMsg);

  // Profile basics
  const [nameL, nameI] = input('acc-name', 'Display name', { value: u.name, maxlength: '40', required: true, autocomplete: 'nickname' });
  const [colorL, colorI] = input('acc-color', 'Colour', { type: 'color', value: u.color, class: 'colorin' });
  const countrySel = h('select', { id: 'acc-country', class: 'sort' }, state.countries.map((c) => h('option', { value: c.code, selected: c.code === u.country }, `${c.name} (${c.currency})`)));
  const profMsg = formMsg();
  const profile = section('Profile', 'Your display name and colour are what the other person sees. Country sets the currency of your prices.',
    h('form', { class: 'form', onsubmit: async (e) => {
      e.preventDefault();
      try {
        const { user } = await api('/api/account', { method: 'PATCH', body: { name: nameI.value, color: colorI.value, country: countrySel.value } });
        applyUser(user); setMsg(profMsg, 'Saved', true); render();
      } catch (er) { setMsg(profMsg, er.message, false); }
    } }, nameL, h('div', { class: 'row' }, colorL, h('label', { class: 'flabel', for: 'acc-country' }, 'Country / currency', countrySel)),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save profile'), profMsg)));

  // Username
  const [userL, userI] = input('acc-user', 'New username', { value: u.username, autocomplete: 'username', autocapitalize: 'none', pattern: '[a-z0-9][a-z0-9_.\\-]{2,23}', required: true });
  const [upL, upI] = input('acc-user-pw', 'Current password', { type: 'password', autocomplete: 'current-password', required: true });
  const userMsg = formMsg();
  const uname = section('Username', `You sign in with “${u.username}”. 3–24 characters: lowercase letters, numbers, . _ -`,
    h('form', { class: 'form', onsubmit: async (e) => {
      e.preventDefault();
      try {
        const { user } = await api('/api/account', { method: 'POST', body: { action: 'username', username: userI.value, currentPassword: upI.value } });
        applyUser(user); render(); toast(`Username changed to ${user.username}`);
      } catch (er) { setMsg(userMsg, er.message, false); }
    } }, h('div', { class: 'row' }, userL, upL), h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Change username'), userMsg)));

  // Password
  const [curL, curI] = input('acc-pw-cur', 'Current password', { type: 'password', autocomplete: 'current-password', required: true });
  const [newL, newI] = input('acc-pw-new', 'New password', { type: 'password', autocomplete: 'new-password', minlength: '10', required: true });
  const [conL, conI] = input('acc-pw-con', 'Confirm new password', { type: 'password', autocomplete: 'new-password', minlength: '10', required: true });
  const pwMsg = formMsg();
  const pw = section('Password', 'At least 10 characters. Changing it signs you out everywhere except this device.',
    h('form', { class: 'form', onsubmit: async (e) => {
      e.preventDefault();
      if (newI.value !== conI.value) return setMsg(pwMsg, "New passwords don't match", false);
      try {
        await api('/api/account', { method: 'POST', body: { action: 'password', currentPassword: curI.value, newPassword: newI.value } });
        curI.value = newI.value = conI.value = '';
        setMsg(pwMsg, 'Password changed. Other devices have been signed out.', true);
      } catch (er) { setMsg(pwMsg, er.message, false); }
    } }, curL, h('div', { class: 'row' }, newL, conL), h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Change password'), pwMsg)));

  // Sessions
  const sesMsg = formMsg();
  const sessions = section('Devices', 'Lost a phone or signed in somewhere public? Sign out everywhere else.',
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn', onclick: async () => {
        try { await api('/api/account', { method: 'POST', body: { action: 'signout-others' } }); setMsg(sesMsg, 'Other devices signed out', true); }
        catch (er) { setMsg(sesMsg, er.message, false); }
      } }, 'Sign out other devices'),
      h('button', { type: 'button', class: 'btn ghost', onclick: async () => { await api('/api/session', { method: 'DELETE' }); state.user = null; state.games = []; state.view = 'list'; render(); } }, 'Sign out'),
      sesMsg));

  // Steam library
  const [steamL, steamI] = input('acc-steam', 'Steam profile link or SteamID', { placeholder: 'https://steamcommunity.com/profiles/7656…', value: u.steamProfile || '', autocomplete: 'off' });
  const steamMsg = formMsg();
  const steam = section('Steam library', state.steamApi
    ? 'Games in your Steam library are ticked as “owned” automatically. Your Steam profile’s Game details must be set to Public.'
    : 'Automatic ownership is off until STEAM_API_KEY is added in Vercel. You can still link your profile now.',
    h('form', { class: 'form', onsubmit: async (e) => {
      e.preventDefault();
      setMsg(steamMsg, 'Checking…', true);
      try {
        const r = await api('/api/account', { method: 'POST', body: { action: 'steam', profile: steamI.value } });
        applyUser(r.user);
        const lib = r.library;
        const msg = !r.steamApi ? 'Linked. Ownership will sync once the Steam API key is set.'
          : !lib ? 'Linked, but Steam didn’t answer. It will retry on the next refresh.'
          : lib.visible ? `Linked: found ${lib.count} games in your library.`
          : 'Linked, but your library is private. Set Steam → Profile → Privacy → Game details to Public.';
        render(); toast(msg); state.games = []; loadGames();
      } catch (er) { setMsg(steamMsg, er.message, false); }
    } }, steamL,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, u.steamLinked ? 'Update' : 'Link Steam'),
        u.steamLinked ? h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
          try { const r = await api('/api/account', { method: 'POST', body: { action: 'steam', profile: null } }); applyUser(r.user); render(); toast('Steam unlinked'); state.games = []; loadGames(); }
          catch (er) { setMsg(steamMsg, er.message, false); }
        } }, 'Unlink') : null, steamMsg)));

  // Alerts
  const [hookL, hookI] = input('acc-hook', 'Discord webhook link', { type: 'url', placeholder: u.alerts?.discord ? '•••••• saved — paste a new one to replace' : 'https://discord.com/api/webhooks/…', autocomplete: 'off' });
  const lowsI = h('input', { id: 'acc-lows', type: 'checkbox', checked: u.alerts?.onLows !== false });
  const alertMsg = formMsg();
  const alerts = section('Price alerts', 'Checked once a day. You get a Discord message when a game you still need is at or under your target price (set on each card), or at its all-time low.',
    h('form', { class: 'form', onsubmit: async (e) => {
      e.preventDefault();
      const body = { action: 'alerts', onLows: lowsI.checked };
      if (hookI.value.trim()) body.discordWebhook = hookI.value.trim();
      try { const { user } = await api('/api/account', { method: 'POST', body }); applyUser(user); hookI.value = ''; render(); toast('Alert settings saved'); }
      catch (er) { setMsg(alertMsg, er.message, false); }
    } }, hookL,
      h('p', { class: 'small muted', style: 'margin:-6px 0 0' }, 'In Discord: Server settings → Integrations → Webhooks → New webhook → Copy webhook URL. Use a private server or channel just for you.'),
      h('label', { class: 'row', style: 'gap:10px;min-height:44px;cursor:pointer' }, lowsI, 'Also alert me when a game hits its all-time low'),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save alerts'),
        u.alerts?.discord ? h('button', { class: 'btn', type: 'button', onclick: async () => {
          try { await api('/api/account', { method: 'POST', body: { action: 'test-alert' } }); setMsg(alertMsg, 'Test sent — check Discord', true); }
          catch (er) { setMsg(alertMsg, er.message, false); }
        } }, 'Send test') : null,
        u.alerts?.discord ? h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
          try { const { user } = await api('/api/account', { method: 'POST', body: { action: 'alerts', discordWebhook: null } }); applyUser(user); render(); toast('Webhook removed'); }
          catch (er) { setMsg(alertMsg, er.message, false); }
        } }, 'Remove webhook') : null, alertMsg)));

  app.replaceChildren(
    h('header', { class: 'top' },
      h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
        h('button', { type: 'button', class: 'linkbtn', onclick: () => { state.view = 'list'; render(); } }, '← Back to watchlist'),
        h('h1', {}, 'Account'),
        h('p', { class: 'muted', style: 'margin:0' }, `Signed in as ${u.name} (${u.username})`)),
      avatar(u, 56)),
    h('div', { class: 'acctgrid' }, pic, profile, steam, alerts, uname, pw, sessions));
}

// ---------- boot ----------
(async () => {
  try {
    const s = await api('/api/session');
    state.user = s.user; state.people = s.people || []; state.countries = s.countries || []; state.steamApi = Boolean(s.steamApi);
  } catch { /* show login */ }
  render();
  if (state.user) loadGames();
})();
