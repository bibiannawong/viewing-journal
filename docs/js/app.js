import { api } from './api.js';
import * as store from './store.js';
import { getToken, isConfigured, onAuthLost } from './remote.js';
import { $, $$, esc, closeAllSheets, toast } from './ui.js';
import { openSearch } from './sheets.js';
import { homeView, searchView, titleView, personView } from './views.js';
import { historyView, listsView, listView, recapView, dataView, authView, wrappedView } from './views2.js';
import { funView, pickView, badgesView, challengesView, rewatchesView, mapView, tasteView, moodsView } from './views3.js';
import { APP_VERSION } from './config.js';

const ctx = { user: null, catalog: null, watchlistId: null, query: {} };

const routes = [
  [/^\/?$/, 'home', (v) => homeView(v, ctx)],
  [/^\/search$/, 'search', (v) => searchView(v, ctx)],
  [/^\/title\/(.+)$/, 'search', (v, m) => titleView(v, ctx, { ref: decodeURIComponent(m[1]) })],
  [/^\/saved\/([A-Za-z0-9-]+)$/, 'history', (v, m) => titleView(v, ctx, { savedId: m[1] })],
  [/^\/person\/(.+)$/, 'search', (v, m) => personView(v, ctx, decodeURIComponent(m[1]))],
  [/^\/history$/, 'history', (v) => historyView(v, ctx)],
  [/^\/lists$/, 'lists', (v) => listsView(v, ctx)],
  [/^\/list\/([A-Za-z0-9-]+)$/, 'lists', (v, m) => listView(v, ctx, m[1])],
  [/^\/recap$/, 'recap', (v) => recapView(v, ctx)],
  [/^\/wrapped$/, 'recap', (v) => wrappedView(v, ctx)],
  [/^\/data$/, 'data', (v) => dataView(v, ctx)],
  [/^\/fun$/, 'fun', (v) => funView(v, ctx)],
  [/^\/pick$/, 'fun', (v) => pickView(v, ctx)],
  [/^\/badges$/, 'fun', (v) => badgesView(v, ctx)],
  [/^\/challenges$/, 'fun', (v) => challengesView(v, ctx)],
  [/^\/rewatches$/, 'fun', (v) => rewatchesView(v, ctx)],
  [/^\/map$/, 'fun', (v) => mapView(v, ctx)],
  [/^\/taste$/, 'fun', (v) => tasteView(v, ctx)],
  [/^\/moods$/, 'fun', (v) => moodsView(v, ctx)],
];

let renderSeq = 0;
// Menu tabs are kept as they were when you left them (same scroll position, nothing rebuilt), as long as
// nothing in your journal has changed since. Anything else is built fresh each time.
const KEEP = /^\/(history|lists|recap|fun|search)?$/;
const kept = new Map();
let shownKey = null;
const nextPaint = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
async function render({ keepScroll = false, fromNav = false } = {}) {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  ctx.query = Object.fromEntries(new URLSearchParams(qs || ''));
  const hit = routes.map(([re, nav, fn]) => ({ m: re.exec(path), nav, fn })).find((r) => r.m) || { m: [], nav: 'home', fn: (v) => homeView(v, ctx) };
  $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === hit.nav));
  const y = scrollY;
  const cur = $('#view');
  const my = ++renderSeq;
  // Remember the page you are leaving, if it is a menu tab.
  if (shownKey && KEEP.test(shownKey.split('?')[0]) && cur.childElementCount) kept.set(shownKey, { el: cur, y, ver: store.version(), at: Date.now(), day: new Date().toDateString(), title: document.title });
  const back = !keepScroll && KEEP.test(path) && kept.get(raw);
  if (back && back.ver === store.version() && back.day === new Date().toDateString() && Date.now() - back.at < 15 * 60e3) {
    cur.replaceWith(back.el);
    shownKey = raw;
    document.title = back.title;
    scrollTo(0, back.y);
    return;
  }
  kept.delete(raw);
  // Let the tapped tab light up before the new page is built.
  if (fromNav) { await nextPaint(); if (my !== renderSeq) return; }
  document.title = 'Viewing Journal';
  const fresh = cur.cloneNode(false);
  $('#view').replaceWith(fresh);
  shownKey = raw;
  try {
    await hit.fn(fresh, hit.m);
  } catch (e) {
    if (my !== renderSeq) return;
    if (e.status === 401) return;
    fresh.innerHTML = `<div class="page-head"><h1>Something went wrong</h1></div><div class="err">${esc(e.message)}</div><p><a class="btn" href="#/">Go home</a></p>`;
  }
  if (my === renderSeq) scrollTo(0, keepScroll ? y : 0);
}

// ---------------------------------------------------------------- sync status (rail)
function paintStatus(s) {
  const el = $('#sync');
  if (!el) return;
  let text = 'Saved', cls = 'ok';
  if (s.state === 'loading') { text = 'Loading your journal…'; cls = 'busy'; }
  else if (s.pending && s.state === 'offline') { text = `Offline · ${s.pending} waiting`; cls = 'warn'; }
  else if (s.pending && s.state === 'error') { text = `Not saved yet · ${s.pending} waiting`; cls = 'warn'; }
  else if (s.pending) { text = `Saving ${s.pending}…`; cls = 'busy'; }
  else if (s.state === 'offline') { text = 'Offline'; cls = 'warn'; }
  el.className = `sync ${cls}`;
  el.textContent = text;
  el.title = s.error || (s.lastSyncAt ? `Last synced ${new Date(s.lastSyncAt).toLocaleString('en-GB')}` : '');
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
  await authView($('#auth'), start);
}
function showMessage(title, body, retry = true) {
  $('#app').hidden = true;
  $('#auth').hidden = false;
  $('#auth').innerHTML = `<div class="auth-card"><div class="mark" aria-hidden="true"></div><h1>${esc(title)}</h1><p class="muted">${body}</p>${retry ? '<button class="btn" id="retry" type="button">Try again</button>' : ''}</div>`;
  $('#retry')?.addEventListener('click', () => location.reload());
}

let started = false;
async function start() {
  if (!isConfigured()) return showMessage('Almost there', 'Paste your Apps Script Web app URL into <code>js/config.js</code>, then reload.', false);
  if (!getToken()) return showAuth();
  ctx.user = (await api.me()).user;
  await store.load();
  if (!started) { started = true; store.startSync(); store.onStatus(paintStatus); }
  if (store.isEmpty()) {
    // First time on this device: fetch the whole journal before showing it.
    $('#auth').hidden = false;
    $('#auth').innerHTML = '<div class="auth-card"><div class="mark" aria-hidden="true"></div><h1>Loading your journal…</h1><p class="muted">The first time on a device this takes a few seconds. After that it opens straight away.</p></div>';
    try { await store.pull({ full: true }); }
    catch (e) {
      if (e.code === 'AUTH') return showAuth();
      return showMessage('Can’t reach your journal', esc(e.message));
    }
  } else {
    store.pull().catch(() => { /* shown in the status line */ });
  }
  ctx.catalog = (await api.me()).catalog;
  showApp();
  // One-off clean-up of films and shows mixed up by the old import (runs once, on whichever device opens first).
  setTimeout(() => api.repairMixups().then((r) => { if (r?.moved) toast(`Fixed ${r.moved} watches that were filed under the wrong film or show`); }).catch(() => {}), 4000);
}

window.addEventListener('hashchange', () => { closeAllSheets(); render({ fromNav: true }); });
// Menu: light up at the touch, and tapping the tab you're already on scrolls back to the top.
document.addEventListener('pointerdown', (e) => {
  const a = e.target.closest('.nav a[data-nav]');
  if (a) $$('[data-nav]').forEach((x) => x.classList.toggle('on', x === a));
});
document.addEventListener('click', (e) => {
  const a = e.target.closest('.nav a[data-nav]');
  if (a && a.getAttribute('href') === (location.hash || '#/')) { e.preventDefault(); scrollTo({ top: 0, behavior: 'smooth' }); }
});
window.addEventListener('vj:changed', () => { if (!$('#app').hidden) render({ keepScroll: true }); });
// Changes from another device: refresh the screen, unless you're in the middle of something.
window.addEventListener('vj:remote', () => {
  if ($('#app').hidden) return;
  if ($('#sheet-root').children.length || document.activeElement?.closest('input, textarea, select')) return;
  ctx.catalog = null;
  api.me().then((m) => { ctx.catalog = m.catalog; render({ keepScroll: true }); });
});
onAuthLost(() => { ctx.user = null; showAuth(); });
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-action="quick-log"]')) { e.preventDefault(); openSearch({ mode: 'log' }); }
});
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || $('#app').hidden) return;
  if (e.key === 'l') { e.preventDefault(); openSearch({ mode: 'log' }); }
  if (e.key === '/') { e.preventDefault(); location.hash = '#/search'; }
});

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) toast('Viewing Journal has been updated', { action: 'Reload', onAction: () => location.reload(), ms: 20000 });
  });
  navigator.serviceWorker.register('./sw.js').catch(() => { /* not critical */ });
}
window.VJ_VERSION = APP_VERSION;
start();
