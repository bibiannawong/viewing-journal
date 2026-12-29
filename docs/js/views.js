import { api } from './api.js';
import { esc, $, $$, poster, avatar, icon, fmtDate, fmtMins, epLabel, typeLabel, titleHref, personHref, debounce, toast, sheet, today as todayISO, nowTime, origLine, downloadBackup } from './ui.js';
import { openLog, openSearch, openListPicker, openCreditsEditor, toggleWatchlist, changed, snapshotOf, openQuickRate } from './sheets.js';
import { moodOf } from './logic/fun.js';
import { announceBadges } from './celebrate.js';

export const stubRow = (w) => `
  <button class="stub" data-watch="${esc(w.id)}" type="button">
    ${poster(w.title)}
    <div><div class="t">${esc(w.title.name)}</div>${origLine(w.title)}
      <div class="sub">${[w.title.media_type === 'tv' && epLabel(w) ? esc(epLabel(w)) + (w.episode_name ? ` · ${esc(w.episode_name)}` : '') : esc([w.title.year, typeLabel(w.title.media_type)].filter(Boolean).join(' · '))].join('')}</div>
      <div class="row" style="gap:6px;margin-top:6px">${w.mood && moodOf(w.mood) ? `<span class="badge mood" title="${esc(moodOf(w.mood).label)}">${moodOf(w.mood).e}</span>` : ''}${w.is_rewatch ? '<span class="badge rw">Rewatch</span>' : ''}${w.runtime ? `<span class="badge">${esc(fmtMins(w.runtime))}</span>` : ''}${(w.matched_people || []).map((n) => `<span class="badge">with ${esc(n)}</span>`).join('')}${w.notes ? `<span class="badge" title="${esc(w.notes)}">Notes</span>` : ''}</div>
    </div>
    <div class="when"><b>${esc(fmtDate(w.watched_on, { day: 'numeric' }))}</b><span>${esc(fmtDate(w.watched_on, w.watched_on.slice(0, 4) === String(new Date().getFullYear()) ? { month: 'short' } : { month: 'short', year: 'numeric' }))}${w.watched_time ? `<br>${esc(w.watched_time)}` : ''}</span>${w.rating ? `<span class="rating">${w.rating}</span>` : ''}</div>
  </button>`;

/** Clicking a stub opens the edit sheet (shared by home, history, title pages). */
export function bindStubs(root, watches) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-watch]');
    if (!b) return;
    const w = watches().find((x) => x.id === b.dataset.watch);
    if (w) openLog({ watch: w, title: w.title, title_id: w.title_id });
  });
}

const fmtVotes = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}m` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '')}k` : String(n));
/** "TMDB 7.8" chip; with long, adds the number of votes. */
export const tmdbScore = (t, long = false) => (t?.tmdb_rating
  ? `<span class="tmdb-score" title="TMDB users' average from ${esc(Number(t.tmdb_votes).toLocaleString('en-GB'))} votes"><b>TMDB</b> ${esc(t.tmdb_rating.toFixed(1))}${long ? `<span class="votes">/10 · ${esc(fmtVotes(t.tmdb_votes))} votes</span>` : ''}</span>` : '');
export const titleCard = (t, extra = '') => `
  <a class="card-title" href="${esc(titleHref(t))}">${poster(t)}<div><div class="name">${esc(t.name)}</div>${origLine(t)}<div class="meta">${esc([t.year, typeLabel(t.media_type)].filter(Boolean).join(' · '))}${t.tmdb_rating ? ' · ' + tmdbScore(t) : ''}</div>${extra}</div></a>`;

// ---------------------------------------------------------------- home
const pad2 = (x) => String(x).padStart(2, '0');
const epCode = (e) => `${e.season}x${pad2(e.episode)}`;
const longMins = (m) => {
  const h = Math.floor(m / 60), r = Math.round(m % 60);
  return [h ? `${h.toLocaleString('en-GB')} hour${h === 1 ? '' : 's'}` : '', r || !h ? `${r} minute${r === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
};
const localDate = (e) => (e.airstamp ? (() => { const d = new Date(e.airstamp); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; })() : e.airdate);
const airTime = (e) => (e.airstamp ? new Date(e.airstamp).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
function dayLabel(iso, todayIso) {
  const diff = Math.round((new Date(iso + 'T12:00:00') - new Date(todayIso + 'T12:00:00')) / 864e5);
  const date = fmtDate(iso, { day: 'numeric', month: 'short' });
  if (diff === 0) return `Today · ${date}`;
  if (diff === 1) return `Tomorrow · ${date}`;
  return `${fmtDate(iso, { weekday: 'short' })} ${date} · in ${diff} days`;
}

function backupDue(d, empty) {
  // Google Drive now keeps a nightly backup of the Sheet, so the reminder is off.
  return false && d && empty;
}

export async function homeView(view, ctx) {
  const h = new Date().getHours();
  const greet = h < 5 ? 'Late show' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  view.innerHTML = `<div class="page-head"><h1>${greet}</h1></div><div class="loading">Loading your journal…</div>`;
  const d = await api.home();
  const wl = d.lists.find((l) => l.is_watchlist);
  ctx.watchlistId = wl?.id;
  const wlItems = wl && wl.count ? (await api.list(wl.id)).items.slice(0, 12) : [];
  const empty = !d.recent.length;
  const todayIso = (() => { const t = new Date(); return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`; })();
  ctx.glanceDays = ctx.glanceDays || 14;
  view.innerHTML = `
    <div class="page-head">
      <div class="searchbox"><a class="search-link" href="#/search">${icon('search')}<span>Search films, shows &amp; people</span></a></div>
      <div class="spread"><h1>${greet}</h1><span class="muted">${esc(fmtDate(todayIso, { weekday: 'long', day: 'numeric', month: 'long' }))}</span></div>
    </div>
    ${empty ? `<div class="empty" style="padding:40px 20px">
      <h2>Your journal is empty</h2>
      <p style="margin:0;max-width:40ch">Log the last thing you watched, or bring in your Google Docs log.</p>
      <div class="row" style="justify-content:center"><button class="btn primary" data-action="quick-log" type="button">${icon('plus')} Log a watch</button><a class="btn" href="#/data">Import from Google Docs</a></div>
    </div>` : ''}
    ${backupDue(d, empty) ? `<div class="notice" id="bkp"><div><strong>Back up your journal</strong><div class="tiny">${d.lastExportAt ? `Last backup ${esc(fmtDate(d.lastExportAt.slice(0, 10)))}` : 'You haven’t saved a backup yet'} · ${d.totalWatches.toLocaleString('en-GB')} watches</div></div>
      <div class="row" style="gap:6px"><button class="btn small primary" data-backup type="button">${icon('down')} Save backup</button><button class="btn small ghost" data-snooze type="button">Later</button></div></div>` : ''}
    ${empty ? '' : '<section class="home-fun" id="homefun"></section>'}
    <section class="section" id="upnext" ${empty ? 'hidden' : ''}><div class="spread"><h2>Up next to watch</h2></div><div class="strip un-strip"><div class="loading" style="grid-column:1/-1">Checking your shows for new episodes…</div></div></section>
    <section class="section" id="sched" hidden><div class="spread"><div><h2>Upcoming schedule</h2><span class="tiny" id="schedrange"></span></div>
      <div class="row" style="gap:6px"><button class="btn small icon" id="schedprev" type="button" aria-label="Earlier days">${icon('back')}</button><button class="btn small icon" id="schednext" type="button" aria-label="Later days">${icon('next')}</button><button id="schedmore" type="button" hidden></button></div></div>
      <div class="sched" tabindex="0" aria-label="Upcoming episodes by day"></div></section>
    ${empty ? '' : `<section class="section" id="glance"></section>`}
    ${d.recent.length ? `<section class="section"><div class="spread"><h2>Recently watched</h2><a class="btn small ghost" href="#/history">See all ${icon('next')}</a></div><div class="stubs" id="recent">${d.recent.slice(0, 6).map(stubRow).join('')}</div></section>` : ''}
    <section class="section"><div class="spread"><h2>Watchlist</h2>${wl ? `<a class="btn small ghost" href="#/list/${esc(wl.id)}">All ${wl.count} ${icon('next')}</a>` : ''}</div>
      ${wlItems.length ? `<div class="strip">${wlItems.map((i) => titleCard(i.title, `<button class="btn small" data-logtitle="${esc(i.title.id)}" type="button" style="margin-top:6px">${icon('check')} Log</button>`)).join('')}</div>`
        : '<div class="empty">Nothing saved yet. Use the bookmark on any title or filmography to save it here.</div>'}
    </section>`;

  // ---- Fun: this month's challenges, a quick pick, and new badges
  (async () => {
    const box = $('#homefun', view);
    if (!box) return;
    try {
      const ch = await api.challenges();
      if (!view.isConnected) return;
      const done = ch.challenges.filter((c) => c.done).length;
      box.innerHTML = `<a class="hf-card" href="#/challenges"><span class="hf-e">🏆</span><div><strong>${done === 3 ? 'All challenges done!' : `${done} of 3 challenges done`}</strong><div class="tiny">${esc(ch.challenges.find((c) => !c.done)?.text || 'See you next month')}</div></div><span class="hf-dots">${ch.challenges.map((c) => `<i class="${c.done ? 'on' : ''}"></i>`).join('')}</span></a>
        <a class="hf-card" href="#/pick"><span class="hf-e">🎲</span><div><strong>What should I watch?</strong><div class="tiny">Spin your watchlist</div></div></a>`;
      announceBadges();
    } catch { box.remove(); }
  })();

  // ---- At a glance (14 / 30 days)
  const dayDetail = (x) => {
    if (!x) return '<span class="tiny">Tap a bar to see that day</span>';
    const label = esc(fmtDate(x.date, { weekday: 'long', day: 'numeric', month: 'long' }));
    if (!x.count) return `<strong>${label}</strong><span class="tiny">Nothing watched</span>`;
    const parts = [x.episodes ? `${x.episodes} episode${x.episodes === 1 ? '' : 's'}` : '', x.movies ? `${x.movies} film${x.movies === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
    return `<strong>${label}: ${esc(longMins(x.minutes))}</strong><span class="tiny">${esc(parts)}</span>
      <span class="tiny">${(x.titles || []).map((t) => esc(t.name) + (t.episodes > 1 ? ` (${t.episodes} eps)` : '')).join(', ')}</span>`;
  };
  const paintGlance = () => {
    const box = $('#glance', view);
    if (!box) return;
    const g = d.glance[ctx.glanceDays];
    if (ctx.glanceSel == null || ctx.glanceSel >= g.perDay.length || ctx.glanceDaysSel !== ctx.glanceDays) {
      // Start on the most recent day with something watched.
      let i = g.perDay.length - 1; while (i > 0 && !g.perDay[i].count) i--;
      ctx.glanceSel = i; ctx.glanceDaysSel = ctx.glanceDays;
    }
    const max = Math.max(1, ...g.perDay.map((x) => x.minutes));
    const every = g.days > 14 ? 3 : 1;
    box.innerHTML = `
      <div class="spread"><h2>At a glance</h2><div class="seg" id="gseg"><button class="${ctx.glanceDays === 14 ? 'on' : ''}" data-g="14" type="button">14 days</button><button class="${ctx.glanceDays === 30 ? 'on' : ''}" data-g="30" type="button">30 days</button></div></div>
      <div class="glance-facts"><span>${esc(longMins(g.minutes))} watched</span><span>${g.episodes} episode${g.episodes === 1 ? '' : 's'}</span><span>${g.movies} film${g.movies === 1 ? '' : 's'}</span></div>
      <div class="glance-chart" style="--n:${g.days}" role="img" aria-label="Minutes watched per day over the last ${g.days} days">
        ${g.perDay.map((x, i) => `<button class="gc${i === ctx.glanceSel ? ' sel' : ''}" data-gi="${i}" type="button" aria-label="${esc(fmtDate(x.date, { weekday: 'long', day: 'numeric', month: 'long' }))}: ${esc(longMins(x.minutes))}"><i style="height:${x.minutes ? Math.max(3, (x.minutes / max) * 100) : 0}%"></i><span>${(g.days - 1 - i) % every === 0 ? +x.date.slice(8) : ''}</span></button>`).join('')}
      </div>
      <div class="glance-day" id="gday">${dayDetail(g.perDay[ctx.glanceSel])}</div>
      <a class="btn small ghost" href="#/recap" style="margin-top:8px">Full recap ${icon('next')}</a>`;
  };
  paintGlance();

  // ---- Up next + schedule (catalogue lookups, loaded after the page shows)
  let track = null;
  const target = (t) => ({ ref: t.source !== 'manual' ? t.ref : null, title_id: t.id, title: t });
  (async () => {
    try { track = await api.tracking(); } catch (e) { track = { upNext: [], schedule: [], error: e.message }; }
    if (!view.isConnected) return;
    const un = $('#upnext', view);
    if (!track.upNext.length) {
      un.querySelector('.strip').outerHTML = `<div class="empty">${track.error ? esc(track.error) : 'You’re all caught up. Shows you’ve started will appear here when new episodes air.'}</div>`;
      un.hidden = empty;
    } else {
      un.hidden = false;
      un.querySelector('.strip').innerHTML = track.upNext.map((u, i) => {
        const pct = u.aired ? Math.round((u.watched / u.aired) * 100) : 0;
        return `<div class="un">
          <div class="un-art"><a href="${esc(titleHref(u.title))}">${poster(u.title)}</a>
            <button class="un-check" data-tick="${i}" type="button" aria-label="Mark ${esc(u.title.name)} ${esc(epCode(u.next))} as watched">${icon('check')}</button></div>
          <div class="behind"><span class="fill" style="width:${pct}%"></span><b>${u.behind} Behind</b></div>
          <button class="un-ep" data-unlog="${i}" type="button">${esc(epCode(u.next))}${u.next.name ? ` – ${esc(u.next.name)}` : ''}</button>
          <div class="un-show">${esc(u.title.name)}</div>
          <button class="un-hide" data-hide="${i}" type="button" aria-label="Stop tracking ${esc(u.title.name)}">Hide</button>
        </div>`;
      }).join('');
    }
    const sc = $('#sched', view);
    const items = track.schedule.filter((e) => localDate(e) >= todayIso);
    if (items.length) {
      sc.hidden = false;
      const groups = [];
      for (const e of items) { const k = localDate(e); if (!groups.length || groups[groups.length - 1].k !== k) groups.push({ k, list: [] }); groups[groups.length - 1].list.push(e); }
      const last = groups[groups.length - 1].k;
      $('#schedmore', sc).hidden = true;
      $('.sched', sc).innerHTML = groups.map((g) => `<div class="sched-day"><h3>${esc(dayLabel(g.k, todayIso))}</h3>${g.list.map((e) => `
        <a class="sched-row" href="${esc(titleHref(e.title))}">${poster(e.title)}<div><div class="t">${esc(e.title.name)}</div><div class="e">${esc(epCode(e))}${e.name ? ` ${esc(e.name)}` : ''}</div>
        <div class="tiny">${esc([airTime(e), e.network].filter(Boolean).join(' on ') || 'Air time not listed')}${e.watched ? ' · logged' : ''}</div>${e.overview ? `<p class="ep-ov">${esc(e.overview)}</p>` : ''}</div></a>`).join('')}</div>`).join('');
      $('#schedrange', sc).textContent = `${items.length} episode${items.length === 1 ? '' : 's'} up to ${fmtDate(last, { day: 'numeric', month: 'short' })}`;
      const strip = $('.sched', sc);
      const step = (dir) => strip.scrollBy({ left: dir * (strip.firstElementChild?.offsetWidth || 300) * 0.98, behavior: 'smooth' });
      $('#schedprev', sc).onclick = () => step(-1);
      $('#schednext', sc).onclick = () => step(1);
      strip.addEventListener('keydown', (ev) => { if (ev.key === 'ArrowRight') step(1); if (ev.key === 'ArrowLeft') step(-1); });
    }
  })();

  bindStubs(view, () => d.recent);
  view.addEventListener('click', async (e) => {
    const g = e.target.closest('[data-g]');
    if (g) { ctx.glanceDays = +g.dataset.g; paintGlance(); return; }
    const gi = e.target.closest('[data-gi]');
    if (gi) {
      ctx.glanceSel = +gi.dataset.gi;
      $$('#glance .gc', view).forEach((b) => b.classList.toggle('sel', b === gi));
      $('#gday', view).innerHTML = dayDetail(d.glance[ctx.glanceDays].perDay[ctx.glanceSel]);
      return;
    }
    if (e.target.closest('[data-backup]')) {
      try { const data = await downloadBackup(api); toast(`Backup saved: ${data.watches.length.toLocaleString('en-GB')} watches. Keep the file somewhere safe.`); $('#bkp', view)?.remove(); }
      catch (err) { toast(err.message, { bad: true }); }
      return;
    }
    if (e.target.closest('[data-snooze]')) {
      try { localStorage.setItem('vj-backup-snooze', new Date(Date.now() + 7 * 864e5).toISOString()); } catch { /* ignore */ }
      $('#bkp', view)?.remove();
      return;
    }
    const hide = e.target.closest('[data-hide]');
    if (hide && track) {
      const u = track.upNext[+hide.dataset.hide];
      try {
        await api.patchTitle(u.title.id, { hide_upnext: true });
        hide.closest('.un').remove();
        toast(`${u.title.name} hidden from Up next`, { action: 'Undo', onAction: async () => { await api.patchTitle(u.title.id, { hide_upnext: false }); window.dispatchEvent(new CustomEvent('vj:changed')); } });
      } catch (err) { toast(err.message, { bad: true }); }
      return;
    }
    const tick = e.target.closest('[data-tick]');
    if (tick && track) {
      const u = track.upNext[+tick.dataset.tick];
      tick.disabled = true;
      try {
        const { watch } = await api.addWatch({ ...target(u.title), title: undefined, season: u.next.season, episode: u.next.episode, episode_name: u.next.name || null,
          ...(u.next.runtime ? { runtime: u.next.runtime } : {}), watched_on: todayIso });
        toast(`Logged ${u.title.name} ${epCode(u.next)}`, { action: 'Undo', onAction: async () => { await api.delWatch(watch.id); window.dispatchEvent(new CustomEvent('vj:changed')); } });
        window.dispatchEvent(new CustomEvent('vj:changed'));
      } catch (err) { tick.disabled = false; toast(err.message, { bad: true }); }
      return;
    }
    const ul = e.target.closest('[data-unlog]');
    if (ul && track) { const u = track.upNext[+ul.dataset.unlog]; openLog({ ...target(u.title), preset: { season: u.next.season, episode: u.next.episode } }); }
    const lt = e.target.closest('[data-logtitle]');
    if (lt) { e.preventDefault(); const it = wlItems.find((i) => i.title.id === lt.dataset.logtitle); openLog(target(it.title)); }
  });
}

// ---------------------------------------------------------------- search (discovery)
export async function searchView(view, ctx) {
  let type = ctx.query.type || '';
  view.innerHTML = `
    <div class="page-head"><h1>Search</h1>
      <div class="searchbox">${icon('search')}<input type="search" id="sq" placeholder="Titles, actors, directors…" value="${esc(ctx.query.q || '')}" autocomplete="off" enterkeyhint="search"></div>
      <div class="chips"><button class="chip ${!type ? 'on' : ''}" data-type="" type="button">All</button><button class="chip ${type === 'movie' ? 'on' : ''}" data-type="movie" type="button">Films</button><button class="chip ${type === 'tv' ? 'on' : ''}" data-type="tv" type="button">TV</button></div>
    </div>
    <div id="sres"><p class="muted">Find a film or show, or jump into someone’s filmography.</p></div>`;
  const input = $('#sq', view), out = $('#sres', view);
  let seq = 0;
  const run = debounce(async () => {
    const q = input.value.trim();
    history.replaceState(null, '', `#/search${q ? `?q=${encodeURIComponent(q)}${type ? `&type=${type}` : ''}` : ''}`);
    if (q.length < 2) { out.innerHTML = '<p class="muted">Find a film or show, or jump into someone’s filmography.</p>'; return; }
    const my = ++seq;
    out.innerHTML = '<div class="loading">Searching…</div>';
    try {
      const r = await api.search(q, type);
      if (my !== seq) return;
      const people = r.people.slice(0, 6);
      out.innerHTML = `
        <h3 class="group-title">Titles</h3>
        ${r.titles.length ? `<div class="grid-posters">${r.titles.map((t) => titleCard(t)).join('')}</div>` : '<p class="muted">No titles found.</p>'}
        ${people.length ? `<h3 class="group-title" style="margin-top:28px">People</h3><div class="people">${people.map((p) => `<a class="person" href="${esc(personHref(p))}">${avatar(p)}<span class="n">${esc(p.name)}</span><span class="c">${esc(p.known_for || '')}</span></a>`).join('')}</div>` : ''}`;
    } catch (e) { if (my === seq) out.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  }, 280);
  input.addEventListener('input', run);
  view.addEventListener('click', (e) => {
    const c = e.target.closest('[data-type]');
    if (c) { type = c.dataset.type; $$('.chip', view).forEach((x) => x.classList.toggle('on', x === c)); run(); }
  });
  if (input.value) run();
  setTimeout(() => input.focus({ preventScroll: true }), 50);
}

// ---------------------------------------------------------------- title page
function groupCredits(credits, mediaType) {
  const cast = credits.filter((c) => c.role === 'cast').sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  const leads = cast.slice(0, 8), rest = cast.slice(8);
  const by = (r) => credits.filter((c) => c.role === r);
  return [
    ['Directed by', by('director'), 'director', mediaType === 'movie'],
    [mediaType === 'tv' ? 'Created by' : null, by('creator'), 'creator', mediaType === 'tv'],
    ['Written by', by('writer'), 'writer', mediaType === 'movie'],
    ['Lead actresses', leads.filter((c) => c.gender === 'female'), 'cast', false],
    ['Lead actors', leads.filter((c) => c.gender === 'male'), 'cast', false],
    ['Lead cast', leads.filter((c) => !c.gender), 'cast', !leads.length],
    ['Cast', rest, 'cast', false],
  ].filter(([label, list, , placeholder]) => label && (list.length || placeholder));
}
const personTile = (c) => `<a class="person" href="${esc(personHref(c))}">${avatar(c)}<span class="n">${esc(c.name)}</span><span class="c">${esc(c.character || (c.role !== 'cast' ? c.job : '') || '')}</span></a>`;

export async function titleView(view, ctx, { ref, savedId }) {
  view.innerHTML = '<div class="loading">Loading…</div>';
  let data = ref ? await api.catalogTitle(ref) : await api.savedTitle(savedId);
  if (!ref && data.title.source !== 'manual') { ref = data.title.ref; data = await api.catalogTitle(ref); }
  const { details, title, watches, lists } = data;
  const d = details || title;
  const tRef = ref || (title.source !== 'manual' ? title.ref : null);
  const credits = title?.credits?.length ? title.credits : details?.credits || [];
  if (!ctx.watchlistId) ctx.watchlistId = (await api.lists()).lists.find((l) => l.is_watchlist)?.id;
  const inWatchlist = lists.includes(ctx.watchlistId);
  const ratings = watches.filter((w) => w.rating).map((w) => w.rating);
  const seenEps = new Set(watches.filter((w) => w.episode != null).map((w) => `${w.season}:${w.episode}`));
  const seasons = details?.seasons || [];
  const groups = groupCredits(credits, d.media_type);
  document.title = `${d.name} · Viewing Journal`;
  view.innerHTML = `
    <section class="hero">
      ${d.backdrop || d.backdrop_url ? `<div class="hero-bg" style="background-image:url('${esc(encodeURI(d.backdrop || d.backdrop_url))}')"></div>` : ''}
      <div class="hero-grid">${poster(d)}
        <div class="hero-info">
          <h1>${esc(d.name)}</h1>
          ${(details?.original_name || title?.original_name) ? `<p class="orig" lang="${/[\u3040-\u30ff]/.test(details?.original_name || title?.original_name) ? 'ja' : /[\uac00-\ud7af]/.test(details?.original_name || title?.original_name) ? 'ko' : 'zh-Hant'}">${esc(details?.original_name || title?.original_name)}</p>` : ''}
          <div class="facts">${[d.year, typeLabel(d.media_type), d.runtime ? fmtMins(d.runtime) + (d.media_type === 'tv' ? ' / ep' : '') : null, ...(d.genres || []).slice(0, 3)].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</div>
          ${watches.length || details?.tmdb_rating ? `<div class="row">${watches.length ? `<span class="badge ok">${icon('check').replace('<svg', '<svg width="14" height="14" style="fill:none;stroke:currentColor;stroke-width:3"')} Watched ${watches.length}×</span>${ratings.length ? `<span class="rating">${Math.max(...ratings)}</span><span class="tiny">your best</span>` : ''}` : ''}
            ${details?.tmdb_rating ? `<a class="tmdb-link" href="https://www.themoviedb.org/${d.media_type === 'tv' ? 'tv' : 'movie'}/${esc(details.source_id)}" target="_blank" rel="noopener">${tmdbScore(details, true)}</a>` : ''}</div>` : ''}
          ${data.catalogError ? `<div class="tiny">Catalogue unavailable right now — showing your saved copy.</div>` : ''}
          <div class="row">
            <button class="btn primary" data-log type="button">${icon('plus')} Log ${watches.length ? 'again' : 'watch'}</button>
            <button class="btn ${inWatchlist ? 'on' : ''}" data-wl type="button" aria-pressed="${inWatchlist}">${icon('bookmark')} ${inWatchlist ? 'On watchlist' : 'Watchlist'}</button>
            <button class="btn icon" data-lists type="button" aria-label="Add to a list">${icon('list')}</button>
          </div>
        </div>
      </div>
    </section>
    ${d.media_type === 'tv' && seasons.length ? '<section class="cont" id="cont" aria-live="polite"></section>' : ''}
    ${d.overview ? `<p class="overview" style="margin-top:22px">${esc(d.overview)}</p>` : ''}
    <section class="section" id="wtw" hidden></section>
    <section class="section" id="minesec" ${watches.length ? '' : 'hidden'}><div class="spread"><h2>Your watches</h2></div><div class="stubs" id="mine">${watches.map((w) => stubRow({ ...w, title: { ...d, id: title?.id } })).join('')}</div></section>
    ${d.media_type === 'tv' && seasons.length ? `<section class="section" id="epsec"><div class="spread"><h2>Episodes</h2>
        <div class="row" style="gap:6px"><button class="btn small" data-markseason type="button">${icon('check')} Mark season watched</button>
        ${title?.id ? `<button class="btn small ghost" data-track type="button">${title.hide_upnext ? 'Show in Up next' : 'Stop tracking'}</button>` : ''}</div></div>
      ${title?.hide_upnext ? '<p class="tiny" style="margin:-4px 0 10px">Hidden from Up next and the schedule.</p>' : ''}
      <div class="show-prog" id="prog"></div>
      <div class="chips" id="seasons">${seasons.map((s) => `<button class="chip" data-season="${s.number}" type="button">${esc(s.name || `Season ${s.number}`)}<span class="cnt"></span></button>`).join('')}</div>
      <div class="episodes" id="eps" style="margin-top:12px"></div></section>` : ''}
    <section class="section"><div class="spread"><h2>Cast &amp; crew</h2><button class="btn small" data-credits type="button">${icon('edit')} Edit</button></div>
      ${groups.map(([label, list, role]) => `<h3 class="group-title">${esc(label)}</h3><div class="people">${list.map(personTile).join('')}${list.length ? '' : `<button class="person add" data-addrole="${role}" type="button" style="background:none;border:0;cursor:pointer;color:inherit"><span class="avatar">+</span><span class="n">Add</span><span class="c">Not in catalogue</span></button>`}</div>`).join('')}
    </section>`;

  const target = { ref: tRef, title_id: title?.id, title: d };
  const mine = () => watches.map((w) => ({ ...w, title: { ...d, id: title?.id, ref: tRef, source: title?.source || details?.source } }));
  bindStubs(view, mine);

  // ---- Episodes: one tap to log, progress, and what's next
  let curSeason = null, curEps = [];
  let tid = title?.id || null;
  const epCache = new Map();
  const isTV = d.media_type === 'tv' && seasons.length;
  const regular = seasons.filter((x) => x.number > 0).length ? seasons.filter((x) => x.number > 0) : seasons;
  const seenKey = (sn, en) => `${sn}:${en}`;
  const seen = () => new Set(watches.filter((w) => w.episode != null).map((w) => seenKey(w.season, w.episode)));
  const lastSeenOf = (sn, en) => watches.filter((w) => w.season === sn && w.episode === en).sort((a, b) => (a.watched_on < b.watched_on ? 1 : -1))[0];
  const loadSeason = async (n) => { if (!epCache.has(n)) epCache.set(n, (await api.season(tRef, n)).episodes); return epCache.get(n); };
  const countIn = (n, set = seen()) => [...set].filter((k) => +k.split(':')[0] === n).length;
  /** The first episode after the furthest one you've logged (regular seasons only), or S1E1. */
  function nextUp() {
    const s0 = seen();
    const done = watches.filter((w) => w.episode != null && regular.some((x) => x.number === w.season));
    const last = done.sort((a, b) => a.season - b.season || a.episode - b.episode).pop();
    const startIdx = last ? regular.findIndex((x) => x.number === last.season) : 0;
    for (let i = Math.max(0, startIdx); i < regular.length; i++) {
      const sn = regular[i].number, from = last && i === startIdx ? last.episode + 1 : 1;
      for (let en = from; en <= (regular[i].episode_count || 0); en++) if (!s0.has(seenKey(sn, en))) return { season: sn, episode: en, started: !!last };
    }
    return null;
  }
  function paintProgress() {
    if (!isTV) return;
    const s0 = seen();
    $$('#seasons .chip', view).forEach((c) => {
      const n = +c.dataset.season, sx = seasons.find((x) => x.number === n), have = countIn(n, s0);
      const total = sx?.episode_count || 0;
      c.classList.toggle('complete', !!total && have >= total);
      $('.cnt', c).textContent = have ? (total && have >= total ? ' ✓' : ` ${have}/${total || '?'}`) : '';
    });
    const total = regular.reduce((n, x) => n + (x.episode_count || 0), 0);
    const have = regular.reduce((n, x) => n + Math.min(countIn(x.number, s0), x.episode_count || 0), 0);
    const pct = total ? Math.round((have / total) * 100) : 0;
    $('#prog', view).innerHTML = have ? `<div class="prog-bar"><span style="width:${pct}%"></span></div><span class="tiny"><b>${have}</b> of ${total} episodes · ${pct}%</span>` : '';
  }
  async function paintCont() {
    const box = $('#cont', view);
    if (!box) return;
    const nx = nextUp();
    if (!nx) {
      box.innerHTML = countIn(regular[0]?.number) ? `<div class="cont-card done"><div><div class="tiny">All caught up</div><div class="cont-ep">You’ve logged every episode so far 🎉</div></div></div>` : '';
      return;
    }
    box.innerHTML = `<div class="cont-card"><div class="cont-txt"><div class="tiny">${nx.started ? 'Next up' : 'Start watching'}</div><div class="cont-ep">S${nx.season} E${nx.episode}</div></div></div>`;
    let ep = null;
    try { ep = (await loadSeason(nx.season)).find((e) => e.episode === nx.episode); } catch { /* show without details */ }
    if (!view.isConnected) return;
    const future = ep?.airdate && ep.airdate > todayISO();
    box.innerHTML = `<div class="cont-card">
      <button class="cont-txt" data-open="${nx.season}|${nx.episode}" type="button"><span class="tiny">${future ? 'Coming next' : nx.started ? 'Next up' : 'Start watching'}</span>
        <span class="cont-ep">S${nx.season} E${nx.episode}${ep?.name ? ` · ${esc(ep.name)}` : ''}</span>
        <span class="tiny">${esc([ep?.airdate ? (future ? `Airs ${fmtDate(ep.airdate)}` : fmtDate(ep.airdate)) : '', ep?.runtime ? fmtMins(ep.runtime) : ''].filter(Boolean).join(' · '))}</span></button>
      ${future ? '' : `<button class="btn primary cont-tick" data-quick="${nx.season}|${nx.episode}" type="button">${icon('check')} Watched</button>`}</div>`;
  }
  function epRow(n, e, s0, nx) {
    const isSeen = s0.has(seenKey(n, e.episode));
    const future = e.airdate && e.airdate > todayISO();
    const last = isSeen ? lastSeenOf(n, e.episode) : null;
    const isNext = nx && nx.season === n && nx.episode === e.episode;
    const label = `S${n} E${e.episode}`;
    return `<div class="ep ${isSeen ? 'seen' : ''} ${isNext ? 'next' : ''}" data-row="${n}|${e.episode}">
      <button class="ep-tick" data-quick="${n}|${e.episode}" type="button" aria-pressed="${isSeen}" ${future ? 'disabled' : ''}
        aria-label="${isSeen ? `${label} watched. Log it again` : future ? `${label} hasn’t aired yet` : `Mark ${label} watched`}">${icon('check')}</button>
      <div class="ep-main"><button class="ep-name" data-open="${n}|${e.episode}" type="button"><span class="ep-no">E${e.episode}</span> ${esc(e.name || `Episode ${e.episode}`)}${isNext ? ' <span class="tag-next">Next</span>' : ''}</button>
        <div class="tiny">${esc([e.airdate ? (future ? `Airs ${fmtDate(e.airdate)}` : fmtDate(e.airdate)) : '', e.runtime ? fmtMins(e.runtime) : ''].filter(Boolean).join(' · '))}${last ? ` · <span class="ok-txt">watched ${esc(fmtDate(last.watched_on))}${last.rating ? ` · ★ ${last.rating}` : ''}</span>` : ''}</div>
        ${e.overview ? `<p class="ep-ov" data-ov>${esc(e.overview)}</p>` : ''}</div></div>`;
  }
  async function showSeason(n) {
    const box = $('#eps', view);
    $$('#seasons .chip', view).forEach((c) => c.classList.toggle('on', +c.dataset.season === n));
    if (!epCache.has(n)) box.innerHTML = '<div class="loading">Loading episodes…</div>';
    try {
      const episodes = await loadSeason(n);
      if (!view.isConnected) return;
      curSeason = n; curEps = episodes;
      const s0 = seen(), nx = nextUp();
      box.innerHTML = episodes.map((e) => epRow(n, e, s0, nx)).join('') || '<p class="muted">No episode list available.</p>';
    } catch (err) { box.innerHTML = `<div class="err">${esc(err.message)}</div>`; }
  }
  /** Repaint everything that depends on your watches, without reloading the page. */
  function refreshLocal() {
    paintProgress(); paintCont();
    if (curSeason != null) showSeason(curSeason);
    const mine = $('#mine', view), sec = $('#minesec', view);
    if (mine) { mine.innerHTML = watches.map((w) => stubRow({ ...w, title: { ...d, id: tid } })).join(''); sec.hidden = !watches.length; }
  }
  async function quickLog(sn, en, btn) {
    if (btn) btn.disabled = true;
    let ep = null;
    try { ep = (await loadSeason(sn)).find((e) => e.episode === en); } catch { /* log without the name */ }
    try {
      const body = { ...(tid ? { title_id: tid } : { ref: tRef, snapshot: snapshotOf(d) }), season: sn, episode: en, episode_name: ep?.name || null,
        ...(ep?.runtime ? { runtime: ep.runtime } : {}), watched_on: todayISO(), watched_time: nowTime() };
      const { watch: w } = await api.addWatch(body);
      tid = w.title_id || w.title?.id || tid;
      watches.unshift(w);
      refreshLocal();
      const label = `S${sn} E${en}`;
      toast(`Logged ${label}${ep?.name ? ` · ${ep.name}` : ''}`, { actions: [
        { label: 'Undo', onAction: async () => { try { await api.delWatch(w.id); const i = watches.findIndex((x) => x.id === w.id); if (i >= 0) watches.splice(i, 1); refreshLocal(); } catch (err) { toast(err.message, { bad: true }); } } },
        { label: 'Rate', onAction: () => openQuickRate(w, `${d.name} ${label}`, (r) => { w.rating = r; refreshLocal(); }) },
      ] });
      setTimeout(announceBadges, 900);
    } catch (err) { toast(err.message, { bad: true }); if (btn) btn.disabled = false; }
  }
  if (isTV) {
    // Open on the season you're up to (Specials only if that's all you've watched).
    const nx = nextUp();
    const lastAny = watches.filter((w) => w.episode != null).sort((a, b) => a.season - b.season || a.episode - b.episode).pop();
    const start = nx?.season ?? (lastAny && seasons.some((x) => x.number === lastAny.season) ? lastAny.season : regular[regular.length - 1]?.number ?? seasons[0].number);
    paintProgress(); paintCont(); showSeason(start);
  }
  if (tRef && tRef.startsWith('tmdb:')) {
    api.providers(tRef).then(({ providers: pr }) => {
      const box = $('#wtw', view);
      if (!box || !pr) return;
      const group = (label, list) => (list.length ? `<div class="wtw-g"><span class="tiny">${label}</span><div class="wtw-logos">${list.map((x) => `<span class="wtw-p" title="${esc(x.name)}">${x.logo ? `<img src="${esc(x.logo)}" alt="${esc(x.name)}" loading="lazy" referrerpolicy="no-referrer">` : esc(x.name)}</span>`).join('')}</div></div>` : '');
      const html = group('Stream', pr.stream) + group('Free', pr.free) + group('Rent', pr.rent) + group('Buy', pr.buy);
      if (!html) return;
      box.innerHTML = `<div class="spread"><h2>Where to watch in the UK</h2></div><div class="wtw">${html}</div>
        <p class="tiny" style="margin-top:8px">${pr.link ? `<a href="${esc(pr.link)}" target="_blank" rel="noopener">See all options</a> · ` : ''}Data from JustWatch</p>`;
      box.hidden = false;
    }).catch(() => {});
  }

  function openMarkSeason() {
    if (curSeason == null) return;
    const seenNow = new Set(watches.filter((w) => w.season === curSeason && w.episode != null).map((w) => w.episode));
    const t0 = todayISO();
    const aired = curEps.filter((e) => !e.airdate || e.airdate <= t0);
    const todo = aired.filter((e) => !seenNow.has(e.episode));
    const s = sheet(`<div class="sheet-head"><h2>Mark Season ${curSeason} watched</h2><button class="btn icon ghost" data-close type="button" aria-label="Close">${icon('close')}</button></div>
      ${todo.length ? `<form class="form" id="msf">
        <p style="margin:0">This logs <strong>${todo.length} episode${todo.length === 1 ? '' : 's'}</strong> you haven’t logged yet${aired.length < curEps.length ? `, leaving out ${curEps.length - aired.length} that haven’t aired` : ''}.</p>
        <label class="f">Watched on<input type="date" id="msdate" value="${t0}" max="${t0}" required></label>
        <button class="btn primary" type="submit" style="justify-content:center">Log ${todo.length} episode${todo.length === 1 ? '' : 's'}</button></form>`
        : `<p>You’ve already logged every aired episode of this season.</p><button class="btn" data-close type="button">Close</button>`}`);
    $('#msf', s.el)?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = ev.submitter; if (btn) { btn.disabled = true; btn.textContent = 'Logging…'; }
      const date = $('#msdate', s.el).value;
      const rows = todo.map((e) => ({ ref: tRef, snapshot: { name: d.name, year: d.year, media_type: 'tv' }, season: curSeason, episode: e.episode, episode_name: e.name || null, ...(e.runtime ? { runtime: e.runtime } : {}), watched_on: date }));
      try { const r = await api.importTextCommit(rows, true); s.close(); toast(`Logged ${r.created} episode${r.created === 1 ? '' : 's'} of Season ${curSeason}`); changed(); }
      catch (err) { toast(err.message, { bad: true }); if (btn) { btn.disabled = false; btn.textContent = 'Try again'; } }
    });
  }

  view.addEventListener('click', async (e) => {
    if (e.target.closest('[data-log]')) openLog({ ...target });
    if (e.target.closest('[data-lists]')) openListPicker(target);
    const wlb = e.target.closest('[data-wl]');
    if (wlb) {
      try {
        let tid = title?.id;
        if (inWatchlist && !tid) return;
        await toggleWatchlist({ ...target, title_id: tid, on: inWatchlist });
      } catch (err) { toast(err.message, { bad: true }); }
    }
    if (e.target.closest('[data-markseason]')) { openMarkSeason(); return; }
    if (e.target.closest('[data-track]')) {
      try { await api.patchTitle(title.id, { hide_upnext: !title.hide_upnext }); toast(title.hide_upnext ? 'Back in Up next' : 'Hidden from Up next'); changed(); }
      catch (err) { toast(err.message, { bad: true }); }
      return;
    }
    if (e.target.closest('[data-credits]')) openCreditsEditor({ ...target, credits });
    const ar = e.target.closest('[data-addrole]');
    if (ar) openCreditsEditor({ ...target, credits, focusRole: ar.dataset.addrole });
    const sb = e.target.closest('[data-season]');
    if (sb) { showSeason(+sb.dataset.season); return; }
    const ov = e.target.closest('[data-ov]');
    if (ov) { ov.classList.toggle('open'); return; }
    const q = e.target.closest('[data-quick]');
    if (q) {
      const [sn, en] = q.dataset.quick.split('|').map(Number);
      if (seen().has(seenKey(sn, en))) openLog({ ...target, title_id: tid, preset: { season: sn, episode: en, rewatch: true } });
      else quickLog(sn, en, q);
      return;
    }
    const op = e.target.closest('[data-open]');
    if (op) { const [sn, en] = op.dataset.open.split('|').map(Number); openLog({ ...target, title_id: tid, preset: { season: sn, episode: en } }); }
  });
}

// ---------------------------------------------------------------- person page
export async function personView(view, ctx, key) {
  view.innerHTML = '<div class="loading">Loading filmography…</div>';
  const p = await api.person(key);
  if (!ctx.watchlistId) ctx.watchlistId = (await api.lists()).lists.find((l) => l.is_watchlist)?.id;
  document.title = `${p.name} · Viewing Journal`;
  const st = { type: '', role: '', sort: 'new' };
  const roles = [...new Set(p.credits.flatMap((c) => c.roles))];
  const roleName = { cast: 'Acting', director: 'Directing', writer: 'Writing', creator: 'Created' };
  const watchedCount = p.credits.filter((c) => c.watches).length;
  view.innerHTML = `
    <div class="person-hero">${avatar(p)}<div class="stack" style="gap:8px"><h1>${esc(p.name)}</h1>
      <div class="facts">${[p.known_for, p.birthday ? `Born ${fmtDate(p.birthday)}` : null, `${p.credits.length} credits`, watchedCount ? `${watchedCount} watched` : null].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</div></div></div>
    ${p.bio ? `<p class="bio" id="bio" style="margin-top:18px">${esc(p.bio)}</p>${p.bio.length > 320 ? '<button class="btn small ghost" data-bio type="button">Read more</button>' : ''}` : ''}
    <div class="section stack">
      <div class="row"><div class="seg" id="ftype"><button class="on" data-v="" type="button">All</button><button data-v="movie" type="button">Films</button><button data-v="tv" type="button">TV</button></div>
        <div class="seg" id="fsort"><button class="on" data-v="new" type="button">Newest</button><button data-v="old" type="button">Oldest</button><button data-v="pop" type="button">Popular</button></div></div>
      ${roles.length > 1 ? `<div class="chips" id="frole"><button class="chip on" data-v="" type="button">Every role</button>${roles.map((r) => `<button class="chip" data-v="${r}" type="button">${roleName[r] || r}</button>`).join('')}</div>` : ''}
    </div>
    <div class="grid-posters" id="films" style="margin-top:18px"></div>`;
  const paint = () => {
    let list = p.credits.filter((c) => (!st.type || c.media_type === st.type) && (!st.role || c.roles.includes(st.role)));
    list = list.sort(st.sort === 'pop' ? (a, b) => (b.popularity || 0) - (a.popularity || 0) : st.sort === 'old' ? (a, b) => (a.year || 9999) - (b.year || 9999) : (a, b) => (b.year || 9999) - (a.year || 9999));
    $('#films', view).innerHTML = list.map((c) => {
      const onWl = c.lists?.includes(ctx.watchlistId);
      return `<div class="card-title"><a href="${esc(titleHref(c))}" style="display:grid;gap:8px;text-decoration:none;position:relative">${poster(c)}
        <span class="corner">${c.watches ? `<span class="badge ok">✓ ${c.watches > 1 ? `×${c.watches}` : 'Seen'}</span>` : ''}${onWl ? '<span class="badge">Saved</span>' : ''}</span>
        <div><div class="name">${esc(c.name)}</div>${origLine(c)}<div class="meta">${esc([c.year, typeLabel(c.media_type)].filter(Boolean).join(' · '))}${c.character ? `<br>as ${esc(c.character)}` : c.job ? `<br>${esc(c.job)}` : ''}</div></div></a>
        <div class="card-actions"><button class="btn small" data-plog="${esc(c.ref)}" type="button" aria-label="Log ${esc(c.name)}">${icon('check')}</button><button class="btn small ${onWl ? 'on' : ''}" data-psave="${esc(c.ref)}" type="button" aria-label="Save ${esc(c.name)}">${icon('bookmark')}</button></div></div>`;
    }).join('') || '<p class="muted">No credits match these filters.</p>';
  };
  paint();
  const segs = { ftype: 'type', fsort: 'sort', frole: 'role' };
  view.addEventListener('click', async (e) => {
    const sb = e.target.closest('[data-v]');
    if (sb) { const g = sb.parentElement; st[segs[g.id]] = sb.dataset.v; $$('[data-v]', g).forEach((x) => x.classList.toggle('on', x === sb)); paint(); return; }
    if (e.target.closest('[data-bio]')) { $('#bio', view).classList.toggle('open'); e.target.closest('[data-bio]').remove(); }
    const lg = e.target.closest('[data-plog]');
    if (lg) { const c = p.credits.find((x) => x.ref === lg.dataset.plog); openLog({ ref: c.ref, title: c }); }
    const sv = e.target.closest('[data-psave]');
    if (sv) {
      const c = p.credits.find((x) => x.ref === sv.dataset.psave);
      if (c.lists?.includes(ctx.watchlistId)) { openListPicker({ ref: c.ref, title: c }); return; }
      try { await toggleWatchlist({ ref: c.ref, title: c, on: false }); c.lists = [...(c.lists || []), ctx.watchlistId]; paint(); } catch (err) { toast(err.message, { bad: true }); }
    }
  });
}

export { openSearch };
