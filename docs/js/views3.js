// The fun pages: hub, What should I watch?, badges, challenges, rewatch champions,
// world map, taste profile and moods.
import { api } from './api.js';
import { esc, $, $$, poster, icon, fmtDate, fmtMins, titleHref, toast, typeLabel, origLine } from './ui.js';
import { openLog } from './sheets.js';
import { shareCard, mapColour } from './share.js';
import { MOODS, PICK_MOODS, langName } from './logic/fun.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ymLabel = (ym) => `${MONTHS[+ym.slice(5) - 1]} ${ym.slice(0, 4)}`;
const n = (x) => Number(x || 0).toLocaleString('en-GB');
const back = (href = '#/fun', label = 'Fun') => `<a class="btn small ghost" href="${href}" style="justify-self:start">${icon('back')} ${label}</a>`;
const savedHref = (t) => (t.id ? `#/saved/${esc(t.id)}` : esc(titleHref(t)));
const ring = (have, target, size = 54) => {
  const p = target ? Math.min(1, have / target) : 0, r = 22, c = 2 * Math.PI * r;
  return `<svg class="ring${p >= 1 ? ' full' : ''}" viewBox="0 0 54 54" width="${size}" height="${size}" aria-hidden="true"><circle cx="27" cy="27" r="${r}" class="bg"/><circle cx="27" cy="27" r="${r}" class="fg" style="stroke-dasharray:${c};stroke-dashoffset:${c * (1 - p)}"/></svg>`;
};

/** Fills in country and language for older titles, in the background, with progress shown in `box`. */
async function fillOrigins(box, after) {
  let r = { remaining: 1 };
  try {
    while (r.remaining > 0 && box.isConnected) {
      r = await api.fillOrigins(160);
      if (box.isConnected) box.innerHTML = `<div class="notice"><div><strong>Finding where your titles are from…</strong><div class="tiny">${n(r.remaining)} left to check. You can leave this page; it carries on next time.</div></div></div>`;
      if (!r.checked) break;
    }
  } catch (e) { box.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  if (box.isConnected) { box.innerHTML = ''; after?.(); }
}

// ---------------------------------------------------------------- hub
export async function funView(view) {
  view.innerHTML = '<div class="page-head"><h1>Fun</h1></div><div class="loading">Loading…</div>';
  const [ch, b, co, rw] = await Promise.all([api.challenges(), api.badges(), api.countries(), api.rewatches(), loadWorld().catch(() => null)]);
  const done = ch.challenges.filter((c) => c.done).length;
  const earnedGroups = b.groups.filter((g) => g.earned.length).length;
  view.innerHTML = `
    <div class="page-head"><h1>Fun</h1><p class="muted" style="margin:0">Games and stats made from your journal.</p></div>
    <a class="fun-hero" href="#/pick"><span class="fun-emoji">🎲</span><div><h2>What should I watch?</h2><p>Spin the wheel on your watchlist, shows you’re behind on, or old favourites.</p></div>${icon('next')}</a>
    <div class="fun-grid">
      <a class="fun-card" href="#/challenges"><div class="spread"><span class="fun-emoji">🏆</span>${ring(done, 3)}</div><h3>${esc(ymLabel(ch.ym).split(' ')[0])} challenges</h3><p>${done} of 3 done · ${n(ch.totalDone)} completed all-time</p></a>
      <a class="fun-card" href="#/badges"><div class="spread"><span class="fun-emoji">🏅</span>${b.fresh.length ? `<span class="badge ok">${b.fresh.length} new</span>` : ''}</div><h3>Badges</h3><p>${n(b.earned.length)} earned across ${earnedGroups} of ${b.groups.length} collections</p></a>
      <a class="fun-card" href="#/map"><span class="fun-emoji">🌍</span><h3>World map</h3><p>${co.countries.length ? `${co.countries.length} countries · top: ${esc(co.countries[0] ? countryName(co.countries[0].code) : '')}` : 'See where your watching comes from'}</p></a>
      <a class="fun-card" href="#/taste"><span class="fun-emoji">🧬</span><h3>Taste profile</h3><p>Your decades, languages, genres and critic style</p></a>
      <a class="fun-card" href="#/rewatches"><span class="fun-emoji">🔁</span><h3>Rewatch champions</h3><p>${n(rw.totals.rewatches)} rewatches · ${rw.films[0] ? `top film: ${esc(rw.films[0].title.name)} (${rw.films[0].count}×)` : ''}</p></a>
      <a class="fun-card" href="#/moods"><span class="fun-emoji">🎭</span><h3>Moods</h3><p>What made you laugh, cry and hide behind a cushion</p></a>
    </div>`;
}

let world = null, names = {};
async function loadWorld() {
  if (!world) { world = await (await fetch('data/world.json')).json(); names = world.names; }
  return world;
}
const countryName = (c) => names[c] || c;

// ---------------------------------------------------------------- What should I watch?
export async function pickView(view, ctx) {
  const st = { source: ctx.query.from || 'watchlist', type: 'any', time: 0, mood: 'any', items: [], chosen: null };
  const lists = (await api.lists()).lists.filter((l) => !l.is_watchlist && l.count);
  view.innerHTML = `
    <div class="page-head">${back()}<h1>What should I watch?</h1></div>
    <div class="stack" id="pf">
      <div class="chips" data-g="source">
        <button class="chip" data-v="watchlist" type="button">🔖 Watchlist</button>
        <button class="chip" data-v="behind" type="button">📺 Shows I’m behind on</button>
        <button class="chip" data-v="favourites" type="button">💖 Old favourites</button>
        ${lists.map((l) => `<button class="chip" data-v="list:${esc(l.id)}" type="button">${esc(l.name)}</button>`).join('')}
      </div>
      <div class="chips" data-g="type"><button class="chip" data-v="any" type="button">Film or TV</button><button class="chip" data-v="movie" type="button">Film</button><button class="chip" data-v="tv" type="button">TV</button></div>
      <div class="chips" data-g="time"><button class="chip" data-v="0" type="button">Any length</button><button class="chip" data-v="30" type="button">Under 30 min</button><button class="chip" data-v="60" type="button">Under 1 hour</button><button class="chip" data-v="120" type="button">Under 2 hours</button></div>
      <div class="chips" data-g="mood">${PICK_MOODS.map((m) => `<button class="chip" data-v="${m.k}" type="button">${esc(m.label)}</button>`).join('')}</div>
    </div>
    <div class="pick-stage" id="stage"><div class="loading">Gathering candidates…</div></div>`;
  const paintChips = () => {
    $$('[data-g]', view).forEach((g) => $$('.chip', g).forEach((c) => {
      const v = c.dataset.v, k = g.dataset.g;
      c.classList.toggle('on', k === 'source' ? v === (st.source === 'list' ? `list:${st.listId}` : st.source) : String(st[k]) === v);
    }));
  };
  const pool = () => api.pickFilter(st.items, st);
  const paintStage = (spinning = false) => {
    const p = pool();
    const stage = $('#stage', view);
    if (!st.items.length) { stage.innerHTML = `<div class="empty">${st.source === 'behind' ? 'You’re all caught up on your shows.' : 'Nothing here yet.'}</div>`; return; }
    if (!p.length) { stage.innerHTML = '<div class="empty">Nothing matches those filters. Try loosening one.</div>'; return; }
    const c = st.chosen && p.includes(st.chosen) ? st.chosen : null;
    stage.innerHTML = `
      <div class="pick-card ${spinning ? 'spinning' : ''}">
        <div class="pick-poster" id="pp">${poster(c ? c.title : p[0].title)}</div>
        <div class="pick-info">${c ? `<span class="wr-label">Tonight you’re watching</span><h2>${esc(c.title.name)}</h2>${origLine(c.title)}
          <div class="tiny">${esc([c.title.year, typeLabel(c.title.media_type), c.minutes ? fmtMins(c.minutes) : ''].filter(Boolean).join(' · '))}</div>
          <div class="tiny">${esc(c.note || '')}</div>` : `<h2>${n(p.length)} to choose from</h2><p class="muted">Press spin and let fate decide.</p>`}</div>
      </div>
      <div class="row" style="justify-content:center;margin-top:16px">
        <button class="btn primary big" id="spin" type="button">🎲 ${c ? 'Spin again' : 'Spin'}</button>
        ${c ? `<button class="btn" id="logit" type="button">${icon('check')} Log it</button><a class="btn ghost" href="${esc(titleHref(c.title))}">Open</a>` : ''}
      </div>`;
  };
  async function loadPool() {
    $('#stage', view).innerHTML = `<div class="loading">${st.source === 'behind' ? 'Checking your shows for new episodes…' : 'Gathering candidates…'}</div>`;
    try { st.items = (await api.pickPool({ source: st.source, listId: st.listId })).items; } catch (e) { $('#stage', view).innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
    st.chosen = null; paintStage();
  }
  paintChips(); loadPool();
  view.addEventListener('click', async (e) => {
    const chip = e.target.closest('.chip');
    if (chip) {
      const g = chip.closest('[data-g]').dataset.g, v = chip.dataset.v;
      if (g === 'source') { if (v.startsWith('list:')) { st.source = 'list'; st.listId = v.slice(5); } else { st.source = v; st.listId = null; } paintChips(); loadPool(); return; }
      st[g] = g === 'time' ? +v : v; st.chosen = null; paintChips(); paintStage(); return;
    }
    if (e.target.closest('#spin')) {
      const p = pool(); if (!p.length) return;
      const btn = e.target.closest('#spin'); btn.disabled = true;
      paintStage(true);
      const box = $('#pp', view);
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const steps = reduce ? 1 : Math.min(18, 8 + p.length);
      let pick = null;
      for (let i = 0; i < steps; i++) {
        pick = p[Math.floor(Math.random() * p.length)];
        if (box) box.innerHTML = poster(pick.title);
        await new Promise((r) => setTimeout(r, 40 + i * i * 1.6));
      }
      if (p.length > 1 && st.chosen && pick === st.chosen) pick = p.find((x) => x !== st.chosen);
      st.chosen = pick; paintStage();
      return;
    }
    if (e.target.closest('#logit') && st.chosen) {
      const c = st.chosen;
      openLog({ ref: c.title.source !== 'manual' ? c.title.ref : null, title_id: c.title.id, title: c.title, preset: c.next ? { season: c.next.season, episode: c.next.episode } : {} });
    }
  });
}

// ---------------------------------------------------------------- badges
export async function badgesView(view) {
  view.innerHTML = '<div class="loading">Counting your badges…</div>';
  const b = await api.badges();
  const fresh = new Set(b.fresh.map((x) => x.id));
  const group = (g) => {
    const top = g.earned[g.earned.length - 1];
    const pct = g.next ? Math.round((g.have / g.next) * 100) : 100;
    return `<div class="badge-card ${top ? '' : 'locked'}">
      <div class="badge-ic">${g.icon}</div>
      <div class="badge-body"><div class="spread"><strong>${esc(g.name)}</strong>${top && fresh.has(`${g.id}:${top.tier}`) ? '<span class="badge ok">New</span>' : ''}</div>
        <div class="tiny">${top ? esc(g.desc(top.tier)) + ` · ${esc(fmtDate(top.on))}` : 'Not yet'}</div>
        <div class="tiers">${g.tiers.map((t) => `<span class="${g.earned.some((e) => e.tier === t) ? 'on' : ''}" title="${n(t)}">${t >= 1000 ? `${t / 1000}k` : t}</span>`).join('')}</div>
        ${g.next ? `<div class="prog"><i style="width:${pct}%"></i></div><div class="tiny">${n(g.have)} / ${n(g.next)} ${esc(g.unit)}</div>` : '<div class="tiny">Every level unlocked 🎉</div>'}
      </div>
      ${top ? `<button class="btn small icon ghost" data-sharebadge="${esc(g.id)}" type="button" aria-label="Share ${esc(g.name)}">${shareIcon}</button>` : ''}
    </div>`;
  };
  view.innerHTML = `
    <div class="page-head">${back()}<h1>Badges</h1><p class="muted" style="margin:0">${n(b.earned.length)} earned. New ones appear here as you watch.</p></div>
    ${b.earned.length ? `<section class="section" style="margin-top:0"><h2>Recently earned</h2><div class="strip badge-strip">${b.earned.slice(0, 10).map((e) => `<div class="mini-badge ${fresh.has(e.id) ? 'new' : ''}"><span>${e.icon}</span><strong>${esc(e.name)}</strong><small>${esc(e.text)}</small><small>${esc(fmtDate(e.on))}</small></div>`).join('')}</div></section>` : ''}
    <section class="section"><h2>Collections</h2><div class="badge-grid">${b.groups.map(group).join('')}</div></section>`;
  if (b.fresh.length) { toast(`🎉 ${b.fresh.length} new badge${b.fresh.length === 1 ? '' : 's'}!`); api.markBadgesSeen(); }
  view.addEventListener('click', (e) => {
    const s = e.target.closest('[data-sharebadge]');
    if (!s) return;
    const g = b.groups.find((x) => x.id === s.dataset.sharebadge);
    const top = g.earned[g.earned.length - 1];
    shareCard('badge', { icon: g.icon, name: g.name, text: g.desc(top.tier), on: `Unlocked ${fmtDate(top.on, { day: 'numeric', month: 'long', year: 'numeric' })}` }, `badge-${g.id}`);
  });
}
const shareIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6"/></svg>';

// ---------------------------------------------------------------- challenges
export async function challengesView(view, ctx) {
  view.innerHTML = '<div class="loading">Loading challenges…</div>';
  const r = await api.challenges(ctx.query.m);
  const [y, m] = r.ym.split('-').map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const done = r.challenges.filter((c) => c.done).length;
  view.innerHTML = `
    <div class="page-head">${back()}
      <div class="period"><a class="btn icon" href="#/challenges?m=${prev}" aria-label="Previous month">${icon('back')}</a><h1>${esc(ymLabel(r.ym))}</h1>${r.isCurrent ? '<span class="btn icon" style="visibility:hidden"></span>' : `<a class="btn icon" href="#/challenges?m=${next}" aria-label="Next month">${icon('next')}</a>`}</div>
      <p class="muted" style="margin:0;text-align:center">${done === 3 ? 'All three done. Legend. 🏆' : r.isCurrent ? `${done} of 3 done. New challenges arrive on the 1st.` : `${done} of 3 done that month.`}</p></div>
    <div class="stack">${r.challenges.map((c) => `
      <div class="challenge ${c.done ? 'done' : ''}">
        <div class="ch-ring">${ring(c.have, c.target, 64)}<span>${c.icon}</span></div>
        <div><strong>${esc(c.text)}</strong><div class="tiny">${c.done ? `Done${c.doneOn ? ` on ${esc(fmtDate(c.doneOn, { day: 'numeric', month: 'short' }))}` : ''} ✓` : `${c.have} of ${c.target}`}</div></div>
        ${r.isCurrent && !c.done && r.canSwap ? `<button class="btn small ghost" data-swap="${esc(c.id)}" type="button">Swap</button>` : ''}
      </div>`).join('')}</div>
    <section class="section"><div class="spread"><h2>Past months</h2><span class="tiny">${n(r.totalDone)} completed all-time</span></div>
      <div class="ch-history">${r.history.slice(0, 24).map((h) => `<a href="#/challenges?m=${h.ym}" class="${h.ym === r.ym ? 'on' : ''}"><span>${esc(ymLabel(h.ym).replace(/ (\d{2})(\d{2})$/, ' ’$2'))}</span><b>${h.done}/3</b><i>${h.icons.join('')}</i></a>`).join('')}</div></section>`;
  view.addEventListener('click', async (e) => {
    const s = e.target.closest('[data-swap]');
    if (!s) return;
    await api.swapChallenge(r.ym, s.dataset.swap);
    toast('Challenge swapped');
  });
}

// ---------------------------------------------------------------- rewatch champions
export async function rewatchesView(view) {
  view.innerHTML = '<div class="loading">Counting rewatches…</div>';
  const r = await api.rewatches();
  const row = (x, i, sub, count) => `<a class="rank-row" href="${savedHref(x.title)}"><span class="pos">${i + 1}</span>${poster(x.title)}<div><strong>${esc(x.title.name)}</strong>${origLine(x.title)}<div class="tiny">${esc(sub)}</div></div><span class="count-pill">${count}</span></a>`;
  view.innerHTML = `
    <div class="page-head">${back()}<h1>Rewatch champions</h1></div>
    <div class="tiles">
      <div class="tile"><span class="k">Rewatches</span><span class="v">${n(r.totals.rewatches)}</span></div>
      <div class="tile"><span class="k">Films seen more than once</span><span class="v">${n(r.totals.filmsRewatched)}</span></div>
      <div class="tile"><span class="k">Same episode twice in a day</span><span class="v">${n(r.totals.sameDay)}</span><span class="d">You really liked those</span></div>
      <div class="tile"><span class="k">Most rewatched show</span><span class="v" style="font-size:24px;white-space:normal">${esc(r.shows[0]?.title.name || '—')}</span></div>
    </div>
    <div class="two-col section">
      <section><h2 style="margin-bottom:12px">Films you keep coming back to</h2><div class="rank">${r.films.slice(0, 15).map((x, i) => row(x, i, `First ${fmtDate(x.first)} · last ${fmtDate(x.last)}`, `${x.count}×`)).join('') || '<div class="empty">No film rewatches yet.</div>'}</div></section>
      <section><h2 style="margin-bottom:12px">Most rewatched episodes</h2><div class="rank">${r.episodes.slice(0, 15).map((x, i) => row(x, i, `S${x.season} E${x.episode} · last ${fmtDate(x.last)}`, `${x.count}×`)).join('') || '<div class="empty">No episode rewatches yet.</div>'}</div></section>
    </div>
    <section class="section"><h2 style="margin-bottom:12px">Comfort shows</h2><div class="rank">${r.shows.slice(0, 10).map((x, i) => row(x, i, `${n(x.episodes)} episodes over ${x.years} year${x.years === 1 ? '' : 's'}`, `${n(x.rewatches)} rewatched`)).join('')}</div></section>`;
}

// ---------------------------------------------------------------- world map
export async function mapView(view, ctx) {
  view.innerHTML = '<div class="loading">Drawing your map…</div>';
  const [w, r] = await Promise.all([loadWorld(), api.countries()]);
  const metric = ctx.query.by === 'titles' ? 'titles' : 'hours';
  const val = (c) => (metric === 'titles' ? c.titleCount : c.minutes);
  const fmtV = (c) => (metric === 'titles' ? `${n(c.titleCount)} title${c.titleCount === 1 ? '' : 's'}` : c.minutes >= 600 ? `${n(Math.round(c.minutes / 60))} hrs` : fmtMins(c.minutes));
  const counts = Object.fromEntries(r.countries.map((c) => [c.code, val(c)]));
  const max = Math.max(1, ...Object.values(counts));
  const fill = (k) => (counts[k] ? mapColour(counts[k] / max) : '#e2ded9');
  view.innerHTML = `
    <div class="page-head">${back()}<div class="spread"><h1>World map</h1><div class="seg"><a class="${metric === 'hours' ? 'on' : ''}" href="#/map">Hours</a><a class="${metric === 'titles' ? 'on' : ''}" href="#/map?by=titles">Titles</a></div></div>
      <p class="muted" style="margin:0">${r.countries.length} countries. Each title counts under its main country. Tap a country to see what you watched from it.</p></div>
    <div id="fill"></div>
    <div class="map-wrap"><svg class="world" viewBox="0 0 ${w.w} ${w.h}" role="img" aria-label="World map of where your films and shows come from">
      <path d="${w.sphere}" class="sea"/>
      ${Object.entries(w.paths).map(([k, d]) => `<path d="${d}" data-c="${esc(k)}" style="fill:${fill(k)}"${counts[k] ? ' class="has"' : ''}><title>${esc(countryName(k))}${counts[k] ? ` · ${esc(fmtV(r.countries.find((c) => c.code === k)))}` : ''}</title></path>`).join('')}
      ${Object.entries(w.dots).filter(([k]) => counts[k]).map(([k, [x, y]]) => `<circle cx="${x}" cy="${y}" r="4.5" data-c="${esc(k)}" class="dot" style="fill:${fill(k)}"><title>${esc(countryName(k))}</title></circle>`).join('')}
    </svg></div>
    <div class="row" style="justify-content:space-between;margin-top:6px"><span class="tiny">${r.unknownTitles ? `${n(r.unknownTitles)} titles with no country` : ''}</span><button class="btn small" id="sharemap" type="button">${shareIcon} Share map</button></div>
    <div id="cdetail"></div>
    <section class="section"><h2 style="margin-bottom:12px">Top countries</h2>
      <div class="bars">${r.countries.slice(0, 20).map((c) => `<button class="bar bar-btn" data-c="${esc(c.code)}" type="button"><span>${esc(countryName(c.code))}</span><span class="track"><span class="fill" style="width:${(val(c) / max) * 100}%;background:${mapColour(val(c) / max)}"></span></span><span class="n">${esc(fmtV(c))}</span></button>`).join('')}</div></section>`;
  const detail = (code) => {
    const c = r.countries.find((x) => x.code === code);
    const box = $('#cdetail', view);
    if (!c) { box.innerHTML = `<div class="notice"><div><strong>${esc(countryName(code))}</strong><div class="tiny">Nothing from here yet. Something for the challenge list?</div></div></div>`; return; }
    box.innerHTML = `<section class="section"><div class="spread"><h2>${esc(countryName(code))}</h2><span class="tiny">${n(c.films)} films · ${n(c.shows)} shows · ${esc(fmtMins(c.minutes))}</span></div>
      <div class="strip">${c.top.map((t) => `<a class="card-title" href="${savedHref(t.title)}">${poster(t.title)}<div class="name">${esc(t.title.name)}</div><div class="meta">${esc(fmtMins(t.minutes))}</div></a>`).join('')}</div></section>`;
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  view.addEventListener('click', (e) => {
    const p = e.target.closest('[data-c]');
    if (p) { detail(p.dataset.c); return; }
    if (e.target.closest('#sharemap')) {
      shareCard('map', { world: w, counts, countries: r.countries.length, top: r.countries.slice(0, 5).map((c) => ({ name: countryName(c.code), v: fmtV(c) })) }, 'my-world-map');
    }
  });
  if (r.pending) fillOrigins($('#fill', view), () => mapView(view, ctx));
}

// ---------------------------------------------------------------- taste profile
export async function tasteView(view) {
  view.innerHTML = '<div class="loading">Working out your taste…</div>';
  const t = await api.taste();
  const maxDec = Math.max(1, ...t.decades.map((d) => d.films));
  const maxR = Math.max(1, ...t.ratings);
  const fact = (k, v, d = '') => `<div class="tile"><span class="k">${k}</span><span class="v">${v}</span>${d ? `<span class="d">${d}</span>` : ''}</div>`;
  view.innerHTML = `
    <div class="page-head">${back()}<h1>Taste profile</h1></div>
    <div id="fill"></div>
    <div class="taste-hero"><p>${esc(t.summary)}</p><button class="btn small" id="sharetaste" type="button">${shareIcon} Share</button></div>
    <div class="tiles section">
      ${fact('Favourite decade', t.favDecade ? `${t.favDecade.decade}s` : '—', t.favDecade ? `${n(t.favDecade.films)} films` : '')}
      ${fact('Average film', t.avgFilm ? fmtMins(t.avgFilm) : '—', t.longest ? `Longest: ${esc(t.longest.title.name)} (${fmtMins(t.longest.runtime)})` : '')}
      ${fact('Average rating', t.avgRating ?? '—', t.critic ? esc(t.critic[0].toUpperCase() + t.critic.slice(1)) : '')}
      ${fact('Not in English', t.notEnglish != null ? `${t.notEnglish}%` : '—', 'of your watching time')}
      ${fact('Films vs TV', `${t.filmShare}<small>/</small>${t.tvShare}`, `${n(t.filmCount)} films · ${n(t.showCount)} shows`)}
      ${fact('Rated 8 or more', t.highShare != null ? `${t.highShare}%` : '—', `of ${n(t.rated)} ratings`)}
    </div>
    <div class="two-col section">
      <section><h2 style="margin-bottom:12px">Films by decade</h2><div class="cols" style="--n:${t.decades.length}">${t.decades.map((d) => `<div class="c"><i style="height:${(d.films / maxDec) * 100}%"></i><span>${String(d.decade).slice(2)}s</span></div>`).join('')}</div></section>
      <section><h2 style="margin-bottom:12px">How you rate</h2><div class="cols" style="--n:10">${t.ratings.map((v, i) => `<div class="c"><i style="height:${(v / maxR) * 100}%"></i><span>${i + 1}</span></div>`).join('')}</div></section>
    </div>
    <div class="two-col section">
      <section><h2 style="margin-bottom:12px">Languages</h2><div class="bars">${t.languages.slice(0, 8).map((l) => `<div class="bar"><span>${esc(l.name)}</span><span class="track"><span class="fill" style="width:${Math.max(1, l.share)}%"></span></span><span class="n">${l.share}%</span></div>`).join('')}</div></section>
      <section><h2 style="margin-bottom:12px">Genres</h2><div class="bars">${t.genres.slice(0, 8).map((g) => `<div class="bar"><span>${esc(g.name)}</span><span class="track"><span class="fill" style="width:${g.share * 2}%"></span></span><span class="n">${g.share}%</span></div>`).join('')}</div></section>
    </div>
    ${t.comfort.length ? `<section class="section"><h2 style="margin-bottom:12px">Comfort shows</h2><div class="strip">${t.comfort.map((c) => `<a class="card-title" href="${savedHref(c.title)}">${poster(c.title)}<div class="name">${esc(c.title.name)}</div><div class="meta">${c.years} years · ${n(c.rewatches)} rewatches</div></a>`).join('')}</div></section>` : ''}`;
  $('#sharetaste', view).addEventListener('click', () => shareCard('taste', {
    summary: t.summary,
    stats: [{ k: 'favourite decade', v: t.favDecade ? `${t.favDecade.decade}s` : '—' }, { k: 'not in English', v: t.notEnglish != null ? `${t.notEnglish}%` : '—' }, { k: 'average rating', v: String(t.avgRating ?? '—') }],
    posters: t.comfort.slice(0, 4).map((c) => c.title),
  }, 'my-taste'));
  if (t.pending) fillOrigins($('#fill', view), () => tasteView(view));
}

// ---------------------------------------------------------------- moods
export async function moodsView(view, ctx) {
  const year = ctx.query.year ? +ctx.query.year : null;
  view.innerHTML = '<div class="loading">Loading moods…</div>';
  const r = await api.moods(year ? { from: `${year}-01-01`, to: `${year}-12-31` } : {});
  const max = Math.max(1, ...r.moods.map((m) => m.count));
  const y0 = new Date().getFullYear();
  view.innerHTML = `
    <div class="page-head">${back()}<div class="spread"><h1>Moods</h1><div class="seg"><a class="${!year ? 'on' : ''}" href="#/moods">All time</a><a class="${year === y0 ? 'on' : ''}" href="#/moods?year=${y0}">${y0}</a></div></div>
      <p class="muted" style="margin:0">${r.total ? `${n(r.total)} watches with a mood.` : 'No moods yet.'} Add one when you log a watch, or tap any watch in your history to add it.</p></div>
    <div class="mood-grid">${r.moods.map((m) => `<div class="mood-card"><div class="spread"><span class="mood-e">${m.e}</span><b>${n(m.count)}</b></div><strong>${esc(m.label)}</strong><div class="prog"><i style="width:${(m.count / max) * 100}%"></i></div>
      ${m.top.length ? `<div class="mood-top">${m.top.slice(0, 3).map((x) => `<a href="${savedHref(x.title)}">${esc(x.title.name)}${x.count > 1 ? ` <span class="tiny">×${x.count}</span>` : ''}</a>`).join('')}</div>` : ''}</div>`).join('')}</div>`;
}

export { MOODS, langName };
