// Front end for the shared deal tracker. Plain JS, no build step.
// It only talks to this site's own /api routes; the IsThereAnyDeal key never reaches the browser.

const app = document.getElementById('app');
const state = {
  user: null, people: [], games: [], loading: false, error: '',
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
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
};
// If a thumbnail fails to load, swap in the initials placeholder.
const img = (src, alt, fallbackText = '') => h('img', { src, alt, loading: 'lazy', onerror: (e) => e.currentTarget.replaceWith(h('span', { class: 'ph' }, fallbackText)) });
const safeUrl = (u) => (typeof u === 'string' && u.startsWith('https://') ? u : null);
const initials = (t) => String(t).replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const locale = () => (state.user?.country === 'CA' ? 'en-CA' : state.user?.country === 'AU' ? 'en-AU' : undefined);
let currency = 'USD';
const money = (n, cur = currency) => (n == null ? '—' : new Intl.NumberFormat(locale(), { style: 'currency', currency: cur }).format(n));
const date = (iso) => (iso ? new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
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
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 3000);
}

// ---------- data ----------
async function loadGames() {
  state.loading = true; state.error = ''; render();
  try {
    const { games } = await api('/api/games');
    state.games = games;
    const priced = games.find((g) => g.deal?.available);
    if (priced) currency = priced.deal.currency;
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
        state.user = data.user; state.people = data.people;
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

function computeView() {
  const q = state.query.trim().toLowerCase();
  let list = state.games.filter((g) => !q || g.title.toLowerCase().includes(q));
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

function sum(games, key) { return games.reduce((t, g) => t + (g.deal?.available ? g.deal[key] : 0), 0); }

function renderStats() {
  const g = state.games;
  const total = sum(g, 'current'), full = sum(g, 'regular');
  const tile = (label, value, color, sub) => h('div', { class: 'stat' },
    h('span', { class: 'small muted' }, label), h('b', { style: color ? `color:${color}` : '' }, value), sub && h('span', { class: 'small muted' }, sub));
  return h('section', { class: 'stats', 'aria-label': 'Summary' },
    tile('Games tracked', g.length),
    tile('On sale right now', g.filter((x) => x.deal?.onSale).length, 'var(--amber)'),
    tile('Near their all-time low', g.filter((x) => x.deal?.nearLow).length, 'var(--teal)'),
    tile('Buy the lot today', money(total), null, `saving ${money(full - total)} vs full price`));
}

function renderToolbar() {
  const filters = [['all', 'All'], ['sale', 'On sale'], ['low', 'Near lowest'], ['shared', 'Shared'], ['private', 'Private']];
  const visible = computeView();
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
      d.onSale ? h('span', { class: 'badge' }, `-${d.cut}%`) : null),
    h('div', { class: 'body' },
      h('div', { class: 'titlerow' },
        h('div', { style: 'min-width:0' }, h('h3', { style: 'font-size:21px' }, g.title), meta && h('span', { class: 'small muted' }, meta)),
        d.available ? h('span', { class: `pill ${d.frequency}`, title: `${d.saleStarts12m} Steam sales in the last 12 months` }, `${d.frequency} sale freq.`) : null),
      d.available ? [
        h('div', { class: 'price' }, h('span', { class: 'now' }, money(d.current)), d.onSale ? h('s', {}, money(d.regular)) : null,
          h('span', { class: `verdict ${verdictClass}` }, d.verdict)),
        h('div', {}, h('div', { class: 'bar', role: 'img', 'aria-label': `Price is ${barPct}% of the way from all-time low to full price` }, h('span', { style: `width:${barPct}%` })),
          h('div', { class: 'barlabels' }, h('span', {}, `Lowest ${money(d.low)}`), h('span', {}, `Full ${money(d.regular)}`))),
        h('dl', { class: 'facts' },
          fact('Regular price', money(d.regular)),
          fact('Discount now', d.onSale ? `-${d.cut}%` : 'None'),
          fact('All-time low', `${money(d.low)} (-${d.lowCut}%)`),
          fact('Last at that low', date(d.lowDate)),
          fact('Last discount', d.onSale ? 'On sale now' : date(d.lastDiscountDate)),
          fact('Cheapest at', d.bestShop + (d.voucher ? ` (code ${d.voucher})` : '')),
          g.steamReview != null ? fact('Steam reviews', `${g.steamReview}% positive`) : null,
          fact('Steam sales / year', String(d.saleStarts12m))),
      ] : h('p', { class: 'muted' }, 'No store is selling a Steam key for this game right now.'),
      h('div', { class: 'foot' },
        h('span', { class: 'row', style: 'gap:10px' },
          h('span', {}, g.private ? 'Only you can see this' : ['Added by ', h('strong', { style: 'color:var(--text)' }, personName(g.addedBy))]),
          mine ? h('button', { type: 'button', class: 'linkbtn', onclick: (e) => setPrivate(g, !g.private, e.currentTarget) },
            svg(g.private ? ICON.users : ICON.lock, 14), g.private ? 'Share' : 'Make private') : null),
        h('span', { class: 'row', style: 'gap:14px' },
          d.bestUrl ? h('a', { href: d.bestUrl, target: '_blank', rel: 'noopener noreferrer' }, `Buy at ${d.bestShop}`) : null,
          h('a', { href: safeUrl(g.itadUrl) || '#', target: '_blank', rel: 'noopener noreferrer' }, 'IsThereAnyDeal')))));
}
const fact = (dt, dd) => h('div', {}, h('dt', {}, dt), h('dd', {}, dd));

function renderList() {
  const holder = document.getElementById('list');
  if (!holder) return;
  const view = computeView();
  if (state.loading && !state.games.length) return holder.replaceChildren(h('p', { class: 'empty' }, 'Fetching prices…'));
  if (state.error) return holder.replaceChildren(h('p', { class: 'empty error' }, state.error));
  if (!view.length) return holder.replaceChildren(h('p', { class: 'empty' }, state.games.length ? 'Nothing matches. Clear the search or filter.' : 'Your list is empty. Use “Add game” to start.'));
  holder.replaceChildren(h('section', { class: 'grid', 'aria-label': 'Tracked games' }, view.map(card)));
}

function selectionBar() {
  const picked = state.games.filter((g) => state.selected.has(g.key));
  if (!picked.length) return null;
  const today = sum(picked, 'current'), full = sum(picked, 'regular'), lows = sum(picked, 'low');
  const unpriced = picked.filter((g) => !g.deal?.available).length;
  return h('aside', { class: 'selbar', 'aria-label': 'Selected games' },
    h('div', { class: 'totals' },
      h('div', {}, h('span', { class: 'small muted' }, `${picked.length} selected — cost today`), h('b', {}, money(today))),
      h('div', {}, h('span', { class: 'small muted' }, 'You save'), h('b', { style: 'color:var(--amber)' }, money(full - today))),
      h('div', {}, h('span', { class: 'small muted' }, 'At all-time lows'), h('b', { style: 'color:var(--teal)' }, money(lows))),
      h('div', {}, h('span', { class: 'small muted' }, 'Full price'), h('b', {}, money(full))),
      unpriced ? h('span', { class: 'small muted', style: 'align-self:center' }, `${unpriced} without a Steam price not counted`) : null),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn ghost', onclick: () => { state.selected.clear(); render(); } }, 'Clear'),
      h('button', { type: 'button', class: 'btn danger', onclick: () => removeGames([...state.selected]) }, svg(ICON.trash), `Delete ${picked.length}`)));
}

function render() {
  if (!state.user) return renderLogin();
  const focusedId = document.activeElement?.id;
  const others = state.people.filter((p) => p.id !== state.user.id).map((p) => p.name).join(' and ');
  app.replaceChildren(...[
    h('header', { class: 'top' },
      h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
        h('div', { class: 'eyebrow' }, svg(ICON.tag, 16), 'Steam-key prices only'),
        h('h1', {}, 'Our Deal Watchlist'),
        h('p', { class: 'muted', style: 'margin:0' }, `Shared between ${state.people.map((p) => p.name).join(' and ')}.`)),
      h('div', { class: 'row' },
        h('div', { class: 'avatars' }, state.people.map((p) => h('span', { class: 'avatar', style: `background:${p.color}`, title: p.name }, p.name[0]))),
        h('span', { class: 'small muted' }, `Signed in as ${state.user.name} · prices in ${currency} (${state.user.country})`),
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

// ---------- boot ----------
(async () => {
  try {
    const s = await api('/api/session');
    state.user = s.user; state.people = s.people;
  } catch { /* show login */ }
  render();
  if (state.user) loadGames();
})();
