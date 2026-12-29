import { api } from './api.js';
import { esc, $, $$, poster, avatar, icon, fmtDate, fmtMins, typeLabel, titleHref, personHref, debounce, toast, confirmSheet, downloadBackup, origLine } from './ui.js';
import { openLog, openSearch, changed } from './sheets.js';
import { stubRow, bindStubs, titleCard } from './views.js';
import { parseTrakt } from './trakt.js';
import { shareCard } from './share.js';
import { moodOf } from './logic/fun.js';
import { onStatus, pull, push, syncStatus } from './store.js';

// ---------------------------------------------------------------- history
export async function historyView(view, ctx) {
  const st = { q: ctx.query.q || '', type: '', items: [], total: 0 };
  view.innerHTML = `
    <div class="page-head"><h1>History</h1>
      <div class="searchbox">${icon('search')}<input type="search" id="hq" placeholder="Search by title, actor, director or note" value="${esc(st.q)}" autocomplete="off"></div>
      <div class="spread"><div class="chips"><button class="chip on" data-t="" type="button">Everything</button><button class="chip" data-t="movie" type="button">Films</button><button class="chip" data-t="tv" type="button">TV</button></div><span class="tiny" id="hcount"></span></div>
    </div>
    <div id="hlist"><div class="loading">Loading…</div></div>
    <div class="row" style="justify-content:center;margin-top:18px"><button class="btn" id="more" type="button" hidden>Load more</button></div>`;
  const out = $('#hlist', view);
  let seq = 0;
  async function load(reset) {
    const my = ++seq;
    if (reset) { st.items = []; }
    const r = await api.watches({ q: st.q, type: st.type, limit: 60, offset: st.items.length });
    if (my !== seq) return;
    st.items = st.items.concat(r.items); st.total = r.total;
    $('#hcount', view).textContent = `${r.total.toLocaleString('en-GB')} watch${r.total === 1 ? '' : 'es'}`;
    $('#more', view).hidden = st.items.length >= st.total;
    if (!st.items.length) {
      out.innerHTML = st.q || st.type ? `<div class="empty">Nothing in your history matches “${esc(st.q)}”.</div>`
        : `<div class="empty"><h2>No watches yet</h2><div class="row" style="justify-content:center"><button class="btn primary" data-action="quick-log" type="button">${icon('plus')} Log a watch</button><a class="btn" href="#/data">Import</a></div></div>`;
      return;
    }
    const groups = [];
    for (const w of st.items) {
      const k = w.watched_on.slice(0, 7);
      if (!groups.length || groups[groups.length - 1].k !== k) groups.push({ k, items: [] });
      groups[groups.length - 1].items.push(w);
    }
    out.innerHTML = groups.map((g) => `<div class="month-head">${esc(fmtDate(g.k + '-01', { month: 'long', year: 'numeric' }))}<span>${g.items.length}${st.items.length < st.total && g === groups[groups.length - 1] ? '+' : ''}</span></div><div class="stubs">${g.items.map(stubRow).join('')}</div>`).join('');
  }
  const run = debounce(() => { history.replaceState(null, '', st.q ? `#/history?q=${encodeURIComponent(st.q)}` : '#/history'); load(true).catch((e) => { out.innerHTML = `<div class="err">${esc(e.message)}</div>`; }); }, 220);
  $('#hq', view).addEventListener('input', (e) => { st.q = e.target.value.trim(); run(); });
  view.addEventListener('click', (e) => {
    const c = e.target.closest('[data-t]');
    if (c) { st.type = c.dataset.t; $$('[data-t]', view).forEach((x) => x.classList.toggle('on', x === c)); run(); }
    if (e.target.id === 'more') load(false);
  });
  bindStubs(view, () => st.items);
  await load(true);
}

// ---------------------------------------------------------------- lists
const collage = (posters) => {
  const ps = (posters || []).filter((p) => /^https:\/\//.test(p)).slice(0, 4);
  if (!ps.length) return `<div class="collage one"><div class="ph" style="--h:340">${icon('bookmark').replace('<svg', '<svg width="34" height="34" style="fill:none;stroke:currentColor;stroke-width:1.6"')}</div></div>`;
  return `<div class="collage ${ps.length < 4 ? 'one' : ''}">${(ps.length < 4 ? ps.slice(0, 1) : ps).map((p) => `<img src="${esc(p)}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join('')}</div>`;
};
export async function listsView(view, ctx) {
  view.innerHTML = '<div class="page-head"><h1>Lists</h1></div><div class="loading">Loading…</div>';
  const { lists } = await api.lists();
  ctx.watchlistId = lists.find((l) => l.is_watchlist)?.id;
  view.innerHTML = `
    <div class="page-head"><div class="spread"><h1>Lists</h1><button class="btn" data-new type="button">${icon('plus')} New list</button></div></div>
    <form class="row" id="newlist" hidden style="margin-bottom:18px;flex-wrap:nowrap"><input type="text" name="name" placeholder="List name, e.g. Hong Kong cinema" maxlength="120" aria-label="List name"><button class="btn primary" type="submit">Create</button></form>
    <div class="lists">${lists.map((l) => `<a class="list-card" href="#/list/${esc(l.id)}">${collage(l.posters)}<div><h3>${esc(l.name)}</h3><div class="tiny">${l.count} title${l.count === 1 ? '' : 's'}${l.is_watchlist ? ' · to watch' : ''}</div></div></a>`).join('')}</div>`;
  view.addEventListener('click', (e) => { if (e.target.closest('[data-new]')) { $('#newlist', view).hidden = false; $('#newlist input', view).focus(); } });
  $('#newlist', view).addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = new FormData(e.target).get('name').trim();
    if (!name) return;
    try { const { list } = await api.addList(name); location.hash = `#/list/${list.id}`; } catch (err) { toast(err.message, { bad: true }); }
  });
}

export async function listView(view, ctx, id) {
  view.innerHTML = '<div class="loading">Loading…</div>';
  const { list, items } = await api.list(id);
  document.title = `${list.name} · Viewing Journal`;
  let filter = '';
  view.innerHTML = `
    <div class="page-head">
      <a class="btn small ghost" href="#/lists" style="justify-self:start">${icon('back')} Lists</a>
      <div class="spread"><h1 id="lname">${esc(list.name)}</h1>
        <div class="row"><button class="btn primary" data-addtitles type="button">${icon('plus')} Add titles</button>
        ${list.is_watchlist ? '' : `<button class="btn" data-rename type="button">Rename</button><button class="btn danger icon" data-dellist type="button" aria-label="Delete list">${icon('trash')}</button>`}</div></div>
      ${items.length ? `<div class="chips"><button class="chip on" data-f="" type="button">All ${items.length}</button><button class="chip" data-f="unseen" type="button">Not watched</button><button class="chip" data-f="seen" type="button">Watched</button></div>` : ''}
    </div>
    <div id="litems"></div>`;
  const paint = () => {
    const shown = items.filter((i) => !filter || (filter === 'seen' ? i.watches : !i.watches));
    $('#litems', view).innerHTML = items.length ? `<div class="grid-posters">${shown.map((i) => `
      <div class="card-title"><a href="${esc(titleHref(i.title))}" style="display:grid;gap:8px;text-decoration:none;position:relative">${poster(i.title)}
        <span class="corner">${i.watches ? `<span class="badge ok">✓${i.watches > 1 ? ` ×${i.watches}` : ''}</span>` : ''}${i.best_rating ? `<span class="rating">${i.best_rating}</span>` : ''}</span>
        <div><div class="name">${esc(i.title.name)}</div><div class="meta">${esc([i.title.year, typeLabel(i.title.media_type)].filter(Boolean).join(' · '))}</div></div></a>
        <div class="card-actions"><button class="btn small primary" data-log="${esc(i.title.id)}" type="button">${icon('check')} Log</button><button class="btn small icon" data-rm="${esc(i.title.id)}" type="button" aria-label="Remove ${esc(i.title.name)}">${icon('close')}</button></div></div>`).join('')}</div>`
      : `<div class="empty">This list is empty.<button class="btn primary" data-addtitles type="button">${icon('plus')} Add titles</button></div>`;
  };
  paint();
  view.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-f]');
    if (f) { filter = f.dataset.f; $$('[data-f]', view).forEach((x) => x.classList.toggle('on', x === f)); paint(); }
    if (e.target.closest('[data-addtitles]')) openSearch({ mode: 'list', listId: list.id, listName: list.name });
    const lg = e.target.closest('[data-log]');
    if (lg) { const it = items.find((i) => i.title.id === lg.dataset.log); openLog({ ref: it.title.source !== 'manual' ? it.title.ref : null, title_id: it.title.id, title: it.title }); }
    const rm = e.target.closest('[data-rm]');
    if (rm) { try { await api.removeFromList(list.id, rm.dataset.rm); toast('Removed'); changed(); } catch (err) { toast(err.message, { bad: true }); } }
    if (e.target.closest('[data-dellist]')) {
      if (!(await confirmSheet(`Delete “${list.name}”? The titles stay in your history.`))) return;
      await api.delList(list.id); location.hash = '#/lists';
    }
    if (e.target.closest('[data-rename]')) {
      const h = $('#lname', view);
      h.outerHTML = `<form id="rn" class="row" style="flex:1;flex-wrap:nowrap"><input type="text" name="name" value="${esc(list.name)}" maxlength="120" aria-label="List name"><button class="btn primary" type="submit">Save</button></form>`;
      $('#rn input', view).focus();
      $('#rn', view).addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try { await api.renameList(list.id, new FormData(ev.target).get('name')); changed(); } catch (err) { toast(err.message, { bad: true }); }
      });
    }
  });
}

// ---------------------------------------------------------------- recap
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PEOPLE_TABS = [['actors', 'Actors'], ['actresses', 'Actresses'], ['directors', 'Directors'], ['writers', 'Writers']];
const plural = (n, one, many) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
function peopleList(list) {
  if (!list.length) return '<p class="muted">No one here yet for this period.</p>';
  const seasonText = (w) => (w.media_type === 'tv' ? (w.seasons.length ? `Season${w.seasons.length > 1 ? 's' : ''} ${w.seasons.join(', ')}` : 'TV') : 'Film');
  return `<div class="rank">${list.map((p, i) => `<div class="pp">
    <button class="rank-row pp-row" data-pp="${i}" type="button" aria-expanded="false"><span class="pos">${i + 1}</span>${avatar(p)}
      <div><div style="font-weight:700;line-height:1.25">${esc(p.name)}</div><div class="tiny">${esc([p.films ? plural(p.films, 'film', 'films') : '', p.seasons ? plural(p.seasons, 'TV season', 'TV seasons') : ''].filter(Boolean).join(' · '))}</div></div>
      <span class="badge">${p.count}</span></button>
    <div class="pp-works" hidden>
      <div class="strip pp-strip">${(p.works || []).map((w) => `<a class="card-title" href="#/saved/${esc(w.id)}">${poster(w)}<div class="name">${esc(w.name)}</div><div class="meta">${esc(seasonText(w))}</div></a>`).join('')}</div>
      <a class="btn small ghost" href="${esc(personHref(p))}">Full filmography ${icon('next')}</a>
    </div></div>`).join('')}</div>`;
}
const hourLabel = (h) => `${String(h).padStart(2, '0')}:00`;
function whenHtml(w) {
  if (!w || !w.total) return '';
  const maxD = Math.max(1, ...w.byWeekday.map((d) => d.count));
  const maxH = Math.max(1, ...w.byHour.map((d) => d.count));
  const headline = [w.busiestDay ? `You watch most on <strong>${esc(w.busiestDay)}s</strong>` : '', w.busiestHour != null ? `usually around <strong>${hourLabel(w.busiestHour)}–${hourLabel((w.busiestHour + 1) % 24)}</strong>` : ''].filter(Boolean).join(', ');
  return `<section class="section"><div class="spread"><h2>When you watch</h2></div>
    <p class="glance-facts" style="display:block;margin:6px 0 16px">${headline}.</p>
    <div class="two-col">
      <div><h3 class="group-title" style="margin-top:0">Day of the week</h3>
        <div class="cols" style="--n:7">${w.byWeekday.map((d) => `<div class="c" title="${esc(d.name)}: ${d.count} watches, ${esc(fmtMins(d.minutes))}"><span>${d.count || ''}</span><i class="${d.count ? '' : 'zero'}" style="height:${Math.max(2, (d.count / maxD) * 110)}px;${d.name === w.busiestDay ? '' : 'opacity:.55'}"></i><span>${esc(d.name.slice(0, 3))}</span></div>`).join('')}</div></div>
      <div><h3 class="group-title" style="margin-top:0">Time of day</h3>
        ${w.timed ? `<div class="cols hours" style="--n:24">${w.byHour.map((h) => `<div class="c" title="${hourLabel(h.hour)}: ${h.count} watches"><i class="${h.count ? '' : 'zero'}" style="height:${Math.max(2, (h.count / maxH) * 110)}px;${h.hour === w.busiestHour ? '' : 'opacity:.55'}"></i><span>${h.hour % 6 === 0 ? hourLabel(h.hour).slice(0, 2) : ''}</span></div>`).join('')}</div>
        <p class="tiny" style="margin-top:8px">Based on ${plural(w.timed, 'watch', 'watches')} with a time (${Math.round((w.timed / w.total) * 100)}%)</p>` : '<p class="muted">Add a time when you log a watch to see this.</p>'}</div>
    </div></section>`;
}

export async function recapView(view, ctx) {
  ctx.peopleTab = ctx.peopleTab || 'actors';
  const now = new Date();
  const st = ctx.recapState || (ctx.recapState = { period: 'month', year: now.getFullYear(), month: now.getMonth() + 1 });
  view.innerHTML = '<div class="page-head"><h1>Recap</h1></div><div class="loading">Crunching your nights in…</div>';
  const r = await api.recap(st);
  const t = r.totals, prev = r.previous;
  const prevName = prev ? (st.period === 'month' ? MONTHS[(st.month + 10) % 12] : String(st.year - 1)) : '';
  const delta = (k, fmt = (x) => x) => {
    if (!prev) return '';
    const dd = prev.delta[k];
    if (!dd.diff) return `<span class="d">same as ${esc(prevName)}</span>`;
    const up = dd.diff > 0;
    return `<span class="d ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${esc(fmt(Math.abs(dd.diff)))}${dd.pct != null ? ` (${up ? '+' : '−'}${Math.abs(dd.pct)}%)` : ''} vs ${esc(prevName)}</span>`;
  };
  const tile = (k, label, v, key, fmt) => `<div class="tile"><span class="k">${label}</span><span class="v">${v}</span>${key ? delta(key, fmt) : ''}</div>`;
  const maxG = Math.max(1, ...r.topGenres.map((g) => g.count));
  const bd = r.breakdown || [];
  const maxB = Math.max(1, ...bd.map((b) => b.minutes));
  let calendar = '';
  if (r.calendar) {
    const first = new Date(r.calendar[0].date + 'T12:00:00').getDay();
    const offset = (first + 6) % 7;
    const maxM = Math.max(1, ...r.calendar.map((c) => c.minutes));
    const lvl = (c) => (!c.count ? 0 : Math.max(1, Math.ceil((c.minutes / maxM) * 4)));
    calendar = `<section class="section"><div class="spread"><h2>Every day</h2><span class="tiny">${t.activeDays} active day${t.activeDays === 1 ? '' : 's'}${r.streak.days > 1 ? ` · best run ${esc(fmtDate(r.streak.start, { day: 'numeric', month: 'short' }))}–${esc(fmtDate(r.streak.end, { day: 'numeric', month: 'short' }))}` : ''}</span></div>
      <div class="cal">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => `<span class="dow">${x}</span>`).join('')}${'<span class="day blank"></span>'.repeat(offset)}${r.calendar.map((c) => `<button class="day" data-l="${lvl(c)}" data-bday="${c.date}" type="button" aria-label="${esc(fmtDate(c.date))}: ${c.count} watch${c.count === 1 ? '' : 'es'}, ${esc(fmtMins(c.minutes))}">${+c.date.slice(8)}</button>`).join('')}</div>
      <p class="tiny" style="margin-top:6px">Tap a day to see what you watched</p><div id="pick-cal" class="pick"></div></section>`;
  }
  const rankTitles = (list, right) => list.length ? `<div class="rank">${list.map((x, i) => `<a class="rank-row" href="${esc(titleHref({ ...x, ref: null, source: 'manual' }))}"><span class="pos">${i + 1}</span>${poster(x)}<div><div style="font-weight:700;line-height:1.25">${esc(x.name)}</div><div class="tiny">${esc([x.year, typeLabel(x.media_type)].filter(Boolean).join(' · '))}</div></div>${right(x)}</a>`).join('')}</div>` : '<p class="muted">Nothing yet.</p>';
  view.innerHTML = `
    <div class="page-head">
      <div class="seg" id="pseg" style="justify-self:start"><button data-p="month" class="${st.period === 'month' ? 'on' : ''}" type="button">Month</button><button data-p="year" class="${st.period === 'year' ? 'on' : ''}" type="button">Year</button><button data-p="all" class="${st.period === 'all' ? 'on' : ''}" type="button">All time</button></div>
      <div class="row" style="gap:8px">${st.period === 'year' ? `<a class="btn small primary" href="#/wrapped?year=${st.year}">${st.year} Wrapped ${icon('next')}</a>` : ''}${t.watches ? '<button class="btn small" id="sharerecap" type="button">Share card</button>' : ''}</div>
      <div class="period">${st.period !== 'all' ? `<button class="btn icon" data-step="-1" type="button" aria-label="Previous">${icon('back')}</button>` : ''}<h1>${esc(r.range.label)}</h1>${st.period !== 'all' ? `<button class="btn icon" data-step="1" type="button" aria-label="Next">${icon('next')}</button>` : ''}</div>
    </div>
    ${!t.watches ? `<div class="empty">No watches logged ${st.period === 'all' ? 'yet' : 'in this period'}.${prev?.totals.watches ? ` ${esc(prevName)} had ${prev.totals.watches}.` : ''}</div>` : `
    <div class="tiles">
      <div class="tile hero-tile"><span class="k">Total watch time</span><span class="v">${esc(fmtMins(t.minutes))}</span>${delta('minutes', fmtMins)}</div>
      ${tile('films', 'Films', t.movies, 'movies')}
      ${tile('eps', 'Episodes', t.episodes, 'episodes')}
      ${tile('rw', 'Rewatches', t.rewatches, 'rewatches')}
      ${tile('days', 'Active days', t.activeDays, 'activeDays')}
      ${tile('streak', 'Longest streak', `${t.longestStreak}<small> day${t.longestStreak === 1 ? '' : 's'}</small>`, 'longestStreak')}
      ${tile('titles', 'Different titles', t.titles)}
      ${tile('avg', 'Average rating', t.avgRating ?? '—')}
    </div>
    ${calendar}
    ${bd.length > 1 ? `<section class="section"><div class="spread"><h2>${st.period === 'year' ? 'Month by month' : 'Year by year'}</h2><span class="tiny">hours watched</span></div>
      <div class="cols${bd.length > 14 ? ' dense' : ''}" style="--n:${bd.length}">${bd.map((b, i) => `<button class="c${st.period === 'year' && ctx.recapPick?.key === `m${i}` ? ' sel' : ''}" data-bi="${i}" type="button" aria-label="${esc(st.period === 'year' ? `${b.label} ${st.year}` : b.label)}: ${b.count} watches, ${esc(fmtMins(b.minutes))}">${bd.length > 14 ? '' : `<span>${b.minutes ? Math.round(b.minutes / 60) : ''}</span>`}<i class="${b.minutes ? '' : 'zero'}" style="height:${Math.max(2, (b.minutes / maxB) * 110)}px"></i><span>${bd.length <= 14 ? (st.period === 'year' ? `<b class="lbl-long">${esc(b.label)}</b><b class="lbl-short">${esc(b.label[0])}</b>` : esc(b.label)) : (i === 0 || i === bd.length - 1 || +b.label % 5 === 0) ? esc(st.period === 'all' ? `’${b.label.slice(2)}` : b.label) : ''}</span></button>`).join('')}</div>
      <p class="tiny" style="margin-top:6px">${st.period === 'year' ? 'Tap a month to see what you watched' : 'Tap a year to open its recap'}</p>
      ${st.period === 'year' ? '<div id="pick-bd" class="pick"></div>' : ''}
      ${bd.length > 14 ? `<p class="tiny" style="margin-top:8px">Busiest year: ${esc((() => { const top = bd.reduce((a, b) => (b.minutes > a.minutes ? b : a)); return `${top.label}, ${fmtMins(top.minutes)}`; })())}</p>` : ''}</section>` : ''}
    ${whenHtml(r.when)}
    <div class="two-col section">
      <section><h2>Top genres</h2><p class="tiny" style="margin:4px 0 14px">Films, and TV counted once per season</p>${r.topGenres.length ? `<div class="bars">${r.topGenres.map((g) => `<div class="bar"><span>${esc(g.name)}</span><span class="track"><span class="fill" style="display:block;width:${(g.count / maxG) * 100}%"></span></span><span class="n">${g.count}</span></div>`).join('')}</div>` : '<p class="muted">No genre data.</p>'}</section>
      <section><div class="spread" style="margin-bottom:12px"><h2>Most-watched people</h2></div>
        <div class="seg tight" id="pcat" style="margin-bottom:12px">${PEOPLE_TABS.map(([k, label]) => `<button data-pc="${k}" class="${ctx.peopleTab === k ? 'on' : ''}" type="button">${label}</button>`).join('')}</div>
        <div id="plist">${peopleList(r.people[ctx.peopleTab] || [])}</div></section>
    </div>
    <div class="two-col section">
      <section><h2 style="margin-bottom:14px">Highest rated</h2>${rankTitles(r.highestRated, (x) => `<span class="rating">${x.rating}</span>`)}</section>
      <section><h2>Most watched</h2><p class="tiny" style="margin:4px 0 14px">By time spent</p>${rankTitles(r.mostWatched, (x) => `<span class="badge">${x.media_type === 'tv' ? `${x.count} ep${x.count === 1 ? '' : 's'}` : `${x.count}×`} · ${esc(fmtMins(x.minutes))}</span>`)}</section>
    </div>
    <div id="recapmoods"></div>`}`;
  // Moods for this period
  if (t.watches) {
    api.moods(r.range.start ? { from: r.range.start, to: r.range.end } : {}).then((m) => {
      const box = $('#recapmoods', view);
      if (!box || !m.total) return;
      const max = Math.max(1, ...m.moods.map((x) => x.count));
      box.innerHTML = `<section class="section"><div class="spread"><h2>Moods</h2><a class="btn small ghost" href="#/moods">All moods ${icon('next')}</a></div>
        <div class="bars">${m.moods.filter((x) => x.count).sort((a, b) => b.count - a.count).map((x) => `<div class="bar"><span>${x.e} ${esc(x.label)}</span><span class="track"><span class="fill" style="display:block;width:${(x.count / max) * 100}%"></span></span><span class="n">${x.count}</span></div>`).join('')}</div>
        ${m.moods.find((x) => x.k === 'cry' && x.count) ? `<p class="tiny" style="margin-top:10px">Most tears: ${esc(m.moods.find((x) => x.k === 'cry').top[0].title.name)}</p>` : ''}</section>`;
    }).catch(() => {});
    $('#sharerecap', view)?.addEventListener('click', () => {
      const hours = Math.round(t.minutes / 60);
      const isMonth = st.period === 'month';
      shareCard('recap', {
        kicker: isMonth ? 'My month in film & TV' : st.period === 'year' ? 'My year in film & TV' : 'All my watching',
        label: isMonth ? ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][st.month - 1].toUpperCase() : st.period === 'year' ? String(st.year) : 'ALL TIME',
        sub: `${hours.toLocaleString('en-GB')} hours watched${isMonth ? ` · ${st.year}` : ''}`,
        stats: [{ k: 'films', v: t.movies.toLocaleString('en-GB') }, { k: 'episodes', v: t.episodes.toLocaleString('en-GB') }, { k: 'day streak', v: String(t.longestStreak) }],
        posters: r.mostWatched.slice(0, 4),
        lines: [r.topGenres[0] ? `Top genre: ${r.topGenres[0].name}` : '', r.highestRated[0] ? `Top rated: ${r.highestRated[0].name} (${r.highestRated[0].rating}/10)` : ''].filter(Boolean),
      }, `recap-${r.range.label.replace(/\W+/g, '-').toLowerCase()}`);
    });
  }
  // Tapping a month (Year view) or a day (Month view) lists those watches; a year (All time) opens that year.
  let pickSeq = 0;
  async function showPick(boxId, from, to, title, key, btn) {
    const box = $('#' + boxId, view);
    if (!box) return;
    $$('[data-bi].sel, [data-bday].sel', view).forEach((b) => b.classList.remove('sel'));
    if (ctx.recapPick?.key === key && !box.hidden && box.innerHTML) { box.innerHTML = ''; ctx.recapPick = null; return; }
    btn?.classList.add('sel');
    ctx.recapPick = { key };
    const my = ++pickSeq;
    box.innerHTML = '<div class="loading">Loading…</div>';
    try {
      const res = await api.watches({ from, to, limit: 500 });
      if (my !== pickSeq) return;
      const mins = res.items.reduce((n, w) => n + (w.runtime || 0), 0);
      pickItems = res.items;
      box.innerHTML = `<div class="spread pick-head"><h3>${esc(title)}</h3><span class="tiny">${res.total.toLocaleString('en-GB')} watch${res.total === 1 ? '' : 'es'} · ${esc(fmtMins(mins))}</span></div>
        ${res.items.length ? `<div class="stubs">${res.items.map(stubRow).join('')}</div>` : '<p class="muted">Nothing watched.</p>'}
        ${res.total > res.items.length ? `<p class="tiny">Showing the latest ${res.items.length}.</p>` : ''}
        ${boxId === 'pick-bd' ? `<button class="btn small ghost" data-openmonth="${from}" type="button">Open the full ${esc(title)} recap ${icon('next')}</button>` : ''}`;
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) { box.innerHTML = `<div class="err">${esc(err.message)}</div>`; }
  }
  let pickItems = [];
  view.addEventListener('click', (e) => {
    const w = e.target.closest('[data-watch]');
    if (w && e.target.closest('.pick')) { const it = pickItems.find((x) => x.id === w.dataset.watch); if (it) openLog({ watch: it, title: it.title, title_id: it.title_id }); return; }
    const bi = e.target.closest('[data-bi]');
    if (bi) {
      const b = bd[+bi.dataset.bi];
      if (st.period === 'year') {
        const m = +bi.dataset.bi + 1, last = new Date(st.year, m, 0).getDate();
        const mm = String(m).padStart(2, '0');
        showPick('pick-bd', `${st.year}-${mm}-01`, `${st.year}-${mm}-${last}`, `${fmtDate(`${st.year}-${mm}-01`, { month: 'long', year: 'numeric' })}`, `m${bi.dataset.bi}`, bi);
      } else { st.period = 'year'; st.year = +b.label; ctx.recapPick = null; changed(); }
      return;
    }
    const bday = e.target.closest('[data-bday]');
    if (bday) { const d = bday.dataset.bday; showPick('pick-cal', d, d, fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long' }), `d${d}`, bday); return; }
    const om = e.target.closest('[data-openmonth]');
    if (om) { st.period = 'month'; st.year = +om.dataset.openmonth.slice(0, 4); st.month = +om.dataset.openmonth.slice(5, 7); ctx.recapPick = null; changed(); scrollTo(0, 0); return; }
    const pc = e.target.closest('[data-pc]');
    const pp = e.target.closest('[data-pp]');
    if (pp) { const box = pp.nextElementSibling; box.hidden = !box.hidden; pp.setAttribute('aria-expanded', String(!box.hidden)); return; }
    if (pc) { ctx.peopleTab = pc.dataset.pc; $$('#pcat [data-pc]', view).forEach((b) => b.classList.toggle('on', b === pc)); $('#plist', view).innerHTML = peopleList(r.people[ctx.peopleTab] || []); return; }
    const p = e.target.closest('[data-p]');
    if (p) { st.period = p.dataset.p; ctx.recapPick = null; changed(); }
    const s = e.target.closest('[data-step]');
    if (s) {
      const n = +s.dataset.step;
      if (st.period === 'year') st.year += n;
      else { st.month += n; if (st.month < 1) { st.month = 12; st.year--; } if (st.month > 12) { st.month = 1; st.year++; } }
      ctx.recapPick = null;
      changed();
    }
  });
}

// ---------------------------------------------------------------- import / export / account
const FLAG_TEXT = {
  ambiguous_date: 'Date could be read two ways', missing_year: 'Year was missing', no_date: 'No date found', invalid_date: 'Date not valid',
  future_date: 'Date is in the future', date_from_heading: 'Date taken from a heading', rating_scaled: 'Rating converted to /10',
  rating_rounded: 'Rating rounded', ambiguous_title: 'Several possible titles', no_match: 'Not found in catalogue', year_mismatch: 'Year differs from catalogue',
  duplicate: 'Already in your journal', no_title: 'No title found', catalog_error: 'Catalogue unavailable',
};
export async function dataView(view, ctx) {
  view.innerHTML = `
    <div class="page-head"><h1>Import, export &amp; account</h1></div>
    <section class="stack">
      <h2>Import from Trakt</h2>
      <p class="muted" style="margin:0">Choose the JSON file you downloaded from Trakt. If you have several (history, ratings, watchlist), choose them all at once. If your download is a .zip, open it first so you can choose the files inside. Every film and episode is matched exactly using Trakt’s TMDB IDs. Importing the same file again won’t create doubles.</p>
      <div class="row"><label class="btn primary" for="tfile">${icon('down')} Choose Trakt file(s)…</label><input type="file" id="tfile" accept="application/json,.json" multiple class="sr"></div>
      <div id="tpv"></div>
    </section>
    <section class="section stack">
      <h2>Paste from Google Docs</h2>
      <p class="muted" style="margin:0">Copy a table or lines of text from your Doc and paste them here. You’ll check every row before anything is saved.</p>
      <textarea id="paste" rows="8" placeholder="Date	Title	Rating	Notes
12/03/2024	Dune: Part Two	9	IMAX
— or —
March 2024
• 14 Mar – Severance S01E02 – 8/10"></textarea>
      <div class="row"><label class="f" style="flex-direction:row">Dates like 03/04 mean
        <select id="order" style="width:auto"><option value="dmy">3 April (UK)</option><option value="mdy">March 4 (US)</option></select></label>
        <button class="btn primary" id="preview" type="button">Preview import</button></div>
      <div id="pv"></div>
    </section>
    <section class="section stack">
      <h2>Backups</h2>
      <p class="muted" style="margin:0">A Viewing Journal JSON backup holds every watch, rating, note, list and credit edit.</p>
      <div class="row"><button class="btn" id="export" type="button">${icon('down')} Export backup</button>
        <label class="btn" for="jfile">Import backup…</label><input type="file" id="jfile" accept="application/json,.json" class="sr"></div>
      <div id="jpv"></div>
    </section>
    <section class="section stack">
      <h2>Account &amp; sync</h2>
      <p class="muted" style="margin:0">Signed in as <strong>${esc(ctx.user.email)}</strong>. Your journal is stored in a private Google Sheet called <em>Viewing Journal — Data</em>, with a copy on each device so it opens straight away. A backup of the Sheet is saved to your Google Drive every night.</p>
      <p class="muted" style="margin:0" id="syncline"></p>
      <p class="muted" style="margin:0">Catalogue: ${esc(ctx.catalog?.primary === 'tmdb' ? 'TMDB' : 'TVmaze (TV) + Wikidata (films). Add your TMDB key in Apps Script for posters on everything.')}</p>
      <div class="row"><button class="btn" id="syncnow" type="button">Sync now</button><button class="btn" id="others" type="button">Sign out other devices</button><button class="btn" id="logout" type="button">Sign out</button></div>
    </section>
    <p class="attrib">${ctx.catalog?.primary === 'tmdb' ? 'This product uses the TMDB API but is not endorsed or certified by TMDB. ' : ''}TV data from TVmaze (CC BY-SA). Film data from Wikidata (CC0).</p>`;

  let rows = [];
  const pv = $('#pv', view);
  const rowHtml = (r, i) => {
    const flags = r.flags.filter((f) => FLAG_TEXT[f]);
    const isTV = (r.match?.media_type || r.media_hint) === 'tv';
    return `<div class="imp-row ${flags.length ? 'flag' : ''} ${r.include ? '' : 'off'}" data-i="${i}">
      <div class="spread"><label class="toggle" style="min-height:32px"><input type="checkbox" data-k="include" ${r.include ? 'checked' : ''}> Line ${r.line}</label>
        <div class="row" style="gap:6px">${flags.map((f) => `<span class="badge warn">${esc(FLAG_TEXT[f])}</span>`).join('')}</div></div>
      <div class="raw">${esc(r.raw)}</div>
      <div class="imp-fields">
        <label class="f">Title<select data-k="pick">${r.candidates.map((c, j) => `<option value="${j}" ${r.pick === j ? 'selected' : ''}>${esc(c.name)}${c.year ? ` (${c.year})` : ''} · ${typeLabel(c.media_type)}</option>`).join('')}
          <option value="manual-movie" ${r.pick === 'manual-movie' ? 'selected' : ''}>“${esc(r.title || '?')}” as my own film</option><option value="manual-tv" ${r.pick === 'manual-tv' ? 'selected' : ''}>“${esc(r.title || '?')}” as my own TV show</option></select></label>
        <label class="f">Date<input type="date" data-k="date" value="${esc(r.date || '')}"></label>
        <label class="f">Time<input type="time" data-k="time" value="${esc(r.time || '')}"></label>
        <label class="f">Season<input type="number" data-k="season" value="${esc(r.season ?? '')}" ${isTV ? '' : 'disabled'} min="0"></label>
        <label class="f">Ep<input type="number" data-k="episode" value="${esc(r.episode ?? '')}" ${isTV ? '' : 'disabled'} min="0"></label>
        <label class="f">Rating<input type="number" data-k="rating" value="${esc(r.rating ?? '')}" min="1" max="10"></label>
      </div>
      ${r.alt_date ? `<div class="row tiny">Or did you mean <button class="btn small" data-alt type="button">${esc(fmtDate(r.alt_date))}</button>?</div>` : ''}
      ${r.notes || r.is_rewatch ? `<div class="tiny">${r.is_rewatch ? '<span class="badge rw">Rewatch</span> ' : ''}${esc(r.notes || '')}</div>` : ''}
    </div>`;
  };
  const paintRows = () => {
    const n = rows.filter((r) => r.include).length;
    const flagged = rows.filter((r) => r.flags.some((f) => FLAG_TEXT[f])).length;
    pv.innerHTML = rows.length ? `
      <div class="spread" style="margin:14px 0"><span class="muted">${rows.length} rows found · ${flagged} need a look</span><button class="btn primary" id="commit" type="button">Save ${n} watch${n === 1 ? '' : 'es'}</button></div>
      <div class="imp">${rows.map(rowHtml).join('')}</div>
      <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn primary" id="commit2" type="button">Save ${n} watch${n === 1 ? '' : 'es'}</button></div>` : '<p class="muted">No rows found in that text.</p>';
  };

  $('#preview', view).addEventListener('click', async (e) => {
    const text = $('#paste', view).value;
    if (!text.trim()) { toast('Paste something first', { bad: true }); return; }
    e.target.disabled = true; pv.innerHTML = '<div class="loading">Reading your rows and matching titles…</div>';
    try {
      const r = await api.importTextPreview(text, $('#order', view).value);
      rows = r.rows.map((x) => ({
        ...x,
        candidates: x.candidates || [],
        pick: x.match ? Math.max(0, (x.candidates || []).findIndex((c) => c.ref === x.match.ref)) : x.media_hint === 'tv' ? 'manual-tv' : 'manual-movie',
        include: !!x.title && !!x.date && !x.flags.includes('duplicate'),
      }));
      paintRows();
    } catch (err) { pv.innerHTML = `<div class="err">${esc(err.message)}</div>`; }
    e.target.disabled = false;
  });
  pv.addEventListener('change', (e) => {
    const box = e.target.closest('[data-i]');
    if (!box) return;
    const r = rows[+box.dataset.i], k = e.target.dataset.k;
    if (k === 'include') r.include = e.target.checked;
    else if (k === 'pick') r.pick = /^\d+$/.test(e.target.value) ? +e.target.value : e.target.value;
    else if (k === 'date') { r.date = e.target.value || null; r.alt_date = null; r.flags = r.flags.filter((f) => !/date/.test(f)); }
    else if (k === 'time') r.time = e.target.value || null;
    else r[k] = e.target.value === '' ? null : +e.target.value;
    if (k === 'include' || k === 'pick' || k === 'date') { const y = scrollY; paintRows(); scrollTo(0, y); }
  });
  pv.addEventListener('click', async (e) => {
    const alt = e.target.closest('[data-alt]');
    if (alt) { const r = rows[+alt.closest('[data-i]').dataset.i]; [r.date, r.alt_date] = [r.alt_date, null]; r.flags = r.flags.filter((f) => f !== 'ambiguous_date'); const y = scrollY; paintRows(); scrollTo(0, y); }
    if (e.target.id === 'commit' || e.target.id === 'commit2') {
      const chosen = rows.filter((r) => r.include);
      const bad = chosen.find((r) => !r.date);
      if (bad) { toast(`Line ${bad.line} needs a date (or untick it)`, { bad: true }); return; }
      const payload = chosen.map((r) => {
        const c = typeof r.pick === 'number' ? r.candidates[r.pick] : null;
        const mt = c ? c.media_type : r.pick === 'manual-tv' ? 'tv' : 'movie';
        return {
          ...(c ? { ref: c.ref, snapshot: { name: c.name, year: c.year, media_type: c.media_type, poster: c.poster } } : { manual: { name: r.title || 'Untitled', media_type: mt, year: r.year } }),
          watched_on: r.date, watched_time: r.time, rating: r.rating, runtime: r.runtime, notes: r.notes,
          season: mt === 'tv' ? r.season : null, episode: mt === 'tv' ? r.episode : null, ...(r.is_rewatch ? { is_rewatch: true } : {}),
        };
      });
      e.target.disabled = true; e.target.textContent = 'Saving…';
      try {
        const res = await api.importTextCommit(payload);
        toast(`Imported ${res.created} watches`);
        rows = []; $('#paste', view).value = ''; pv.innerHTML = `<div class="empty">Imported ${res.created} watches across ${res.titles} titles. <a class="btn" href="#/history">See history</a></div>`;
      } catch (err) { toast(err.message, { bad: true }); e.target.disabled = false; e.target.textContent = 'Try again'; }
    }
  });

  // ---- Trakt
  $('#tfile', view).addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    const box = $('#tpv', view);
    const datas = [], bad = [];
    for (const f of files) { try { datas.push(JSON.parse(await f.text())); } catch { bad.push(f.name); } }
    if (!datas.length) { box.innerHTML = `<div class="err">${esc(bad.join(', '))} ${bad.length === 1 ? 'isn’t' : 'aren’t'} a JSON file I can read. If you have a .zip, open it and choose the .json files inside.</div>`; return; }
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/London';
    const { rows, watchlist, summary: m } = parseTrakt(datas, { timeZone: tz });
    if (!rows.length && !watchlist.length) {
      box.innerHTML = `<div class="err">I couldn’t find any watch history, ratings or watchlist in ${files.length === 1 ? 'that file' : 'those files'}. Trakt’s history file is usually called <strong>history.json</strong> or <strong>watched-history.json</strong>.</div>`;
      return;
    }
    const fmtN = (x) => x.toLocaleString('en-GB');
    const pl = (x, one, many) => `${fmtN(x)} ${x === 1 ? one : many}`;
    box.innerHTML = `<div class="tile" style="gap:10px">
      <strong>${esc(files.map((f) => f.name).join(', '))}</strong>
      <div class="glance-facts" style="margin:0">
        <span>${pl(m.watches, 'watch', 'watches')}: ${pl(m.movies, 'film', 'films')} and ${pl(m.episodes, 'episode', 'episodes')}, across ${pl(m.titles, 'title', 'titles')}</span>
        ${m.from ? `<span>From ${esc(fmtDate(m.from))} to ${esc(fmtDate(m.to))}</span>` : ''}
        <span>${fmtN(m.ratingsApplied)} rating${m.ratingsApplied === 1 ? '' : 's'} will be added${m.ratings > m.ratingsApplied ? ` (${fmtN(m.ratings - m.ratingsApplied)} for things not in your history are left out)` : ''}</span>
        <span>${fmtN(m.watchlist)} watchlist title${m.watchlist === 1 ? '' : 's'}</span>
      </div>
      ${m.unmatchedTitles ? `<span class="badge warn" style="justify-self:start;white-space:normal">${fmtN(m.unmatchedTitles)} title${m.unmatchedTitles === 1 ? ' has' : 's have'} no TMDB ID and will be saved as your own titles (no poster)</span>` : ''}
      ${m.usedSummaries ? '<span class="badge warn" style="justify-self:start;white-space:normal">This file only lists the last time you watched each thing, so earlier rewatches won’t appear</span>' : ''}
      ${bad.length ? `<span class="badge warn" style="justify-self:start">Couldn’t read: ${esc(bad.join(', '))}</span>` : ''}
      <div class="row"><button class="btn primary" id="tgo" type="button">Import everything</button><button class="btn ghost" id="tcancel" type="button">Cancel</button></div>
      <div id="tprog" class="muted"></div>
    </div>`;
    $('#tcancel', box).onclick = () => { box.innerHTML = ''; };
    $('#tgo', box).onclick = async (ev) => {
      ev.target.disabled = true; $('#tcancel', box).hidden = true;
      const prog = $('#tprog', box);
      let created = 0, skipped = 0;
      try {
        for (let i = 0; i < rows.length; i += 150) {
          prog.textContent = `Importing watches… ${fmtN(Math.min(i + 150, rows.length))} of ${fmtN(rows.length)}. Keep this page open.`;
          const r = await api.importTextCommit(rows.slice(i, i + 150), true);
          created += r.created; skipped += r.skipped || 0;
        }
        let wl = 0;
        for (let i = 0; i < watchlist.length; i += 100) {
          prog.textContent = `Adding watchlist… ${fmtN(Math.min(i + 100, watchlist.length))} of ${fmtN(watchlist.length)}`;
          wl += (await api.importWatchlist(watchlist.slice(i, i + 100))).added;
        }
        box.innerHTML = `<div class="empty">Imported ${pl(created, 'watch', 'watches')}${skipped ? ` (${fmtN(skipped)} were already in your journal)` : ''}${watchlist.length ? ` and added ${pl(wl, 'title', 'titles')} to your Watchlist` : ''}.
          <div class="row" style="justify-content:center"><a class="btn primary" href="#/history">See history</a><a class="btn" href="#/recap">See recap</a></div></div>`;
      } catch (err) {
        prog.innerHTML = `<span class="err" style="display:block">Stopped after ${fmtN(created)} watches: ${esc(err.message)}. Choose the file again and press Import — what’s already in won’t be doubled.</span>`;
      }
    };
  });

  $('#export', view).addEventListener('click', async () => {
    try { const data = await downloadBackup(api); toast(`Exported ${data.watches.length.toLocaleString('en-GB')} watches`); }
    catch (err) { toast(err.message, { bad: true }); }
  });
  $('#jfile', view).addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const box = $('#jpv', view);
    let data;
    try { data = JSON.parse(await file.text()); } catch { box.innerHTML = '<div class="err">That file isn’t valid JSON.</div>'; return; }
    try {
      const p = await api.importJsonPreview(data);
      box.innerHTML = `<div class="tile" style="gap:10px"><strong>${esc(file.name)}</strong>
        <span>${p.watches} new watch${p.watches === 1 ? '' : 'es'} · ${p.newTitles} new title${p.newTitles === 1 ? '' : 's'} · ${p.listItems} list entr${p.listItems === 1 ? 'y' : 'ies'}${p.duplicates ? ` · ${p.duplicates} already here (skipped)` : ''}</span>
        ${p.problems.length ? `<span class="badge warn" style="justify-self:start">${p.problems.length} problem${p.problems.length === 1 ? '' : 's'}: ${esc(p.problems.slice(0, 3).join('; '))}</span>` : ''}
        <div class="row"><button class="btn primary" id="jcommit" type="button" ${p.watches || p.listItems ? '' : 'disabled'}>Import</button><button class="btn ghost" id="jcancel" type="button">Cancel</button></div></div>`;
      $('#jcancel', box).onclick = () => { box.innerHTML = ''; };
      $('#jcommit', box).onclick = async (ev) => {
        ev.target.disabled = true;
        try { const r = await api.importJsonCommit(data); box.innerHTML = `<div class="empty">Restored ${r.watches.toLocaleString('en-GB')} watches. They’re now being saved to your Google Sheet: keep the app open until “Saved” shows in the menu. <a class="btn" href="#/history">See history</a></div>`; }
        catch (err) { toast(err.message, { bad: true }); ev.target.disabled = false; }
      };
    } catch (err) { box.innerHTML = `<div class="err">${esc(err.message)}</div>`; }
  });
  const line = $('#syncline', view);
  let off = null;
  off = onStatus((st) => {
    if (!line.isConnected) { if (off) off(); return; }
    line.textContent = st.pending ? `${st.pending.toLocaleString('en-GB')} change${st.pending === 1 ? '' : 's'} waiting to be saved to Google${st.state === 'offline' ? ' (offline)' : '…'}`
      : st.lastSyncAt ? `Everything is saved. Last synced ${new Date(st.lastSyncAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.` : '';
  });
  $('#syncnow', view).addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { const n = await pull(); toast(n ? `Synced: ${n} change${n === 1 ? '' : 's'} from your other devices` : 'Up to date'); }
    catch (err) { toast(err.message, { bad: true }); }
    e.target.disabled = false;
  });
  $('#others', view).addEventListener('click', async () => {
    if (!(await confirmSheet('Sign out your other devices?', { yes: 'Sign them out' }))) return;
    try { const r = await api.signOutOthers(); toast(`Signed out ${r.signedOut} other device${r.signedOut === 1 ? '' : 's'}`); }
    catch (err) { toast(err.message, { bad: true }); }
  });
  $('#logout', view).addEventListener('click', async (e) => {
    e.target.disabled = true;
    await push().catch(() => {});
    e.target.disabled = false;
    if (syncStatus().pending && !(await confirmSheet(`${syncStatus().pending} change${syncStatus().pending === 1 ? ' hasn’t' : 's haven’t'} reached Google yet. Sign out anyway and lose ${syncStatus().pending === 1 ? 'it' : 'them'}?`, { yes: 'Sign out' }))) return;
    await api.logout(); location.reload();
  });
}

// ---------------------------------------------------------------- auth
export async function authView(root, onDone) {
  let email = (() => { try { return localStorage.getItem('vj.email') || ''; } catch { return ''; } })();
  let step = 'email';
  const paint = (err = '') => {
    root.innerHTML = `<div class="auth-card">
      <div class="mark" aria-hidden="true"></div>
      <div class="stack" style="gap:8px"><h1>Viewing Journal</h1><p class="muted" style="margin:0">${step === 'email'
        ? 'Sign in to your private journal. We’ll email you a 6-digit code.'
        : `We sent a code to <strong>${esc(email)}</strong>. It works for 10 minutes.`}</p></div>
      <form class="form" id="af" novalidate>
        ${step === 'email'
          ? `<label class="f">Email<input type="email" name="email" autocomplete="email" value="${esc(email)}" required autofocus></label>`
          : '<label class="f">Code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="6" required autofocus style="font-size:1.6rem;letter-spacing:.3em;text-align:center"></label>'}
        ${err ? `<div class="err">${esc(err)}</div>` : ''}
        <button class="btn primary" type="submit" style="justify-content:center">${step === 'email' ? 'Email me a code' : 'Sign in'}</button>
      </form>
      ${step === 'code' ? '<button class="btn ghost" id="back" type="button">Use a different email or send a new code</button>' : ''}
    </div>`;
    const form = $('#af', root);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      const f = new FormData(form);
      try {
        if (step === 'email') {
          email = String(f.get('email') || '').trim();
          await api.requestCode(email);
          step = 'code'; paint();
        } else {
          await api.verifyCode(email, String(f.get('code') || ''));
          onDone();
        }
      } catch (err2) { paint(err2.message); }
    });
    if (step === 'code') {
      const input = form.elements.code;
      input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 6); if (input.value.length === 6) form.requestSubmit(); });
    }
    $('#back', root)?.addEventListener('click', () => { step = 'email'; paint(); });
  };
  paint();
}

// ---------------------------------------------------------------- yearly Wrapped
export async function wrappedView(view, ctx) {
  const now = new Date();
  const year = +ctx.query.year || (now.getMonth() >= 10 ? now.getFullYear() : now.getFullYear() - 1);
  view.innerHTML = '<div class="loading">Putting your year together…</div>';
  const r = await api.recap({ period: 'year', year });
  document.title = `${year} Wrapped · Viewing Journal`;
  const t = r.totals;
  if (!t.watches) {
    view.innerHTML = `<div class="page-head"><a class="btn small ghost" href="#/recap" style="justify-self:start">${icon('back')} Recap</a><h1>${year} Wrapped</h1></div><div class="empty">Nothing logged in ${year}.</div>`;
    return;
  }
  const hours = Math.round(t.minutes / 60);
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const bm = (r.breakdown || []).reduce((a, b, i) => (b.minutes > (a?.minutes ?? -1) ? { ...b, i } : a), null);
  const topShow = r.mostWatched.find((x) => x.media_type === 'tv');
  const topFilm = r.highestRated.find((x) => x.media_type === 'movie') || r.mostWatched.find((x) => x.media_type === 'movie');
  const person = (label, p) => (p ? `<a class="wr-person" href="${esc(personHref(p))}">${avatar(p)}<div><span class="tiny">${label}</span><strong>${esc(p.name)}</strong><span class="tiny">${esc([p.films ? `${p.films} film${p.films === 1 ? '' : 's'}` : '', p.seasons ? `${p.seasons} TV season${p.seasons === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · '))}</span></div></a>` : '');
  const big = (n, label) => `<div class="wr-num"><b>${n}</b><span>${label}</span></div>`;
  const prev = r.previous?.totals?.minutes;
  const change = prev ? Math.round(((t.minutes - prev) / prev) * 100) : null;
  const card = (x, extra = '') => (x ? `<a class="wr-feature" href="#/saved/${esc(x.id)}">${poster(x)}<div>${extra}<h3>${esc(x.name)}</h3>${origLine(x)}</div></a>` : '');
  const epText = (w) => (w.season != null && w.episode != null ? ` · S${w.season} E${w.episode}` : '');
  const x = r.extra || {};
  const n0 = (n) => Number(n || 0).toLocaleString('en-GB');
  const hrs = (m) => { const h = m / 60; return h >= 10 ? `${Math.round(h).toLocaleString('en-GB')}h` : `${Math.round(h * 10) / 10}h`; };
  let regionName = (c) => c;
  try { const dn = new Intl.DisplayNames(['en-GB'], { type: 'region' }); regionName = (c) => { try { return dn.of(c); } catch { return c; } }; } catch { /* older browsers */ }
  const hbars = (rows) => { const max = Math.max(1, ...rows.map((q) => q.n)); return `<div class="bars">${rows.map((q) => `<div class="bar"><span>${esc(q.label)}</span><span class="track"><span class="fill" style="display:block;width:${(q.n / max) * 100}%"></span></span><span class="n">${esc(q.v ?? n0(q.n))}</span></div>`).join('')}</div>`; };
  const cols = (rows, { hi } = {}) => { const max = Math.max(1, ...rows.map((q) => q.n)); return `<div class="wr-cols" style="--n:${rows.length}">${rows.map((q, i) => `<div class="wr-col ${hi === i ? 'hi' : ''}" title="${esc(q.title || '')}"><span class="wr-colbar" style="height:${Math.max(2, (q.n / max) * 100)}%"></span><span class="wr-coll">${esc(q.label)}</span></div>`).join('')}</div>`; };
  const ranked = (items, meta) => `<ol class="wr-rank">${items.map((it, i) => `<li><a href="#/saved/${esc(it.id)}"><span class="wr-rn">${i + 1}</span>${poster(it)}<span class="wr-rt"><strong>${esc(it.name)}</strong><span class="tiny">${meta(it)}</span></span>${it.rating ? `<span class="rating sm">${it.rating}</span>` : ''}</a></li>`).join('')}</ol>`;
  const peopleRow = (label, list) => (list?.length ? `<div class="wr-block"><span class="wr-label">${label}</span><div class="wr-ppl">${list.slice(0, 5).map((p, i) => `<a class="wr-p" href="${esc(personHref(p))}">${avatar(p)}<span class="wr-pn">${i + 1}. ${esc(p.name)}</span><span class="tiny">${esc([p.films ? `${p.films} film${p.films === 1 ? '' : 's'}` : '', p.seasons ? `${p.seasons} season${p.seasons === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · '))}</span></a>`).join('')}</div></div>` : '');
  const monthIdx = bm ? bm.i : -1;
  const hourRows = (r.when.byHour || []).map((h) => ({ label: h.hour % 6 === 0 ? String(h.hour).padStart(2, '0') : '', n: h.count, title: `${String(h.hour).padStart(2, '0')}:00 · ${h.count}` }));
  const wdRows = (r.when.byWeekday || []).map((d) => ({ label: d.name.slice(0, 3), n: d.count, v: n0(d.count) }));
  const totalMin = (x.filmMinutes || 0) + (x.tvMinutes || 0);
  const filmPct = totalMin ? Math.round((x.filmMinutes / totalMin) * 100) : 0;
  const rec = x.records || {};
  view.innerHTML = `
    <article class="wrapped">
      <div class="row" style="justify-content:space-between"><a class="btn small ghost" href="#/recap">${icon('back')} Recap</a>
        <div class="row" style="gap:6px"><button class="btn small primary" id="sharewr" type="button">Share card</button><a class="btn small icon" href="#/wrapped?year=${year - 1}" aria-label="${year - 1}">${icon('back')}</a><a class="btn small icon" href="#/wrapped?year=${year + 1}" aria-label="${year + 1}">${icon('next')}</a></div></div>
      <header class="wr-hero">
        <span class="wr-kicker">Your year in film &amp; TV</span>
        <h1>${year}</h1>
        <p class="wr-lead"><b>${hours.toLocaleString('en-GB')}</b> hours watched${change != null ? ` <span class="wr-chip">${change >= 0 ? '+' : '−'}${Math.abs(change)}% on ${year - 1}</span>` : ''}</p>
      </header>
      <section class="wr-nums">${big(t.movies.toLocaleString('en-GB'), 'films')}${big(t.episodes.toLocaleString('en-GB'), 'episodes')}${big(t.titles.toLocaleString('en-GB'), 'different titles')}${big(t.activeDays, 'days with something on')}${big(t.longestStreak, 'day longest streak')}${big(t.rewatches, 'rewatches')}</section>
      <section class="wr-grid">
        <div class="wr-block"><span class="wr-label">Month by month</span>${cols((r.breakdown || []).map((b) => ({ label: b.label.slice(0, 1), n: b.minutes, title: `${b.label} · ${hrs(b.minutes)}` })), { hi: monthIdx })}<span class="tiny">Hours watched each month${bm ? ` · busiest: <b>${months[bm.i]}</b> (${esc(hrs(bm.minutes))})` : ''}</span></div>
        ${totalMin ? `<div class="wr-block"><span class="wr-label">Films vs TV</span><div class="wr-split"><span class="f" style="width:${filmPct}%"></span><span class="t" style="width:${100 - filmPct}%"></span></div>
          <div class="spread tiny"><span>🎬 Films <b>${esc(hrs(x.filmMinutes))}</b> · ${filmPct}%</span><span>📺 TV <b>${esc(hrs(x.tvMinutes))}</b> · ${100 - filmPct}%</span></div></div>` : ''}
      </section>
      <section class="wr-grid">
        ${topShow ? `<div class="wr-block"><span class="wr-label">Your show of the year</span>${card(topShow, `<span class="tiny">${topShow.count} episodes · ${esc(fmtMins(topShow.minutes))}</span>`)}</div>` : ''}
        ${topFilm ? `<div class="wr-block"><span class="wr-label">${topFilm.rating ? 'Your top-rated film' : 'Your most-watched film'}</span>${card(topFilm, topFilm.rating ? `<span class="rating">${topFilm.rating}</span>` : '')}</div>` : ''}
      </section>
      ${x.topFilms?.length || x.topShows?.length ? `<section class="wr-grid">
        ${x.topFilms?.length ? `<div class="wr-block"><span class="wr-label">Top 10 films</span>${ranked(x.topFilms, (it) => (it.count > 1 ? `${it.count}× · ` : '') + esc(it.year || ''))}</div>` : ''}
        ${x.topShows?.length ? `<div class="wr-block"><span class="wr-label">Top 10 shows</span>${ranked(x.topShows, (it) => `${n0(it.count)} episode${it.count === 1 ? '' : 's'} · ${esc(hrs(it.minutes))}`)}</div>` : ''}
      </section>` : ''}
      <section class="wr-grid wr-people-grid">
        ${peopleRow('Actors you watched most', r.people.actors)}${peopleRow('Actresses you watched most', r.people.actresses)}${peopleRow('Directors', r.people.directors)}${peopleRow('Writers &amp; creators', r.people.writers)}
      </section>
      <section class="wr-grid">
        <div class="wr-block"><span class="wr-label">Your genres</span>${hbars(r.topGenres.map((g) => ({ label: g.name, n: g.count })))}<span class="tiny">Films, and TV counted once per season</span></div>
        ${x.ratedCount ? `<div class="wr-block"><span class="wr-label">How you rated</span>${cols(x.ratingDist.map((q) => ({ label: String(q.score), n: q.count, title: `${q.score}/10 · ${q.count}` })), { hi: x.ratingDist.reduce((bi, q, i, a) => (q.count > a[bi].count ? i : bi), 0) })}
          <span class="tiny">${n0(x.ratedCount)} ratings · average <b>${t.avgRating ?? '—'}</b>${x.ratingDist.length ? ` · your most-given score: <b>${[...x.ratingDist].sort((a, b) => b.count - a.count)[0].score}</b>` : ''}</span></div>` : ''}
      </section>
      <section class="wr-grid">
        <div class="wr-block"><span class="wr-label">Days of the week</span>${hbars(wdRows)}</div>
        ${r.when.timed ? `<div class="wr-block"><span class="wr-label">Time of day</span>${cols(hourRows, { hi: r.when.busiestHour })}<span class="tiny">Busiest around ${String(r.when.busiestHour).padStart(2, '0')}:00${rec.lateNight ? ` · ${n0(rec.lateNight)} watches after midnight 🌙` : ''}</span></div>` : ''}
      </section>
      <section class="wr-block"><span class="wr-label">Records</span>
        <div class="wr-records">
          ${rec.bigDay ? `<div class="wr-rec"><span class="tiny">Biggest day</span><b>${esc(fmtDate(rec.bigDay.date))}</b><span class="tiny">${esc(hrs(rec.bigDay.minutes))} · ${n0(rec.bigDay.count)} watch${rec.bigDay.count === 1 ? '' : 'es'}${rec.bigDay.titles?.length ? ` · ${rec.bigDay.titles.slice(0, 2).map((q) => esc(q.name)).join(', ')}` : ''}</span></div>` : ''}
          ${rec.binge && rec.binge.count > 1 ? `<div class="wr-rec"><span class="tiny">Biggest binge</span><b>${n0(rec.binge.count)} episodes</b><span class="tiny">${esc(rec.binge.name)} · ${esc(fmtDate(rec.binge.date))}</span></div>` : ''}
          ${r.streak?.days ? `<div class="wr-rec"><span class="tiny">Longest streak</span><b>${n0(r.streak.days)} days</b><span class="tiny">${esc(fmtDate(r.streak.start))} – ${esc(fmtDate(r.streak.end))}</span></div>` : ''}
          ${rec.longestFilm ? `<div class="wr-rec"><span class="tiny">Longest film</span><b>${esc(fmtMins(rec.longestFilm.runtime))}</b><span class="tiny">${esc(rec.longestFilm.name)}</span></div>` : ''}
          ${rec.oldestFilm ? `<div class="wr-rec"><span class="tiny">Oldest film</span><b>${esc(rec.oldestFilm.year)}</b><span class="tiny">${esc(rec.oldestFilm.name)}</span></div>` : ''}
          ${x.rewatches != null ? `<div class="wr-rec"><span class="tiny">Rewatches</span><b>${n0(x.rewatches)}</b><span class="tiny">old favourites revisited</span></div>` : ''}
        </div></section>
      ${x.discoveries?.count ? `<section class="wr-block"><span class="wr-label">New to you</span>
        <p class="wr-say"><b>${n0(x.discoveries.count)}</b> titles you’d never logged before: ${n0(x.discoveries.films)} film${x.discoveries.films === 1 ? '' : 's'} and ${n0(x.discoveries.shows)} show${x.discoveries.shows === 1 ? '' : 's'}.</p>
        ${x.discoveries.best.length ? `<span class="tiny">Your best new finds</span><div class="strip">${x.discoveries.best.map((it) => `<a class="card-title" href="#/saved/${esc(it.id)}">${poster(it)}<div class="name">${esc(it.name)}</div><div class="meta">★ ${it.rating}</div></a>`).join('')}</div>` : ''}</section>` : ''}
      ${x.languages?.length ? `<section class="wr-grid">
        <div class="wr-block"><span class="wr-label">Languages · ${n0(x.languageCount)}</span>${hbars(x.languages.map((q) => ({ label: q.name, n: q.n })))}</div>
        ${x.countries?.length ? `<div class="wr-block"><span class="wr-label">Countries · ${n0(x.countryCount)}</span>${hbars(x.countries.map((q) => ({ label: regionName(q.k), n: q.n })))}<a class="tiny" href="#/map">See your world map</a></div>` : ''}
      </section>` : ''}
      ${x.decades?.length ? `<section class="wr-block"><span class="wr-label">When they were made</span>${cols(x.decades.map((q) => ({ label: q.k.replace(/^(\d\d)(\d\d)s$/, '’$2s'), n: q.n, title: `${q.k} · ${q.n}` })))}<span class="tiny">Different titles by decade of release</span></section>` : ''}
      ${x.moods?.length ? `<section class="wr-block"><span class="wr-label">How it made you feel</span>${hbars(x.moods.map((q) => { const m = moodOf(q.k); return { label: m ? `${m.e} ${m.label}` : q.k, n: q.n }; }))}</section>` : ''}
      ${x.milestones?.length ? `<section class="wr-block"><span class="wr-label">Milestones</span><div class="wr-miles">${x.milestones.map((q) => `<a class="wr-mile" href="#/saved/${esc(q.id)}"><b>${q.n === 1 ? 'First ever' : `#${n0(q.n)}`}</b><span>${esc(q.name)}${epText(q)}</span><span class="tiny">${esc(fmtDate(q.watched_on))}</span></a>`).join('')}</div></section>` : ''}
      <section class="wr-grid">
        <div class="wr-block wr-fact"><span class="wr-label">Top genre</span><b>${esc(r.topGenres[0]?.name || '—')}</b><span class="tiny">${r.topGenres.slice(1, 4).map((g) => esc(g.name)).join(' · ')}</span></div>
        <div class="wr-block wr-fact"><span class="wr-label">Busiest month</span><b>${bm ? months[bm.i] : '—'}</b><span class="tiny">${bm ? esc(fmtMins(bm.minutes)) : ''}</span></div>
        <div class="wr-block wr-fact"><span class="wr-label">Favourite night</span><b>${esc(r.when.busiestDay ? r.when.busiestDay + 's' : '—')}</b><span class="tiny">${r.when.busiestHour != null ? `usually around ${String(r.when.busiestHour).padStart(2, '0')}:00` : ''}</span></div>
        <div class="wr-block wr-fact"><span class="wr-label">Average rating</span><b>${t.avgRating ?? '—'}</b><span class="tiny">${r.highestRated.length ? `Top: ${esc(r.highestRated[0].name)}` : ''}</span></div>
      </section>
      <section class="wr-grid">
        ${r.firstWatch ? `<div class="wr-block"><span class="wr-label">First watch of ${year}</span>${card(r.firstWatch, `<span class="tiny">${esc(fmtDate(r.firstWatch.watched_on))}${epText(r.firstWatch)}</span>`)}</div>` : ''}
        ${r.lastWatch ? `<div class="wr-block"><span class="wr-label">Most recent</span>${card(r.lastWatch, `<span class="tiny">${esc(fmtDate(r.lastWatch.watched_on))}${epText(r.lastWatch)}</span>`)}</div>` : ''}
      </section>
      <p class="tiny" style="text-align:center;margin:28px 0 0">Films count once; TV counts once per season for people and genres.</p>
    </article>`;
  $('#sharewr', view)?.addEventListener('click', () => shareCard('recap', {
    kicker: 'My year in film & TV', label: String(year), sub: `${hours.toLocaleString('en-GB')} hours watched${change != null ? ` · ${change >= 0 ? '+' : '−'}${Math.abs(change)}% on ${year - 1}` : ''}`,
    stats: [{ k: 'films', v: t.movies.toLocaleString('en-GB') }, { k: 'episodes', v: t.episodes.toLocaleString('en-GB') }, { k: 'titles', v: t.titles.toLocaleString('en-GB') }],
    posters: [topShow, topFilm, ...r.mostWatched].filter(Boolean).filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i).slice(0, 4),
    lines: [topShow ? `Show of the year: ${topShow.name}` : '', r.people.actors[0] ? `Most-watched actor: ${r.people.actors[0].name}` : '', r.topGenres[0] ? `Top genre: ${r.topGenres[0].name}` : ''].filter(Boolean),
  }, `wrapped-${year}`));
}
