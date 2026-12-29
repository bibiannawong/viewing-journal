// Pure recap calculations. Input watches carry an effective runtime and their title.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');
const dayMs = 86400000;
const toUTC = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const fromUTC = (t) => new Date(t).toISOString().slice(0, 10);
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-based

export function periodRange({ period, year, month }, allDates = []) {
  if (period === 'month') {
    return { period, year, month, start: `${year}-${pad(month)}-01`, end: `${year}-${pad(month)}-${pad(lastDay(year, month))}`, label: `${MONTHS[month - 1]} ${year}` };
  }
  if (period === 'year') return { period, year, start: `${year}-01-01`, end: `${year}-12-31`, label: String(year) };
  const sorted = [...allDates].sort();
  return { period: 'all', start: sorted[0] || null, end: sorted[sorted.length - 1] || null, label: 'All time' };
}

export function previousRange(r) {
  if (r.period === 'month') {
    const y = r.month === 1 ? r.year - 1 : r.year;
    const m = r.month === 1 ? 12 : r.month - 1;
    return periodRange({ period: 'month', year: y, month: m });
  }
  if (r.period === 'year') return periodRange({ period: 'year', year: r.year - 1 });
  return null;
}

export function longestStreak(dates) {
  const days = [...new Set(dates)].map(toUTC).sort((a, b) => a - b);
  let best = 0, run = 0, prev = null, bestEnd = null;
  for (const d of days) {
    run = prev !== null && d - prev === dayMs ? run + 1 : 1;
    if (run > best) { best = run; bestEnd = d; }
    prev = d;
  }
  return { days: best, start: best ? fromUTC(bestEnd - (best - 1) * dayMs) : null, end: best ? fromUTC(bestEnd) : null };
}

/** People who count towards "most-watched people": top-billed cast plus directors, writers, creators. */
export function featuredPeople(credits = [], mediaType = 'movie') {
  const out = new Map();
  // TV: episode directors and writers change every week, so only the show's creators count.
  const crew = mediaType === 'tv' ? ['creator'] : ['director', 'writer', 'creator'];
  for (const c of credits || []) {
    if (!c?.name) continue;
    const lead = c.role === 'cast' && (c.order ?? 99) < 8;
    if (!lead && !crew.includes(c.role)) continue;
    const id = c.key || `name:${c.name.toLowerCase()}`;
    const cur = out.get(id) || { key: c.key || null, name: c.name, photo: c.photo || null, gender: c.gender || null, roles: new Set() };
    cur.roles.add(c.role);
    out.set(id, cur);
  }
  return [...out.entries()];
}

export function summarize(ws) {
  const minutes = ws.reduce((s, w) => s + (w.runtime || 0), 0);
  const rated = ws.filter((w) => w.rating);
  const dates = ws.map((w) => w.watched_on);
  return {
    minutes,
    watches: ws.length,
    movies: ws.filter((w) => w.title.media_type === 'movie').length,
    episodes: ws.filter((w) => w.title.media_type === 'tv').length,
    rewatches: ws.filter((w) => w.is_rewatch).length,
    activeDays: new Set(dates).size,
    longestStreak: longestStreak(dates).days,
    titles: new Set(ws.map((w) => w.title.id)).size,
    avgRating: rated.length ? Math.round((rated.reduce((s, w) => s + w.rating, 0) / rated.length) * 10) / 10 : null,
  };
}

const tally = (map, key, init) => { if (!map.has(key)) map.set(key, init()); return map.get(key); };
const titleCard = (t) => ({ id: t.id, name: t.name, media_type: t.media_type, poster_url: t.poster_url || null, year: t.year || null });
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** A film counts once; a TV show counts once per season watched (not per episode). */
const unitOf = (w) => (w.title.media_type === 'tv' ? `s:${w.title.id}:${w.season ?? 0}` : `m:${w.title.id}`);
const categoryOf = (p) => {
  const cats = [];
  if (p.roles.has('cast')) cats.push(p.gender === 'female' ? 'actresses' : 'actors');
  if (p.roles.has('director')) cats.push('directors');
  if (p.roles.has('writer') || p.roles.has('creator')) cats.push('writers');
  return cats;
};

export function computeRecap(all, opts) {
  const range = periodRange(opts, all.map((w) => w.watched_on));
  const inRange = (r) => (w) => r.start && w.watched_on >= r.start && w.watched_on <= r.end;
  const ws = range.period === 'all' ? all : all.filter(inRange(range));
  const totals = summarize(ws);

  const genres = new Map(), titles = new Map(), people = new Map();
  for (const w of ws) {
    const unit = unitOf(w);
    for (const g of w.title.genres || []) {
      const e = tally(genres, g, () => ({ name: g, units: new Set(), minutes: 0 }));
      e.units.add(unit); e.minutes += w.runtime || 0;
    }
    const t = tally(titles, w.title.id, () => ({ ...titleCard(w.title), count: 0, minutes: 0, ratings: [], seasons: new Set() }));
    t.count++; t.minutes += w.runtime || 0;
    if (w.title.media_type === 'tv') t.seasons.add(w.season ?? 0);
    if (w.rating) t.ratings.push(w.rating);
    for (const [id, p] of featuredPeople(w.title.credits, w.title.media_type)) {
      const e = tally(people, id, () => ({ key: p.key, name: p.name, photo: p.photo, gender: null, roles: new Set(), units: new Set(), minutes: 0, titles: new Set(), cats: {} }));
      e.units.add(unit); e.minutes += w.runtime || 0; e.titles.add(w.title.id);
      p.roles.forEach((r) => e.roles.add(r));
      if (!e.photo && p.photo) e.photo = p.photo;
      if (!e.gender && p.gender) e.gender = p.gender;
      // Count this title only under the jobs the person did on it.
      for (const cat of categoryOf({ roles: p.roles, gender: p.gender || e.gender })) {
        const c = e.cats[cat] || (e.cats[cat] = { films: new Set(), seasons: new Set(), minutes: 0, works: new Map() });
        (w.title.media_type === 'tv' ? c.seasons : c.films).add(unit);
        c.minutes += w.runtime || 0;
        const wk = c.works.get(w.title.id) || { ...titleCard(w.title), seasons: new Set(), last: '' };
        if (w.title.media_type === 'tv' && w.season != null) wk.seasons.add(w.season);
        if (w.watched_on > wk.last) wk.last = w.watched_on;
        c.works.set(w.title.id, wk);
      }
    }
  }
  const titleList = [...titles.values()].map(({ ratings, seasons, ...t }) => ({
    ...t, seasons: seasons.size,
    rating: ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null,
  }));
  const personList = [...people.values()].map((p) => ({
    key: p.key, name: p.name, photo: p.photo, gender: p.gender, roles: [...p.roles],
    count: p.units.size, titles: p.titles.size, minutes: p.minutes, cats: p.cats,
  })).sort((a, b) => b.count - a.count || b.minutes - a.minutes);
  const top = (cat) => personList.filter((p) => p.cats[cat])
    .map(({ cats, ...p }) => ({ ...p, count: cats[cat].films.size + cats[cat].seasons.size, films: cats[cat].films.size, seasons: cats[cat].seasons.size, minutes: cats[cat].minutes,
      works: [...cats[cat].works.values()].sort((a, b) => (a.last < b.last ? 1 : -1)).slice(0, 30).map(({ seasons, ...x }) => ({ ...x, seasons: [...seasons].sort((a, b) => a - b) })) }))
    .sort((a, b) => b.count - a.count || b.minutes - a.minutes).slice(0, 10);

  // When you watch: day of week (all watches) and hour of day (watches with a time).
  const byWeekday = WEEKDAYS.map((name) => ({ name, count: 0, minutes: 0 }));
  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: 0, minutes: 0 }));
  let timed = 0;
  for (const w of ws) {
    const d = new Date(w.watched_on + 'T12:00:00Z').getUTCDay();
    const wd = byWeekday[(d + 6) % 7];
    wd.count++; wd.minutes += w.runtime || 0;
    if (w.watched_time && !w.time_estimated && /^\d{2}:\d{2}/.test(w.watched_time)) {
      const hr = byHour[+w.watched_time.slice(0, 2)];
      hr.count++; hr.minutes += w.runtime || 0; timed++;
    }
  }
  const peak = (arr) => arr.reduce((a, b) => (b.count > a.count ? b : a), arr[0]);

  const recap = {
    range,
    totals,
    topGenres: [...genres.values()].map(({ units, ...g }) => ({ ...g, count: units.size }))
      .sort((a, b) => b.count - a.count || b.minutes - a.minutes).slice(0, 8),
    highestRated: titleList.filter((t) => t.rating).sort((a, b) => b.rating - a.rating || b.count - a.count).slice(0, 8),
    mostWatched: [...titleList].sort((a, b) => b.minutes - a.minutes || b.count - a.count).slice(0, 8),
    topPeople: personList.slice(0, 10).map(({ cats, ...p }) => p),
    people: { actors: top('actors'), actresses: top('actresses'), directors: top('directors'), writers: top('writers') },
    when: {
      byWeekday, byHour, timed, total: ws.length,
      busiestDay: ws.length ? peak(byWeekday).name : null,
      busiestHour: timed ? peak(byHour).hour : null,
    },
    streak: longestStreak(ws.map((w) => w.watched_on)),
    firstWatch: null, lastWatch: null,
  };
  if (ws.length) {
    const sorted = [...ws].sort((a, b) => (a.watched_on + (a.watched_time || '')).localeCompare(b.watched_on + (b.watched_time || '')));
    const pick = (w) => ({ ...titleCard(w.title), watched_on: w.watched_on, season: w.season ?? null, episode: w.episode ?? null });
    recap.firstWatch = pick(sorted[0]);
    recap.lastWatch = pick(sorted[sorted.length - 1]);
  }

  if (range.period === 'month') {
    const days = lastDay(range.year, range.month);
    recap.calendar = Array.from({ length: days }, (_, i) => {
      const date = `${range.year}-${pad(range.month)}-${pad(i + 1)}`;
      const day = ws.filter((w) => w.watched_on === date);
      return { date, count: day.length, minutes: day.reduce((s, w) => s + (w.runtime || 0), 0) };
    });
  } else if (range.period === 'year') {
    recap.breakdown = MONTHS.map((name, i) => {
      const m = ws.filter((w) => +w.watched_on.slice(5, 7) === i + 1);
      return { label: name.slice(0, 3), count: m.length, minutes: m.reduce((s, w) => s + (w.runtime || 0), 0) };
    });
  } else if (range.start) {
    const y0 = +range.start.slice(0, 4), y1 = +range.end.slice(0, 4);
    recap.breakdown = Array.from({ length: y1 - y0 + 1 }, (_, i) => {
      const y = String(y0 + i);
      const m = ws.filter((w) => w.watched_on.startsWith(y));
      return { label: y, count: m.length, minutes: m.reduce((s, w) => s + (w.runtime || 0), 0) };
    });
  } else {
    recap.breakdown = [];
  }

  if (range.period === 'year') recap.extra = yearExtras(all, ws, range);

  const prev = previousRange(range);
  if (prev) {
    const p = summarize(all.filter(inRange(prev)));
    const delta = {};
    for (const k of ['minutes', 'watches', 'movies', 'episodes', 'rewatches', 'activeDays', 'longestStreak']) {
      delta[k] = { diff: totals[k] - p[k], pct: p[k] ? Math.round(((totals[k] - p[k]) / p[k]) * 100) : null };
    }
    recap.previous = { range: prev, totals: p, delta };
  }
  return recap;
}


// --------------------------------------------------------------------------- the fuller yearly wrap
const LANGS = { en: 'English', cn: 'Cantonese', zh: 'Mandarin', ko: 'Korean', ja: 'Japanese', fr: 'French', es: 'Spanish', de: 'German', it: 'Italian', hi: 'Hindi', th: 'Thai', pt: 'Portuguese', sv: 'Swedish', da: 'Danish', no: 'Norwegian', ru: 'Russian', tr: 'Turkish', id: 'Indonesian', tl: 'Tagalog', ta: 'Tamil', te: 'Telugu', pl: 'Polish', nl: 'Dutch', fa: 'Persian', ar: 'Arabic', he: 'Hebrew', fi: 'Finnish', is: 'Icelandic', ml: 'Malayalam', vi: 'Vietnamese', ms: 'Malay' };
export const langName = (c) => LANGS[c] || (c ? c.toUpperCase() : 'Unknown');

/** Extra sections for a year: top 10s, ratings, records, discoveries, the world, decades, moods and milestones. */
export function yearExtras(all, ws, range) {
  const isFilm = (w) => w.title.media_type === 'movie';
  // Top 10 films (by times watched) and shows (by episodes), with your average rating.
  const byTitle = new Map();
  for (const w of ws) {
    const t = tally(byTitle, w.title.id, () => ({ ...titleCard(w.title), count: 0, minutes: 0, ratings: [], seasons: new Set(), days: new Set() }));
    t.count++; t.minutes += w.runtime || 0; t.days.add(w.watched_on);
    if (w.rating) t.ratings.push(w.rating);
    if (!isFilm(w)) t.seasons.add(w.season ?? 0);
  }
  const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
  const list = [...byTitle.values()].map(({ ratings, seasons, days, ...t }) => ({ ...t, rating: avg(ratings), seasons: seasons.size, days: days.size }));
  const topFilms = list.filter((t) => t.media_type === 'movie').sort((a, b) => b.count - a.count || (b.rating || 0) - (a.rating || 0) || b.minutes - a.minutes).slice(0, 10);
  const topShows = list.filter((t) => t.media_type === 'tv').sort((a, b) => b.count - a.count || b.minutes - a.minutes).slice(0, 10);

  // Films vs TV time.
  const filmMinutes = ws.filter(isFilm).reduce((n, w) => n + (w.runtime || 0), 0);
  const tvMinutes = ws.filter((w) => !isFilm(w)).reduce((n, w) => n + (w.runtime || 0), 0);

  // How you rated.
  const ratingDist = Array.from({ length: 10 }, (_, i) => ({ score: i + 1, count: ws.filter((w) => w.rating === i + 1).length }));
  const ratedCount = ws.filter((w) => w.rating).length;

  // Records.
  const byDay = new Map();
  for (const w of ws) { const d = tally(byDay, w.watched_on, () => ({ date: w.watched_on, count: 0, minutes: 0, titles: new Map() })); d.count++; d.minutes += w.runtime || 0; d.titles.set(w.title.id, titleCard(w.title)); }
  const bigDay = [...byDay.values()].sort((a, b) => b.minutes - a.minutes || b.count - a.count)[0] || null;
  const binge = new Map();
  for (const w of ws) if (!isFilm(w)) { const k = `${w.title.id}|${w.watched_on}`; const b = tally(binge, k, () => ({ ...titleCard(w.title), date: w.watched_on, count: 0, minutes: 0 })); b.count++; b.minutes += w.runtime || 0; }
  const bingeTop = [...binge.values()].sort((a, b) => b.count - a.count || b.minutes - a.minutes)[0] || null;
  const films = ws.filter(isFilm);
  const longestFilm = films.reduce((a, w) => ((w.runtime || 0) > (a?.runtime || 0) ? { ...titleCard(w.title), runtime: w.runtime, watched_on: w.watched_on } : a), null);
  const oldestFilm = films.filter((w) => w.title.year).reduce((a, w) => (!a || w.title.year < a.year ? { ...titleCard(w.title), watched_on: w.watched_on } : a), null);
  const lateNight = ws.filter((w) => w.watched_time && !w.time_estimated && /^0[0-4]:/.test(w.watched_time)).length;

  // New to you this year vs. ones you came back to.
  const firstEver = new Map();
  for (const w of all) if (!firstEver.has(w.title.id) || w.watched_on < firstEver.get(w.title.id)) firstEver.set(w.title.id, w.watched_on);
  const newIds = new Set([...byTitle.keys()].filter((id) => firstEver.get(id) >= range.start));
  const discoveries = list.filter((t) => newIds.has(t.id));
  const bestNew = discoveries.filter((t) => t.rating).sort((a, b) => b.rating - a.rating || b.count - a.count).slice(0, 6);
  const rewatches = ws.filter((w) => w.is_rewatch).length;

  // Around the world (distinct titles), and the decades they were made in.
  const titlesSeen = [...new Map(ws.map((w) => [w.title.id, w.title])).values()];
  const countBy = (arr, key) => { const m = new Map(); for (const x of arr) { const k = key(x); if (k) m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n); };
  const languages = countBy(titlesSeen, (t) => t.language).map((x) => ({ ...x, name: langName(x.k) }));
  const countries = countBy(titlesSeen, (t) => t.countries?.[0]);
  const decades = countBy(titlesSeen, (t) => (t.year ? `${Math.floor(t.year / 10) * 10}s` : null)).sort((a, b) => (a.k < b.k ? -1 : 1));

  // Moods you logged.
  const moods = countBy(ws, (w) => w.mood);

  // Milestones: round-numbered watches reached this year (your 1,000th, 5,000th…).
  const sortedAll = [...all].sort((a, b) => (a.watched_on + (a.watched_time || '')).localeCompare(b.watched_on + (b.watched_time || '')));
  const milestones = [];
  sortedAll.forEach((w, i) => {
    const n = i + 1;
    if (w.watched_on < range.start || w.watched_on > range.end) return;
    if (n === 1 || n === 100 || n === 500 || n % 1000 === 0) milestones.push({ n, ...titleCard(w.title), watched_on: w.watched_on, season: w.season ?? null, episode: w.episode ?? null });
  });

  return {
    topFilms, topShows, filmMinutes, tvMinutes, ratingDist, ratedCount,
    records: { bigDay: bigDay && { date: bigDay.date, count: bigDay.count, minutes: bigDay.minutes, titles: [...bigDay.titles.values()].slice(0, 4) }, binge: bingeTop, longestFilm, oldestFilm, lateNight },
    discoveries: { count: discoveries.length, films: discoveries.filter((t) => t.media_type === 'movie').length, shows: discoveries.filter((t) => t.media_type === 'tv').length, best: bestNew },
    rewatches, languages: languages.slice(0, 8), languageCount: languages.length, countries: countries.slice(0, 8), countryCount: countries.length, decades, moods: moods.slice(0, 6),
    milestones: milestones.slice(-6),
  };
}
