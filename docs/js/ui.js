// Small UI toolkit: escaping, placeholders, sheets, toasts, formatting.
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);

export const hue = (s) => [...String(s || '?')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
export const initials = (name) => String(name || '?').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter((w) => !/^(the|a|an|of|and)$/i.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

export function poster(t, cls = '') {
  const src = safeUrl(t?.poster ?? t?.poster_url);
  const name = t?.name || '';
  const ph = `<div class="ph" style="--h:${hue(name)}"><span><b>${esc(initials(name))}</b><small>${esc(t?.year || '')}</small></span></div>`;
  return `<div class="poster ${cls}" data-ph="${esc(ph)}">${src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ph}</div>`;
}
export function avatar(p, cls = '') {
  const src = safeUrl(p?.photo);
  const ph = `<div class="ph" style="--h:${hue(p?.name)}">${esc(initials(p?.name))}</div>`;
  return `<div class="avatar ${cls}" data-ph="${esc(ph)}">${src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ph}</div>`;
}
// Broken images fall back to the same placeholder (inline handlers are blocked by CSP).
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img.tagName === 'IMG' && img.parentElement?.dataset.ph) img.parentElement.innerHTML = img.parentElement.dataset.ph;
}, true);

export const titleHref = (t) => (t.ref && t.source !== 'manual' ? `#/title/${encodeURIComponent(t.ref)}` : `#/saved/${t.id}`);
export const personHref = (p) => (p.key ? `#/person/${encodeURIComponent(p.key)}` : `#/history?q=${encodeURIComponent(p.name)}`);

export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const shiftDay = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
export const nowTime = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
export const fmtDate = (iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', opts) : '');
export const fmtMins = (m) => {
  m = Math.round(m || 0);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h.toLocaleString('en-GB')}h ${r}m` : `${h.toLocaleString('en-GB')}h`;
};
export const epLabel = (w) => (w.season != null && w.episode != null ? `S${w.season} · E${w.episode}` : w.season != null ? `Season ${w.season}` : '');
export const typeLabel = (mt) => (mt === 'tv' ? 'TV' : 'Film');

export function icon(name) {
  const p = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
    list: '<path d="M4 6h16M4 12h16M4 18h10"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    next: '<path d="M9 5l7 7-7 7"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    play: '<path d="M7 5l12 7-12 7z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
    down: '<path d="M12 4v12M6 11l6 6 6-6M5 20h14"/>',
  }[name];
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
}

// ---------- toasts ----------
export function toast(msg, { bad = false, action, onAction, actions = [], ms = 4200 } = {}) {
  const root = $('#toast');
  const el = document.createElement('div');
  el.className = 'toast' + (bad ? ' bad' : '');
  const span = document.createElement('span');
  span.textContent = msg;
  el.append(span);
  const acts = action ? [{ label: action, onAction }, ...actions] : actions;
  if (acts.length) {
    const box = document.createElement('span');
    box.className = 'toast-acts';
    for (const a of acts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = a.label;
      b.addEventListener('click', () => { el.remove(); a.onAction?.(); });
      box.append(b);
    }
    el.append(box);
  }
  root.append(el);
  setTimeout(() => el.remove(), acts.length ? ms + 3000 : ms);
}

// ---------- sheets ----------
let openSheets = [];
export function sheet(html, { wide = false, onClose } = {}) {
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  scrim.innerHTML = `<div class="sheet${wide ? ' wide' : ''}" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  const el = scrim.firstElementChild;
  const prevFocus = document.activeElement;
  const close = () => {
    scrim.remove();
    openSheets = openSheets.filter((s) => s !== api);
    document.removeEventListener('keydown', onKey);
    if (!openSheets.length) document.body.style.overflow = '';
    prevFocus?.focus?.();
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape' && openSheets[openSheets.length - 1] === api) close(); };
  scrim.addEventListener('mousedown', (e) => { if (e.target === scrim) close(); });
  el.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  $('#sheet-root').append(scrim);
  document.body.style.overflow = 'hidden';
  const api = { el, close, set: (h) => { el.innerHTML = `<div class="grab"></div>${h}`; } };
  openSheets.push(api);
  setTimeout(() => (el.querySelector('[autofocus]') || el.querySelector('input, select, button:not([data-close])'))?.focus({ preventScroll: true }), 30);
  return api;
}
export const closeAllSheets = () => [...openSheets].forEach((s) => s.close());

/** In-page confirmation (window.confirm is avoided). */
export function confirmSheet(message, { yes = 'Delete', danger = true } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const s = sheet(`<div class="form"><h2>${esc(message)}</h2><div class="row"><button class="btn ${danger ? 'primary' : ''}" data-yes type="button">${esc(yes)}</button><button class="btn ghost" data-close type="button">Cancel</button></div></div>`,
      { onClose: () => { if (!answered) resolve(false); } });
    s.el.querySelector('[data-yes]').addEventListener('click', () => { answered = true; s.close(); resolve(true); });
  });
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** Original-language title as a small line, when it differs from the English one. */
export const origLine = (t, cls = 'orig-sm') => (t?.original_name ? `<div class="${cls}">${esc(t.original_name)}</div>` : '');

/** Downloads a full backup and records the export date on the server. */
export async function downloadBackup(apiObj) {
  const data = await apiObj.exportData();
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `viewing-journal-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  return data;
}
