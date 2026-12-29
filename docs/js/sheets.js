import { api } from './api.js';
import { esc, $, $$, sheet, toast, poster, avatar, icon, today, shiftDay, nowTime, fmtMins, typeLabel, debounce, confirmSheet, initials, origLine } from './ui.js';
import { MOODS } from './logic/fun.js';
import { announceBadges } from './celebrate.js';
import { shareCard } from './share.js';

export const changed = () => window.dispatchEvent(new CustomEvent('vj:changed'));

export const snapshotOf = (d) => d && { name: d.name, media_type: d.media_type, year: d.year, poster: d.poster ?? d.poster_url, runtime: d.runtime, genres: d.genres || [], credits: d.credits || [], overview: d.overview || '' };

// ---------------------------------------------------------------- search
/**
 * mode 'log'  → picking a title opens the log sheet
 * mode 'list' → picking adds to listId
 */
export function openSearch({ mode = 'log', listId = null, listName = '' } = {}) {
  let type = '';
  const s = sheet(`
    <div class="sheet-head"><h2>${mode === 'list' ? `Add to ${esc(listName)}` : 'Log a watch'}</h2><button class="btn icon ghost" data-close type="button" aria-label="Close">${icon('close')}</button></div>
    <div class="searchbox">${icon('search')}<input type="search" id="q" placeholder="Film or TV title…" autocomplete="off" autofocus enterkeyhint="search"></div>
    <div class="chips" style="margin-top:10px"><button class="chip on" data-type="" type="button">All</button><button class="chip" data-type="movie" type="button">Films</button><button class="chip" data-type="tv" type="button">TV</button></div>
    <div class="results" id="results"><p class="tiny">Start typing to search the catalogue.</p></div>`);
  const input = $('#q', s.el), out = $('#results', s.el);
  let seq = 0, last = null;
  const run = debounce(async () => {
    const q = input.value.trim();
    if (q.length < 2) { out.innerHTML = '<p class="tiny">Start typing to search the catalogue.</p>'; return; }
    const my = ++seq;
    out.innerHTML = '<p class="tiny">Searching…</p>';
    try {
      const r = await api.search(q, type);
      if (my !== seq) return;
      last = r;
      out.innerHTML = [
        ...r.titles.map((t, i) => `<button class="result" data-i="${i}" type="button">${poster(t)}<div><div class="t">${esc(t.name)}</div>${origLine(t)}<div class="s">${esc([t.year, typeLabel(t.media_type)].filter(Boolean).join(' · '))}${t.overview ? ` — ${esc(t.overview.slice(0, 90))}${t.overview.length > 90 ? '…' : ''}` : ''}</div></div><span class="badge">${mode === 'list' ? 'Add' : 'Log'}</span></button>`),
        ...(mode === 'log' ? r.people.slice(0, 4).map((p) => `<a class="result" href="#/person/${encodeURIComponent(p.key)}" data-close>${avatar(p)}<div><div class="t">${esc(p.name)}</div><div class="s">${esc(p.known_for || 'Person')}${p.subtitle ? ` · ${esc(p.subtitle)}` : ''}</div></div><span class="badge">Filmography</span></a>`) : []),
        `<button class="result" data-manual type="button"><div class="poster"><div class="ph" style="--h:20"><b>+</b></div></div><div><div class="t">Add “${esc(q)}” myself</div><div class="s">For anything the catalogue doesn’t have</div></div><span></span></button>`,
      ].join('') || '<p class="tiny">No matches.</p>';
    } catch (e) {
      if (my === seq) out.innerHTML = `<div class="err">${esc(e.message)}</div><button class="result" data-manual type="button"><div></div><div class="t">Add “${esc(q)}” myself</div></button>`;
    }
  }, 250);
  input.addEventListener('input', run);
  s.el.addEventListener('click', async (e) => {
    const chip = e.target.closest('[data-type]');
    if (chip) { type = chip.dataset.type; $$('.chip', s.el).forEach((c) => c.classList.toggle('on', c === chip)); run(); return; }
    const res = e.target.closest('[data-i]');
    if (res) {
      const t = last.titles[+res.dataset.i];
      if (mode === 'list') {
        try { await api.addToList(listId, { ref: t.ref, snapshot: snapshotOf(t) }); res.querySelector('.badge').textContent = 'Added ✓'; changed(); }
        catch (err) { toast(err.message, { bad: true }); }
      } else { s.close(); openLog({ ref: t.ref, title: t }); }
      return;
    }
    if (e.target.closest('[data-manual]')) { s.close(); openManual(input.value.trim(), mode, listId); }
  });
  return s;
}

function openManual(name, mode, listId) {
  const s = sheet(`
    <div class="sheet-head"><h2>Add your own title</h2><button class="btn icon ghost" data-close type="button" aria-label="Close">${icon('close')}</button></div>
    <form class="form" id="mf">
      <label class="f">Title<input type="text" name="name" value="${esc(name)}" required></label>
      <div class="two"><label class="f">Type<select name="media_type"><option value="movie">Film</option><option value="tv">TV</option></select></label>
      <label class="f">Year<input type="number" name="year" inputmode="numeric" min="1870" max="2100"></label></div>
      <label class="f">Runtime (minutes)<input type="number" name="runtime" inputmode="numeric" min="0" max="2000"></label>
      <button class="btn primary" type="submit">${mode === 'list' ? 'Add to list' : 'Continue'}</button>
    </form>`);
  $('#mf', s.el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const manual = { name: f.get('name'), media_type: f.get('media_type'), year: f.get('year') || null, runtime: f.get('runtime') || null };
    if (mode === 'list') {
      try { await api.addToList(listId, { manual }); s.close(); changed(); toast('Added to list'); } catch (err) { toast(err.message, { bad: true }); }
      return;
    }
    s.close();
    openLog({ manual, title: { name: manual.name, media_type: manual.media_type, year: manual.year, runtime: manual.runtime ? +manual.runtime : null } });
  });
}

// ---------------------------------------------------------------- log / edit a watch
/**
 * openLog({ ref | title_id | manual, title, watch?, preset? })
 * title: display info { name, poster, year, media_type, runtime }
 */
export async function openLog(opts) {
  const { watch } = opts;
  let title = opts.title || watch?.title || {};
  const editing = !!watch;
  const st = {
    date: watch?.watched_on || opts.preset?.date || today(),
    time: watch?.watched_time || '',
    rating: watch?.rating ?? null,
    season: watch?.season ?? opts.preset?.season ?? null,
    episode: watch?.episode ?? opts.preset?.episode ?? null,
    episode_name: watch?.episode_name ?? null,
    runtime: watch?.runtime ?? opts.preset?.runtime ?? title.runtime ?? null,
    runtimeTouched: editing,
    notes: watch?.notes || '',
    mood: watch?.mood || null,
    rewatch: watch?.is_rewatch ?? opts.preset?.rewatch ?? null,
    rewatchTouched: editing || opts.preset?.rewatch != null,
  };
  const ref = opts.ref || (title.ref && title.source !== 'manual' ? title.ref : null);
  let details = null, mine = [], seasons = [], episodes = [];

  const s = sheet(`<div class="loading">Loading…</div>`);
  try {
    if (ref) {
      const r = await api.catalogTitle(ref);
      details = r.details; mine = r.watches || [];
      if (r.title && !details) title = r.title;
    } else if (opts.title_id || watch?.title_id) {
      const r = await api.savedTitle(opts.title_id || watch.title_id);
      title = r.title; mine = r.watches;
    }
  } catch (e) {
    if (!opts.manual) toast(`Catalogue unavailable: ${e.message}`, { bad: true });
  }
  const d = details || title;
  if (!st.runtimeTouched && st.runtime == null) st.runtime = d.runtime ?? null;
  const isTV = (d.media_type || title.media_type) === 'tv';
  seasons = details?.seasons || [];
  if (isTV && st.season == null && seasons.length) {
    // Default to the season after my latest logged episode.
    const lastEp = mine.filter((w) => w.episode != null).sort((a, b) => (a.season - b.season) || (a.episode - b.episode)).pop();
    st.season = lastEp ? lastEp.season : seasons.find((x) => x.number > 0)?.number ?? seasons[0].number;
    if (lastEp && !editing) st.episode = lastEp.episode + 1;
  }
  const autoRewatch = () => mine.some((w) => w.id !== watch?.id && (w.season ?? null) === (st.season ?? null) && (w.episode ?? null) === (st.episode ?? null));
  if (!st.rewatchTouched) st.rewatch = autoRewatch();

  const tvBlock = () => {
    if (!isTV) return '';
    if (!seasons.length) {
      return `<div class="two"><label class="f">Season<input type="number" id="season" min="0" max="200" inputmode="numeric" value="${esc(st.season ?? '')}"></label>
        <label class="f">Episode<input type="number" id="episode" min="0" max="5000" inputmode="numeric" value="${esc(st.episode ?? '')}"></label></div>`;
    }
    return `<div class="two"><label class="f">Season<select id="season">${seasons.map((x) => `<option value="${x.number}" ${x.number === st.season ? 'selected' : ''}>${esc(x.name || `Season ${x.number}`)}</option>`).join('')}<option value="" ${st.season == null ? 'selected' : ''}>Whole show</option></select></label>
      <label class="f">Episode<select id="episode"><option value="">Loading…</option></select></label></div>
      <p class="ep-ov open" id="epov" hidden></p>`;
  };

  s.set(`
    <div class="sheet-head">${poster(d)}<div style="flex:1"><h2>${esc(d.name)}</h2><div class="tiny">${esc([d.year, typeLabel(d.media_type || title.media_type), d.runtime ? fmtMins(d.runtime) : ''].filter(Boolean).join(' · '))}${mine.length ? ` · logged ${mine.length}×` : ''}</div></div><button class="btn icon ghost" data-close type="button" aria-label="Close">${icon('close')}</button></div>
    <form class="form" id="lf">
      ${tvBlock()}
      <div class="stack" style="gap:8px">
        <div class="spread"><span class="f" style="font-size:14px;font-weight:600;color:var(--muted)">Watched on</span>
          <div class="row"><button class="chip" data-day="0" type="button">Today</button><button class="chip" data-day="-1" type="button">Yesterday</button></div></div>
        <div class="two"><input type="date" id="date" value="${esc(st.date)}" max="${esc(shiftDay(today(), 1))}" required aria-label="Date watched">
          <div class="row" style="flex-wrap:nowrap"><input type="time" id="time" value="${esc(st.time)}" aria-label="Time (optional)"><button class="btn small" data-now type="button">Now</button></div></div>
      </div>
      <div class="stack" style="gap:8px"><div class="spread"><span style="font-size:14px;font-weight:600;color:var(--muted)">Your rating</span><span class="tiny" id="rlabel"></span></div>
        <div class="ratings" id="ratings">${Array.from({ length: 10 }, (_, i) => `<button type="button" data-r="${i + 1}" aria-label="${i + 1} out of 10">${i + 1}</button>`).join('')}</div></div>
      <div class="stack" style="gap:8px"><div class="spread"><span style="font-size:14px;font-weight:600;color:var(--muted)">How did it make you feel?</span><span class="tiny" id="mlabel"></span></div>
        <div class="moods" id="moods">${MOODS.map((m) => `<button type="button" data-mood="${m.k}" aria-label="${esc(m.label)}" title="${esc(m.label)}">${m.e}</button>`).join('')}</div></div>
      <div class="two"><label class="f">Runtime (minutes)<input type="number" id="runtime" min="0" max="2000" inputmode="numeric" value="${esc(st.runtime ?? '')}"></label>
        <label class="toggle" style="align-self:end"><input type="checkbox" id="rewatch" ${st.rewatch ? 'checked' : ''}> Rewatch</label></div>
      <label class="f">Private notes<textarea id="notes" placeholder="Where, who with, what stayed with you…">${esc(st.notes)}</textarea></label>
      <div class="row">
        <button class="btn primary" type="submit" style="flex:1;justify-content:center">${editing ? 'Save changes' : 'Log watch'}</button>
        ${editing ? `<button class="btn icon" data-sharewatch type="button" aria-label="Share as a picture" title="Share as a picture"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6"/></svg></button><button class="btn" data-rewatch type="button">Log rewatch</button><button class="btn danger icon" data-del type="button" aria-label="Delete watch">${icon('trash')}</button>` : ''}
      </div>
    </form>`);

  const el = s.el;
  const paintRating = () => {
    $$('#ratings button', el).forEach((b) => { const n = +b.dataset.r; b.classList.toggle('on', n === st.rating); b.classList.toggle('in', st.rating && n < st.rating); });
    $('#rlabel', el).textContent = st.rating ? `${st.rating}/10 · tap again to clear` : 'Optional';
  };
  paintRating();
  const paintMood = () => {
    $$('#moods button', el).forEach((b) => b.classList.toggle('on', b.dataset.mood === st.mood));
    const m = MOODS.find((x) => x.k === st.mood);
    $('#mlabel', el).textContent = m ? `${m.label} · tap again to clear` : 'Optional';
  };
  paintMood();

  async function loadEpisodes() {
    const sel = $('#episode', el);
    if (!sel || sel.tagName !== 'SELECT') return;
    if (st.season == null || st.season === '') { sel.innerHTML = '<option value="">—</option>'; sel.disabled = true; return; }
    sel.disabled = false;
    sel.innerHTML = '<option value="">Loading…</option>';
    try { episodes = (await api.season(ref, st.season)).episodes; } catch { episodes = []; }
    const seen = new Set(mine.filter((w) => w.season === st.season).map((w) => w.episode));
    if (!episodes.length) {
      const n = seasons.find((x) => x.number === st.season)?.episode_count || 30;
      episodes = Array.from({ length: n }, (_, i) => ({ episode: i + 1, name: '' }));
    }
    if (st.episode != null && !episodes.some((e) => e.episode === st.episode)) st.episode = episodes[0]?.episode ?? null;
    sel.innerHTML = `<option value="">Whole season</option>` + episodes.map((e) => `<option value="${e.episode}" ${e.episode === st.episode ? 'selected' : ''}>${seen.has(e.episode) ? '✓ ' : ''}E${e.episode}${e.name ? ` · ${esc(e.name)}` : ''}${e.runtime ? ` (${e.runtime}m)` : ''}</option>`).join('');
    if (st.episode == null && !editing) { const firstUnseen = episodes.find((e) => !seen.has(e.episode)); if (firstUnseen) { st.episode = firstUnseen.episode; sel.value = String(st.episode); } }
    syncEpisode();
  }
  function syncEpisode() {
    const ep = episodes.find((e) => e.episode === st.episode);
    st.episode_name = ep?.name || (editing ? st.episode_name : null);
    const ov = $('#epov', el);
    if (ov) { ov.textContent = ep?.overview || ''; ov.hidden = !ep?.overview; }
    if (ep?.runtime && !st.runtimeTouched) { st.runtime = ep.runtime; $('#runtime', el).value = ep.runtime; }
    if (!st.rewatchTouched) { st.rewatch = autoRewatch(); $('#rewatch', el).checked = st.rewatch; }
  }
  if (isTV && seasons.length) loadEpisodes();

  el.addEventListener('change', (e) => {
    const id = e.target.id;
    if (id === 'season') { st.season = e.target.value === '' ? null : +e.target.value; if (!editing) st.episode = null; seasons.length ? loadEpisodes() : syncEpisode(); }
    if (id === 'episode') { st.episode = e.target.value === '' ? null : +e.target.value; syncEpisode(); }
    if (id === 'runtime') st.runtimeTouched = true;
    if (id === 'rewatch') st.rewatchTouched = true;
  });
  el.addEventListener('click', async (e) => {
    const r = e.target.closest('[data-r]');
    if (r) { st.rating = st.rating === +r.dataset.r ? null : +r.dataset.r; paintRating(); return; }
    const md = e.target.closest('[data-mood]');
    if (md) { st.mood = st.mood === md.dataset.mood ? null : md.dataset.mood; paintMood(); return; }
    const day = e.target.closest('[data-day]');
    if (day) { $('#date', el).value = shiftDay(today(), +day.dataset.day); return; }
    if (e.target.closest('[data-now]')) { $('#time', el).value = nowTime(); $('#date', el).value = today(); return; }
    if (e.target.closest('[data-del]')) {
      if (!(await confirmSheet('Delete this watch?'))) return;
      try { await api.delWatch(watch.id); s.close(); toast('Watch deleted'); changed(); } catch (err) { toast(err.message, { bad: true }); }
      return;
    }
    if (e.target.closest('[data-sharewatch]')) {
      const ep = watch.episode != null ? `S${watch.season} E${watch.episode}${watch.episode_name ? ` · ${watch.episode_name}` : ''}` : [d.year, typeLabel(d.media_type || title.media_type)].filter(Boolean).join(' · ');
      shareCard('watch', { title: { ...title, ...d, poster_url: d.poster_url || d.poster || title.poster_url }, sub: ep, rating: st.rating, mood: MOODS.find((m) => m.k === st.mood) || null,
        date: new Date(watch.watched_on + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), kicker: watch.is_rewatch ? 'Rewatched' : 'Watched' }, 'watch');
      return;
    }
    if (e.target.closest('[data-rewatch]')) {
      s.close();
      openLog({ title_id: watch.title_id, title: watch.title, preset: { season: watch.season, episode: watch.episode, rewatch: true, runtime: watch.runtime } });
    }
  });
  $('#lf', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const num = (id) => { const v = $(id, el)?.value; return v === '' || v == null ? null : +v; };
    if (!seasons.length && isTV) { st.season = num('#season'); st.episode = num('#episode'); }
    const body = {
      watched_on: $('#date', el).value, watched_time: $('#time', el).value || null, rating: st.rating,
      runtime: num('#runtime'), notes: $('#notes', el).value.trim() || null, is_rewatch: $('#rewatch', el).checked, mood: st.mood,
      season: isTV ? st.season : null, episode: isTV ? st.episode : null, episode_name: isTV ? st.episode_name : null,
    };
    const btn = e.submitter; if (btn) btn.disabled = true;
    try {
      if (editing) { await api.patchWatch(watch.id, body); toast('Saved'); }
      else {
        const target = opts.manual ? { manual: opts.manual } : ref ? { ref, snapshot: snapshotOf(details || title) } : { title_id: opts.title_id || title.id };
        const { watch: w } = await api.addWatch({ ...target, ...body });
        const next = isTV && w.episode != null ? { season: w.season, episode: w.episode + 1 } : null;
        toast(`Logged ${w.title.name}${w.episode != null ? ` S${w.season}E${w.episode}` : ''}`, next ? {
          action: 'Next episode', onAction: () => openLog({ ref: w.title.source !== 'manual' ? w.title.ref : null, title_id: w.title.id, title: w.title, preset: { ...next, date: w.watched_on } }),
        } : {});
      }
      s.close();
      changed();
      if (!editing || body.rating || body.mood) setTimeout(announceBadges, 900);
    } catch (err) { toast(err.message, { bad: true }); if (btn) btn.disabled = false; }
  });
}

// ---------------------------------------------------------------- quick rating (after a one-tap log)
export function openQuickRate(watch, label, onSaved) {
  const s = sheet(`<div class="sheet-head"><h2>Rate ${esc(label)}</h2><button class="btn icon ghost" data-close type="button" aria-label="Close">${icon('close')}</button></div>
    <div class="rate-grid">${Array.from({ length: 10 }, (_, i) => `<button class="rate-btn" data-r="${i + 1}" type="button">${i + 1}</button>`).join('')}</div>
    <p class="tiny" style="margin:10px 0 0">For notes, mood or a different date, tap the episode instead.</p>`);
  s.el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-r]');
    if (!b) return;
    $$('[data-r]', s.el).forEach((x) => { x.disabled = true; });
    try { await api.patchWatch(watch.id, { rating: +b.dataset.r }); s.close(); toast(`Rated ${b.dataset.r}/10`); onSaved?.(+b.dataset.r); setTimeout(announceBadges, 900); }
    catch (err) { toast(err.message, { bad: true }); $$('[data-r]', s.el).forEach((x) => { x.disabled = false; }); }
  });
}

// ---------------------------------------------------------------- lists picker
export async function openListPicker({ ref, title_id, title }) {
  const s = sheet('<div class="loading">Loading lists…</div>');
  let lists = [], inLists = new Set(), tid = title_id || null;
  try {
    lists = (await api.lists()).lists;
    const state = ref ? await api.catalogTitle(ref) : tid ? await api.savedTitle(tid) : null;
    if (state?.title) { tid = state.title.id; inLists = new Set(state.lists); }
  } catch (e) { toast(e.message, { bad: true }); }
  const paint = () => s.set(`
    <div class="sheet-head">${poster(title)}<h2>Save to a list</h2><button class="btn icon ghost" data-close type="button" aria-label="Close">${icon('close')}</button></div>
    <div class="stack">${lists.map((l) => `<label class="toggle"><input type="checkbox" data-list="${esc(l.id)}" ${inLists.has(l.id) ? 'checked' : ''}> ${esc(l.name)} <span class="tiny">${l.count}</span></label>`).join('')}</div>
    <form class="row" id="nl" style="margin-top:16px;flex-wrap:nowrap"><input type="text" name="name" placeholder="New list name" maxlength="120" aria-label="New list name"><button class="btn" type="submit">Create</button></form>
    <div class="row" style="margin-top:16px"><button class="btn primary" data-close type="button">Done</button></div>`);
  paint();
  const toggle = async (listId, on) => {
    if (on) { const r = await api.addToList(listId, tid ? { title_id: tid } : { ref, snapshot: snapshotOf(title) }); tid = r.title.id; inLists.add(listId); }
    else { await api.removeFromList(listId, tid); inLists.delete(listId); }
    changed();
  };
  s.el.addEventListener('change', async (e) => {
    const id = e.target.dataset.list;
    if (!id) return;
    try { await toggle(id, e.target.checked); } catch (err) { e.target.checked = !e.target.checked; toast(err.message, { bad: true }); }
  });
  s.el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = new FormData(e.target).get('name').trim();
    if (!name) return;
    try { const { list } = await api.addList(name); lists.push({ ...list, count: 0 }); await toggle(list.id, true); lists.find((l) => l.id === list.id).count = 1; paint(); }
    catch (err) { toast(err.message, { bad: true }); }
  });
}

/** One-tap watchlist toggle. Returns the new state. */
export async function toggleWatchlist({ ref, title_id, title, on }) {
  const wl = (await api.lists()).lists.find((l) => l.is_watchlist);
  if (on) { await api.removeFromList(wl.id, title_id); toast('Removed from Watchlist'); }
  else { await api.addToList(wl.id, title_id ? { title_id } : { ref, snapshot: snapshotOf(title) }); toast('Added to Watchlist'); }
  changed();
  return !on;
}

// ---------------------------------------------------------------- credits editor
const ROLE_OPTS = [['cast', 'Cast'], ['director', 'Director'], ['writer', 'Writer'], ['creator', 'Creator']];
export function openCreditsEditor({ ref, title_id, title, credits, focusRole }) {
  let rows = (credits || []).map((c) => ({ ...c }));
  if (focusRole) rows.push({ name: '', role: focusRole, character: '', gender: null, _new: true });
  const rowHtml = (c, i) => `
    <div class="imp-row" data-i="${i}" style="gap:8px">
      <div class="row" style="flex-wrap:nowrap">${avatar(c, '')}<input type="text" data-k="name" value="${esc(c.name)}" placeholder="Name" aria-label="Name" ${c._new ? 'autofocus' : ''}>
        <button class="btn icon ghost" data-rm type="button" aria-label="Remove">${icon('close')}</button></div>
      <div class="imp-fields" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <select data-k="role" aria-label="Role">${ROLE_OPTS.map(([v, l]) => `<option value="${v}" ${c.role === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <select data-k="gender" aria-label="Billing group"><option value="">—</option><option value="female" ${c.gender === 'female' ? 'selected' : ''}>Actress / she</option><option value="male" ${c.gender === 'male' ? 'selected' : ''}>Actor / he</option></select>
        <input type="text" data-k="character" value="${esc(c.character || c.job || '')}" placeholder="Character / job" aria-label="Character or job">
      </div>
    </div>`;
  const s = sheet(`
    <div class="sheet-head"><h2>Cast &amp; crew</h2><button class="btn icon ghost" data-close type="button" aria-label="Close">${icon('close')}</button></div>
    <p class="tiny" style="margin-top:-8px">Fill in anything the catalogue is missing. Changes apply to your journal only.</p>
    <div class="stack" id="crows">${rows.map(rowHtml).join('')}</div>
    <div class="row" style="margin-top:14px"><button class="btn" data-add type="button">${icon('plus')} Add person</button><button class="btn primary" data-save type="button" style="margin-left:auto">Save credits</button></div>`, { wide: true });
  const read = () => {
    $$('#crows [data-i]', s.el).forEach((r) => {
      const c = rows[+r.dataset.i];
      for (const inp of $$('[data-k]', r)) {
        const k = inp.dataset.k;
        if (k === 'character') { if (c.role === 'cast' || (rows[+r.dataset.i].role === 'cast')) c.character = inp.value; else c.job = inp.value; }
        else c[k] = inp.value || (k === 'gender' ? null : '');
      }
    });
  };
  s.el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-add]')) {
      read(); rows.push({ name: '', role: 'cast', character: '', gender: null });
      $('#crows', s.el).insertAdjacentHTML('beforeend', rowHtml(rows[rows.length - 1], rows.length - 1));
      $('#crows [data-i]:last-child input', s.el).focus();
    }
    const rm = e.target.closest('[data-rm]');
    if (rm) { read(); rows[+rm.closest('[data-i]').dataset.i]._gone = true; rm.closest('[data-i]').remove(); }
    if (e.target.closest('[data-save]')) {
      read();
      const credits = rows.filter((c) => !c._gone && c.name.trim()).map(({ _new, _gone, ...c }, i) => ({ ...c, name: c.name.trim(), order: c.order ?? 100 + i }));
      try {
        const id = title_id || (await api.saveTitle(ref ? { ref, snapshot: snapshotOf(title) } : { title_id })).title.id;
        await api.patchTitle(id, { credits });
        s.close(); toast('Credits saved'); changed();
      } catch (err) { toast(err.message, { bad: true }); }
    }
  });
}

export { initials };
