// Pure calculations for the fun pages: badges, challenges, rewatch champions,
// the world map, the taste profile and "what should I watch?".
// Input rows come from engine.allWatchesForStats(): each watch with its effective
// runtime and a slim title {id, name, media_type, year, genres, countries, language, poster_url}.

export const MOODS = [
  { k: 'laugh', e: '😂', label: 'Laughed' },
  { k: 'cry', e: '😭', label: 'Cried' },
  { k: 'scared', e: '😱', label: 'Scared' },
  { k: 'love', e: '🥰', label: 'Loved it' },
  { k: 'wow', e: '🤯', label: 'Mind-blown' },
  { k: 'cosy', e: '☕', label: 'Cosy' },
  { k: 'tense', e: '😬', label: 'On edge' },
  { k: 'bored', e: '😴', label: 'Bored' },
];
export const MOOD_KEYS = MOODS.map((m) => m.k);
export const moodOf = (k) => MOODS.find((m) => m.k === k) || null;

export const LANG_NAMES = {
  en: 'English', cn: 'Cantonese', zh: 'Chinese (Mandarin)', ko: 'Korean', ja: 'Japanese', fr: 'French', es: 'Spanish', de: 'German', it: 'Italian',
  sv: 'Swedish', da: 'Danish', no: 'Norwegian', nb: 'Norwegian', nl: 'Dutch', pt: 'Portuguese', th: 'Thai', hi: 'Hindi', ta: 'Tamil', te: 'Telugu',
  tr: 'Turkish', ru: 'Russian', pl: 'Polish', fi: 'Finnish', is: 'Icelandic', he: 'Hebrew', ar: 'Arabic', fa: 'Persian', id: 'Indonesian',
  tl: 'Tagalog', vi: 'Vietnamese', ms: 'Malay', el: 'Greek', cs: 'Czech', hu: 'Hungarian', ro: 'Romanian', uk: 'Ukrainian', ga: 'Irish', cy: 'Welsh',
  xx: 'No language',
};
export const langName = (c) => LANG_NAMES[c] || (c ? c.toUpperCase() : 'Unknown');
const CHINESE = new Set(['cn', 'zh']);

const pad = (n) => String(n).padStart(2, '0');
const dayMs = 86400000;
const toUTC = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const hourOf = (w) => (w.watched_time && !w.time_estimated ? +w.watched_time.slice(0, 2) : null);
const chrono = (a, b) => (a.watched_on < b.watched_on ? -1 : a.watched_on > b.watched_on ? 1 : (a.watched_time || '') < (b.watched_time || '') ? -1 : 1);
const isFilm = (w) => w.title.media_type === 'movie';
const decadeOf = (y) => (y ? Math.floor(y / 10) * 10 : null);
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

// --------------------------------------------------------------------------- badges
// Each group has tiers; you earn a tier the day its counter reaches it.
const BADGE_GROUPS = [
  { id: 'watches', icon: '🎟️', name: 'Ticket stubs', unit: 'watches', tiers: [100, 500, 1000, 2500, 5000, 10000, 15000, 20000, 25000], desc: (n) => `Logged ${plural(n, 'watch', 'watches')}` },
  { id: 'films', icon: '🎬', name: 'Film buff', unit: 'films', tiers: [50, 100, 250, 500, 1000, 1500, 2000, 3000], desc: (n) => `Watched ${plural(n, 'film')}` },
  { id: 'episodes', icon: '📺', name: 'Episode eater', unit: 'episodes', tiers: [100, 1000, 2500, 5000, 10000, 15000, 20000], desc: (n) => `Watched ${plural(n, 'episode')}` },
  { id: 'hours', icon: '⏳', name: 'Screen time', unit: 'hours', tiers: [100, 500, 1000, 2500, 5000, 7500, 10000, 12500], desc: (n) => `${n.toLocaleString('en-GB')} hours watched` },
  { id: 'titles', icon: '🗂️', name: 'Collector', unit: 'titles', tiers: [100, 500, 1000, 2000, 3000, 4000], desc: (n) => `${n.toLocaleString('en-GB')} different titles` },
  { id: 'streak', icon: '🔥', name: 'On a roll', unit: 'days in a row', tiers: [7, 14, 30, 60, 100, 200, 365], desc: (n) => `Watched something ${n} days in a row` },
  { id: 'marathon', icon: '🏃', name: 'Marathon', unit: 'episodes in a day', tiers: [8, 12, 16, 20], desc: (n) => `${n} episodes in a single day` },
  { id: 'double', icon: '🍿', name: 'Double feature', unit: 'days with 2+ films', tiers: [1, 10, 25, 50, 100], desc: (n) => `${plural(n, 'day')} with two or more films` },
  { id: 'night', icon: '🦉', name: 'Night owl', unit: 'watches after midnight', tiers: [10, 50, 100, 250, 500, 1000], desc: (n) => `${plural(n, 'watch', 'watches')} between midnight and 5am` },
  { id: 'early', icon: '🌅', name: 'Early bird', unit: 'watches before 9am', tiers: [10, 50, 100, 250, 500], desc: (n) => `${plural(n, 'watch', 'watches')} between 5am and 9am` },
  { id: 'rewatch', icon: '🔁', name: 'Comfort viewer', unit: 'rewatches', tiers: [10, 50, 100, 250, 500, 1000, 2000], desc: (n) => `${plural(n, 'rewatch', 'rewatches')}` },
  { id: 'critic', icon: '✍️', name: 'Critic', unit: 'ratings', tiers: [10, 50, 100, 250, 500, 1000], desc: (n) => `Rated ${plural(n, 'watch', 'watches')}` },
  { id: 'tens', icon: '💯', name: 'Perfect 10', unit: '10/10 ratings', tiers: [1, 10, 25, 50, 100], desc: (n) => `Gave ${plural(n, 'perfect 10')}` },
  { id: 'countries', icon: '🌍', name: 'Globetrotter', unit: 'countries', tiers: [5, 10, 20, 30, 40, 50], desc: (n) => `Watched titles from ${n} countries` },
  { id: 'languages', icon: '🗣️', name: 'Polyglot', unit: 'languages', tiers: [3, 5, 10, 15, 20], desc: (n) => `Watched in ${n} languages` },
  { id: 'decades', icon: '📼', name: 'Time traveller', unit: 'decades of film', tiers: [4, 6, 8, 10], desc: (n) => `Films from ${n} different decades` },
  { id: 'classics', icon: '🎞️', name: 'Golden age', unit: 'films before 1970', tiers: [1, 10, 25, 50, 100], desc: (n) => `${plural(n, 'film')} made before 1970` },
  { id: 'devoted', icon: '💘', name: 'Devoted fan', unit: 'episodes of one show', tiers: [50, 100, 250, 500], desc: (n) => `${n} episodes of a single show` },
  { id: 'moods', icon: '🎭', name: 'In my feelings', unit: 'moods logged', tiers: [1, 10, 50, 100, 250], desc: (n) => `Logged a mood on ${plural(n, 'watch', 'watches')}` },
  { id: 'challenges', icon: '🏆', name: 'Challenger', unit: 'challenges completed', tiers: [1, 3, 6, 12, 24, 50, 100], desc: (n) => `Completed ${plural(n, 'monthly challenge')}` },
];
export const badgeGroups = BADGE_GROUPS;

/**
 * Returns {groups: [{...group, have, earned: [{tier, on}], next}], earned: [{id, group, tier, on, icon, name, text}]}.
 * challengeDates: dates (YYYY-MM-DD) each completed monthly challenge counts from.
 */
export function computeBadges(rows, { challengeDates = [] } = {}) {
  const ws = [...rows].sort(chrono);
  const c = Object.fromEntries(BADGE_GROUPS.map((g) => [g.id, 0]));
  const earned = Object.fromEntries(BADGE_GROUPS.map((g) => [g.id, []]));
  const titles = new Set(), countries = new Set(), langs = new Set(), decades = new Set(), classicFilms = new Set();
  const perShow = new Map();
  let minutes = 0, day = null, dayEps = 0, dayFilms = 0, run = 0, prevDay = null;
  const bump = (id, value, on) => {
    if (value <= c[id]) return;
    c[id] = value;
    const g = BADGE_GROUPS.find((x) => x.id === id);
    for (const t of g.tiers) if (value >= t && !earned[id].some((e) => e.tier === t)) earned[id].push({ tier: t, on });
  };
  for (const w of ws) {
    const on = w.watched_on, t = w.title;
    if (on !== day) {
      run = prevDay && toUTC(on) - toUTC(prevDay) === dayMs ? run + 1 : 1;
      prevDay = on; day = on; dayEps = 0; dayFilms = 0;
      bump('streak', run, on);
    }
    bump('watches', c.watches + 1, on);
    if (isFilm(w)) {
      bump('films', c.films + 1, on);
      dayFilms++;
      if (dayFilms === 2) bump('double', c.double + 1, on);
      if (t.year && t.year < 1970 && !classicFilms.has(t.id)) { classicFilms.add(t.id); bump('classics', classicFilms.size, on); }
      const dec = decadeOf(t.year);
      if (dec && !decades.has(dec)) { decades.add(dec); bump('decades', decades.size, on); }
    } else if (w.episode != null) {
      bump('episodes', c.episodes + 1, on);
      dayEps++;
      bump('marathon', dayEps, on);
      const n = (perShow.get(t.id) || 0) + 1; perShow.set(t.id, n);
      bump('devoted', n, on);
    }
    minutes += w.runtime || 0;
    bump('hours', Math.floor(minutes / 60), on);
    if (!titles.has(t.id)) { titles.add(t.id); bump('titles', titles.size, on); }
    for (const k of t.countries?.slice(0, 1) || []) if (!countries.has(k)) { countries.add(k); bump('countries', countries.size, on); }
    if (t.language && t.language !== 'xx' && !langs.has(t.language)) { langs.add(t.language); bump('languages', langs.size, on); }
    const h = hourOf(w);
    if (h !== null && h < 5) bump('night', c.night + 1, on);
    if (h !== null && h >= 5 && h < 9) bump('early', c.early + 1, on);
    if (w.is_rewatch) bump('rewatch', c.rewatch + 1, on);
    if (w.rating != null) bump('critic', c.critic + 1, on);
    if (w.rating === 10) bump('tens', c.tens + 1, on);
    if (w.mood) bump('moods', c.moods + 1, on);
  }
  [...challengeDates].sort().forEach((on, i) => bump('challenges', i + 1, on));

  const groups = BADGE_GROUPS.map((g) => {
    const next = g.tiers.find((t) => t > c[g.id]) ?? null;
    return { id: g.id, icon: g.icon, name: g.name, unit: g.unit, have: c[g.id], earned: earned[g.id], tiers: g.tiers, next, desc: g.desc };
  });
  const all = groups.flatMap((g) => g.earned.map((e) => ({ id: `${g.id}:${e.tier}`, group: g.id, tier: e.tier, on: e.on, icon: g.icon, name: g.name, text: g.desc(e.tier) })))
    .sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : b.tier - a.tier));
  return { groups, earned: all };
}

// --------------------------------------------------------------------------- rewatch champions
export function computeRewatches(rows) {
  const films = new Map(), eps = new Map(), shows = new Map();
  let sameDay = 0;
  const seenDay = new Set();
  for (const w of rows) {
    const t = w.title;
    if (isFilm(w)) {
      const f = films.get(t.id) || { title: t, count: 0, dates: [] };
      f.count++; f.dates.push(w.watched_on); films.set(t.id, f);
    } else if (w.episode != null) {
      const k = `${t.id}|${w.season}|${w.episode}`;
      const e = eps.get(k) || { title: t, season: w.season, episode: w.episode, count: 0, dates: [] };
      e.count++; e.dates.push(w.watched_on); eps.set(k, e);
      const dk = `${k}|${w.watched_on}`;
      if (seenDay.has(dk)) sameDay++; else seenDay.add(dk);
      const s = shows.get(t.id) || { title: t, rewatches: 0, years: new Set(), episodes: 0 };
      s.episodes++; s.years.add(w.watched_on.slice(0, 4)); if (w.is_rewatch) s.rewatches++;
      shows.set(t.id, s);
    }
  }
  const last = (d) => d.slice().sort().pop();
  const first = (d) => d.slice().sort()[0];
  return {
    films: [...films.values()].filter((f) => f.count > 1).sort((a, b) => b.count - a.count || (last(b.dates) > last(a.dates) ? 1 : -1)).slice(0, 25)
      .map((f) => ({ title: f.title, count: f.count, first: first(f.dates), last: last(f.dates) })),
    episodes: [...eps.values()].filter((e) => e.count > 1).sort((a, b) => b.count - a.count || (last(b.dates) > last(a.dates) ? 1 : -1)).slice(0, 25)
      .map((e) => ({ title: e.title, season: e.season, episode: e.episode, count: e.count, first: first(e.dates), last: last(e.dates) })),
    shows: [...shows.values()].filter((s) => s.rewatches > 0).sort((a, b) => b.rewatches - a.rewatches).slice(0, 15)
      .map((s) => ({ title: s.title, rewatches: s.rewatches, years: s.years.size, episodes: s.episodes })),
    totals: { rewatches: rows.filter((w) => w.is_rewatch).length, sameDay, filmsRewatched: [...films.values()].filter((f) => f.count > 1).length },
  };
}

// --------------------------------------------------------------------------- world map
/** Counts each title under its main country. */
export function computeCountries(rows) {
  const by = new Map();
  let unknown = 0;
  const unknownTitles = new Set();
  for (const w of rows) {
    const c = w.title.countries?.[0];
    if (!c) { unknown++; unknownTitles.add(w.title.id); continue; }
    const x = by.get(c) || { code: c, watches: 0, minutes: 0, titles: new Map() };
    x.watches++; x.minutes += w.runtime || 0;
    const t = x.titles.get(w.title.id) || { title: w.title, watches: 0, minutes: 0 };
    t.watches++; t.minutes += w.runtime || 0; x.titles.set(w.title.id, t);
    by.set(c, x);
  }
  const countries = [...by.values()].map((x) => ({
    code: x.code, watches: x.watches, minutes: x.minutes, titleCount: x.titles.size,
    films: [...x.titles.values()].filter((t) => t.title.media_type === 'movie').length,
    shows: [...x.titles.values()].filter((t) => t.title.media_type === 'tv').length,
    top: [...x.titles.values()].sort((a, b) => b.minutes - a.minutes).slice(0, 24),
  })).sort((a, b) => b.minutes - a.minutes);
  return { countries, unknownWatches: unknown, unknownTitles: unknownTitles.size };
}

// --------------------------------------------------------------------------- taste profile
export function computeTaste(rows) {
  const films = new Map(), shows = new Map();
  let filmMins = 0, tvMins = 0;
  const ratings = Array(11).fill(0);
  const langMins = new Map(), genreMins = new Map(), decadeFilms = new Map(), hours = Array(24).fill(0);
  for (const w of rows) {
    const t = w.title, m = w.runtime || 0;
    if (isFilm(w)) { filmMins += m; if (!films.has(t.id)) films.set(t.id, { title: t, runtime: w.runtime || 0 }); }
    else { tvMins += m; const s = shows.get(t.id) || { title: t, eps: 0, rewatches: 0, years: new Set(), mins: 0 }; s.eps++; s.mins += m; s.years.add(w.watched_on.slice(0, 4)); if (w.is_rewatch) s.rewatches++; shows.set(t.id, s); }
    if (w.rating != null) ratings[w.rating]++;
    const l = t.language || null; if (l) langMins.set(l, (langMins.get(l) || 0) + m);
    for (const g of t.genres || []) genreMins.set(g, (genreMins.get(g) || 0) + m);
    const h = hourOf(w); if (h !== null) hours[h]++;
  }
  for (const f of films.values()) { const d = decadeOf(f.title.year); if (d) decadeFilms.set(d, (decadeFilms.get(d) || 0) + 1); }
  const filmList = [...films.values()].filter((f) => f.runtime > 0);
  const avgFilm = filmList.length ? Math.round(filmList.reduce((s, f) => s + f.runtime, 0) / filmList.length) : null;
  const longest = filmList.slice().sort((a, b) => b.runtime - a.runtime)[0] || null;
  const rated = ratings.reduce((s, n) => s + n, 0);
  const avgRating = rated ? Math.round((ratings.reduce((s, n, i) => s + n * i, 0) / rated) * 10) / 10 : null;
  const highShare = rated ? Math.round(((ratings[8] + ratings[9] + ratings[10]) / rated) * 100) : null;
  const totalLang = [...langMins.values()].reduce((s, n) => s + n, 0);
  const languages = [...langMins.entries()].filter(([k]) => k !== 'xx').sort((a, b) => b[1] - a[1]).map(([code, mins]) => ({ code, name: langName(code), mins, share: totalLang ? Math.round((mins / totalLang) * 1000) / 10 : 0 }));
  const notEnglish = totalLang ? Math.round(((totalLang - (langMins.get('en') || 0) - (langMins.get('xx') || 0)) / totalLang) * 100) : null;
  const totalGenre = [...genreMins.values()].reduce((s, n) => s + n, 0);
  const genres = [...genreMins.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, mins]) => ({ name, mins, share: totalGenre ? Math.round((mins / totalGenre) * 100) : 0 }));
  const decades = [...decadeFilms.entries()].sort((a, b) => a[0] - b[0]).map(([decade, films]) => ({ decade, films }));
  const favDecade = decades.slice().sort((a, b) => b.films - a.films)[0] || null;
  const comfort = [...shows.values()].map((s) => ({ title: s.title, rewatches: s.rewatches, years: s.years.size, episodes: s.eps, score: s.rewatches * 2 + s.years.size * 10 }))
    .filter((s) => s.years > 1 || s.rewatches > 0).sort((a, b) => b.score - a.score).slice(0, 6);
  const timed = hours.reduce((s, n) => s + n, 0);
  const share = (from, to) => (timed ? hours.slice(from, to).reduce((s, n) => s + n, 0) / timed : 0);
  const night = share(0, 5) + share(22, 24);
  const daytime = share(9, 17);
  const viewer = !timed ? null : night > 0.4 ? 'night owl' : daytime > 0.4 ? 'daytime viewer' : 'evening viewer';
  const critic = avgRating == null ? null : avgRating >= 8 ? 'generous critic' : avgRating <= 6 ? 'tough critic' : 'fair-minded critic';
  const filmShare = filmMins + tvMins ? Math.round((filmMins / (filmMins + tvMins)) * 100) : 0;
  const bits = [];
  const g0 = genres[0]?.name?.toLowerCase();
  bits.push(`A${viewer ? ` ${viewer}` : ' viewer'}${g0 ? ` with a big appetite for ${g0}` : ''}`);
  if (favDecade) bits.push(`films from the ${favDecade.decade}s`);
  if (notEnglish != null && notEnglish >= 15) bits.push(`${notEnglish}% of it not in English`);
  const summary = `${bits[0]}${bits.length > 1 ? ', ' + bits.slice(1).join(' and ') : ''}${critic ? ` — and a ${critic}` : ''}.`;
  return {
    summary, viewer, critic, filmShare, tvShare: 100 - filmShare, avgFilm, longest: longest && { title: longest.title, runtime: longest.runtime },
    ratings: ratings.slice(1), rated, avgRating, highShare, languages: languages.slice(0, 12), notEnglish, genres, decades, favDecade, comfort,
    filmCount: films.size, showCount: shows.size, hours,
  };
}

// --------------------------------------------------------------------------- moods
export function computeMoods(rows) {
  const by = new Map(MOODS.map((m) => [m.k, { ...m, count: 0, titles: new Map() }]));
  let total = 0;
  for (const w of rows) {
    const m = w.mood && by.get(w.mood);
    if (!m) continue;
    total++; m.count++;
    const t = m.titles.get(w.title.id) || { title: w.title, count: 0 };
    t.count++; m.titles.set(w.title.id, t);
  }
  return { total, moods: [...by.values()].map((m) => ({ k: m.k, e: m.e, label: m.label, count: m.count, top: [...m.titles.values()].sort((a, b) => b.count - a.count).slice(0, 6) })) };
}

// --------------------------------------------------------------------------- monthly challenges
function rng(seed) {
  let h = 2166136261;
  for (const ch of seed) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const TRY_GENRES = ['Documentary', 'Animation', 'Horror', 'Western', 'Music', 'War', 'History', 'Romance', 'Fantasy', 'Science Fiction', 'Mystery', 'Family'];

/** Running totals of everything watched before a month starts. Built once and added to month by month. */
export function beforeStats() {
  return { n: 0, films: 0, months: new Set(), countries: new Set(), chinese: false, genreCount: new Map(), lastByShow: new Map(), seenShows: new Set(), loved: new Set() };
}
export function addToStats(s, w) {
  s.n++;
  s.months.add(w.watched_on.slice(0, 7));
  const c = w.title.countries?.[0]; if (c) s.countries.add(c);
  if (!s.chinese && CHINESE.has(w.title.language)) s.chinese = true;
  if (isFilm(w)) {
    s.films++;
    for (const g of w.title.genres || []) s.genreCount.set(g, (s.genreCount.get(g) || 0) + 1);
    if (w.rating >= 9) s.loved.add(w.title.id);
  } else {
    s.seenShows.add(w.title.id);
    if ((s.lastByShow.get(w.title.id) || '') < w.watched_on) s.lastByShow.set(w.title.id, w.watched_on);
  }
}

/** Challenge templates. Each builds itself from what you watched before the month starts (`st`, see beforeStats). */
function templates(st, { watchlistIds, start }) {
  const months = st.months.size || 1;
  const avgFilms = Math.round(st.films / months);
  const seenCountries = st.countries;
  const chinese = st.chinese;
  const genreCount = st.genreCount;
  const lastByShow = st.lastByShow, seenShows = st.seenShows;
  const loved = st.loved;
  const filmTarget = Math.max(4, Math.min(30, Math.round(avgFilms * 1.25)));
  const T = [];
  T.push({ id: 'films', icon: '🎬', text: `Watch ${filmTarget} films`, target: filmTarget, count: (m) => m.filter(isFilm).length });
  T.push({ id: 'old', icon: '🎞️', text: 'Watch a film made before 1980', target: 1, count: (m) => new Set(m.filter((w) => isFilm(w) && w.title.year && w.title.year < 1980).map((w) => w.title.id)).size });
  if (chinese) T.push({ id: 'hk', icon: '🥟', text: 'Watch 2 Cantonese or Chinese-language titles', target: 2, count: (m) => new Set(m.filter((w) => CHINESE.has(w.title.language)).map((w) => w.title.id)).size });
  T.push({ id: 'foreign', icon: '🗣️', text: 'Watch 3 titles not in English', target: 3, count: (m) => new Set(m.filter((w) => w.title.language && !['en', 'xx'].includes(w.title.language)).map((w) => w.title.id)).size });
  if (seenCountries.size) T.push({ id: 'newcountry', icon: '🌍', text: 'Watch something from a country you’ve never watched', target: 1, count: (m) => new Set(m.map((w) => w.title.countries?.[0]).filter((c) => c && !seenCountries.has(c))).size });
  if (watchlistIds.size) T.push({ id: 'watchlist', icon: '🔖', text: 'Finally watch 2 titles from your Watchlist', target: 2, count: (m) => new Set(m.filter((w) => watchlistIds.has(w.title.id)).map((w) => w.title.id)).size });
  T.push({ id: 'dropped', icon: '🧟', text: 'Bring back a show you haven’t watched in 6 months (3 episodes)', target: 3,
    count: (m) => m.filter((w) => { const last = lastByShow.get(w.title.id); return !isFilm(w) && last && toUTC(start) - toUTC(last) > 180 * dayMs; }).length });
  T.push({ id: 'rate', icon: '✍️', text: 'Rate 10 things you watch', target: 10, count: (m) => m.filter((w) => w.rating != null).length });
  T.push({ id: 'long', icon: '⏳', text: 'Watch a film longer than 2½ hours', target: 1, count: (m) => m.filter((w) => isFilm(w) && (w.runtime || 0) >= 150).length });
  const rare = TRY_GENRES.filter((g) => (genreCount.get(g) || 0) < Math.max(3, st.films * 0.03));
  if (rare.length) {
    const g = rare[Math.floor(rng(st.n + 'g')() * rare.length)];
    T.push({ id: 'genre', icon: '🧭', text: `Try something new: a ${g.toLowerCase()} film`, target: 1, count: (m) => m.filter((w) => isFilm(w) && (w.title.genres || []).includes(g)).length });
  }
  T.push({ id: 'mood', icon: '🎭', text: 'Log a mood on 10 watches', target: 10, count: (m) => m.filter((w) => w.mood).length });
  if (loved.size) T.push({ id: 'favourite', icon: '💖', text: 'Rewatch a film you rated 9 or 10', target: 1, count: (m) => m.filter((w) => isFilm(w) && loved.has(w.title.id)).length });
  T.push({ id: 'newshows', icon: '🌱', text: 'Start 2 shows you’ve never watched', target: 2, count: (m) => new Set(m.filter((w) => !isFilm(w) && !seenShows.has(w.title.id)).map((w) => w.title.id)).size });
  const decs = [1950, 1960, 1970, 1980, 1990];
  const dec = decs[Math.floor(rng(String(st.films) + 'd')() * decs.length)];
  T.push({ id: 'decade', icon: '📼', text: `Watch a film from the ${dec}s`, target: 1, count: (m) => m.filter((w) => isFilm(w) && decadeOf(w.title.year) === dec).length });
  T.push({ id: 'double', icon: '🍿', text: 'Have a double feature: 2 films in one day', target: 1, count: (m) => {
    const days = new Map(); m.filter(isFilm).forEach((w) => days.set(w.watched_on, (days.get(w.watched_on) || 0) + 1));
    return [...days.values()].filter((n) => n >= 2).length;
  } });
  return T;
}

const monthEnd = (ym) => { const [y, mo] = ym.split('-').map(Number); return `${ym}-${pad(new Date(Date.UTC(y, mo, 0)).getUTCDate())}`; };

/** Three challenges for a month (YYYY-MM), skipping any you swapped away. */
export function monthChallenges(rows, ym, { swapped = [], watchlistIds = new Set() } = {}) {
  const start = `${ym}-01`, end = monthEnd(ym);
  const st = beforeStats();
  for (const w of rows) if (w.watched_on < start) addToStats(st, w);
  const inMonth = rows.filter((w) => w.watched_on >= start && w.watched_on <= end).sort(chrono);
  return challengesFrom(st, inMonth, ym, { swapped, watchlistIds });
}

/**
 * Every month's challenges from `fromYm` to `toYm`, reading your history once
 * (the same results as calling monthChallenges for each month, much faster).
 */
export function allMonthChallenges(rows, fromYm, toYm, { swapsFor = () => [], watchlistIds = new Set() } = {}) {
  const sorted = [...rows].sort((a, b) => (a.watched_on < b.watched_on ? -1 : a.watched_on > b.watched_on ? 1 : 0));
  const st = beforeStats();
  const out = [];
  let i = 0;
  let [y, m] = fromYm.split('-').map(Number);
  while (`${y}-${pad(m)}` <= toYm) {
    const ym = `${y}-${pad(m)}`, start = `${ym}-01`, end = monthEnd(ym);
    while (i < sorted.length && sorted[i].watched_on < start) addToStats(st, sorted[i++]);
    let j = i; while (j < sorted.length && sorted[j].watched_on <= end) j++;
    out.push(challengesFrom(st, sorted.slice(i, j).sort(chrono), ym, { swapped: swapsFor(ym), watchlistIds }));
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

function challengesFrom(st, inMonth, ym, { swapped = [], watchlistIds = new Set() } = {}) {
  const start = `${ym}-01`, end = monthEnd(ym);
  const all = templates(st, { watchlistIds, start });
  const r = rng(ym);
  const shuffled = all.map((t) => ({ t, k: r() })).sort((a, b) => a.k - b.k).map((x) => x.t);
  const pick = shuffled.filter((t) => !swapped.includes(t.id)).slice(0, 3);
  const list = pick.map((t) => {
    const have = t.count(inMonth);
    // The day you completed it: the first day the running count reached the target.
    let doneOn = null;
    if (have >= t.target) {
      for (const d of [...new Set(inMonth.map((w) => w.watched_on))]) { if (t.count(inMonth.filter((w) => w.watched_on <= d)) >= t.target) { doneOn = d; break; } }
    }
    return { id: t.id, icon: t.icon, text: t.text, target: t.target, have: Math.min(have, t.target), done: have >= t.target, doneOn };
  });
  return { ym, start, end, challenges: list, canSwap: shuffled.length - swapped.length > 3 };
}

// --------------------------------------------------------------------------- what should I watch?
export const PICK_MOODS = [
  { k: 'any', label: 'Anything' },
  { k: 'funny', label: '😂 Funny', genres: ['Comedy', 'Animation', 'Family'] },
  { k: 'cry', label: '😭 A good cry', genres: ['Drama', 'Romance'] },
  { k: 'scary', label: '😱 Scary', genres: ['Horror', 'Thriller', 'Mystery', 'Crime'] },
  { k: 'action', label: '💥 Action', genres: ['Action', 'Adventure', 'Action & Adventure', 'War', 'Western'] },
  { k: 'mind', label: '🤯 Mind-bending', genres: ['Science Fiction', 'Sci-Fi & Fantasy', 'Fantasy', 'Mystery'] },
  { k: 'real', label: '🌍 Real life', genres: ['Documentary', 'History', 'Reality', 'News'] },
];
export function pickFilter(items, { type = 'any', time = 0, mood = 'any' } = {}) {
  const pm = PICK_MOODS.find((m) => m.k === mood);
  return items.filter((x) => {
    if (type !== 'any' && x.title.media_type !== type) return false;
    if (time && x.minutes && x.minutes > time) return false;
    if (pm?.genres && !(x.title.genres || []).some((g) => pm.genres.includes(g))) return false;
    return true;
  });
}
