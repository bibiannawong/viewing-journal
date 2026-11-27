import { api, onUnauthorized } from './api.js';
import { $, $$, esc, closeAllSheets } from './ui.js';
import { openSearch } from './sheets.js';
import { homeView, searchView, titleView, personView } from './views.js';
import { historyView, listsView, listView, recapView, dataView, authView, wrappedView } from './views2.js';

const ctx = { user: null, catalog: null, watchlistId: null, query: {} };

const routes = [
  [/^\/?$/, 'home', (v) => homeView(v, ctx)],
  [/^\/search$/, 'search', (v) => searchView(v, ctx)],
  [/^\/title\/(.+)$/, 'search', (v, m) => titleView(v, ctx, { ref: decodeURIComponent(m[1]) })],
  [/^\/saved\/([0-9a-f-]{36})$/, 'history', (v, m) => titleView(v, ctx, { savedId: m[1] })],
  [/^\/person\/(.+)$/, 'search', (v, m) => personView(v, ctx, decodeURIComponent(m[1]))],
  [/^\/history$/, 'history', (v) => historyView(v, ctx)],
  [/^\/lists$/, 'lists', (v) => listsView(v, ctx)],
  [/^\/list\/([0-9a-f-]{36})$/, 'lists', (v, m) => listView(v, ctx, m[1])],
  [/^\/recap$/, 'recap', (v) => recapView(v, ctx)],
  [/^\/wrapped$/, 'recap', (v) => wrappedView(v, ctx)],
  [/^\/data$/, 'data', (v) => dataView(v, ctx)],
];

let renderSeq = 0;
async function render({ keepScroll = false } = {}) {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  ctx.query = Object.fromEntries(new URLSearchParams(qs || ''));
  const hit = routes.map(([re, nav, fn]) => ({ m: re.exec(path), nav, fn })).find((r) => r.m) || { m: [], nav: 'home', fn: (v) => homeView(v, ctx) };
  $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === hit.nav));
  document.title = 'Viewing Journal';
  const y = scrollY;
  // Fresh element per render so old listeners are dropped.
  const cur = $('#view');
  const fresh = cur.cloneNode(false);
  cur.replaceWith(fresh);
  const my = ++renderSeq;
  try {
    await hit.fn(fresh, hit.m);
  } catch (e) {
    if (my !== renderSeq) return;
    if (e.status === 401) return;
    fresh.innerHTML = `<div class="page-head"><h1>Something went wrong</h1></div><div class="err">${esc(e.message)}</div><p><a class="btn" href="#/">Go home</a></p>`;
  }
  if (my === renderSeq) scrollTo(0, keepScroll ? y : 0);
}

function showApp() {
  $('#auth').hidden = true;
  $('#app').hidden = false;
  render();
}
async function showAuth() {
  closeAllSheets();
  $('#app').hidden = true;
  $('#auth').hidden = false;
  await authView($('#auth'), boot);
}

async function boot() {
  try {
    const me = await api.me();
    ctx.catalog = me.catalog;
    if (!me.user) return showAuth();
    ctx.user = me.user;
    showApp();
  } catch (e) {
    $('#auth').hidden = false;
    $('#auth').innerHTML = `<div class="auth-card"><h1>Can’t reach the journal</h1><div class="err">${esc(e.message)}</div><button class="btn" id="retry" type="button">Retry</button></div>`;
    $('#retry').addEventListener('click', () => location.reload());
  }
}

window.addEventListener('hashchange', () => { closeAllSheets(); render(); });
window.addEventListener('vj:changed', () => { if (!$('#app').hidden) render({ keepScroll: true }); });
onUnauthorized(() => { ctx.user = null; showAuth(); });
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-action="quick-log"]')) { e.preventDefault(); openSearch({ mode: 'log' }); }
});
// Keyboard shortcut on desktop: "l" to log, "/" to search.
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || $('#app').hidden) return;
  if (e.key === 'l') { e.preventDefault(); openSearch({ mode: 'log' }); }
  if (e.key === '/') { e.preventDefault(); location.hash = '#/search'; }
});
boot();
