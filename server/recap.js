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
export function featuredPeople(credits = []) {
  const out = new Map();
  for (const c of credits || []) {
    if (!c?.name) continue;
    const lead = c.role === 'cast' && (c.order ?? 99) < 8;
    if (!lead && !['director', 'writer', 'creator'].includes(c.role)) continue;
    const id = c.key || `name:${c.name.toLowerCase()}`;
    const cur = out.get(id) || { key: c.key || null, name: c.name, photo: c.photo || null, roles: new Set() };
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

export function computeRecap(all, opts) {
  const range = periodRange(opts, all.map((w) => w.watched_on));
  const inRange = (r) => (w) => r.start && w.watched_on >= r.start && w.watched_on <= r.end;
  const ws = range.period === 'all' ? all : all.filter(inRange(range));
  const totals = summarize(ws);

  const genres = new Map(), titles = new Map(), people = new Map();
  for (const w of ws) {
    for (const g of w.title.genres || []) {
      const e = tally(genres, g, () => ({ name: g, count: 0, minutes: 0 }));
      e.count++; e.minutes += w.runtime || 0;
    }
    const t = tally(titles, w.title.id, () => ({ ...titleCard(w.title), count: 0, minutes: 0, ratings: [] }));
    t.count++; t.minutes += w.runtime || 0;
    if (w.rating) t.ratings.push(w.rating);
    for (const [id, p] of featuredPeople(w.title.credits)) {
      const e = tally(people, id, () => ({ key: p.key, name: p.name, photo: p.photo, roles: new Set(), count: 0, minutes: 0, titles: new Set() }));
      e.count++; e.minutes += w.runtime || 0; e.titles.add(w.title.id);
      p.roles.forEach((r) => e.roles.add(r));
      if (!e.photo && p.photo) e.photo = p.photo;
    }
  }
  const titleList = [...titles.values()].map(({ ratings, ...t }) => ({
    ...t, rating: ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null,
  }));

  const recap = {
    range,
    totals,
    topGenres: [...genres.values()].sort((a, b) => b.count - a.count || b.minutes - a.minutes).slice(0, 8),
    highestRated: titleList.filter((t) => t.rating).sort((a, b) => b.rating - a.rating || b.count - a.count).slice(0, 8),
    mostWatched: [...titleList].sort((a, b) => b.count - a.count || b.minutes - a.minutes).slice(0, 8),
    topPeople: [...people.values()]
      .map((p) => ({ ...p, roles: [...p.roles], titles: p.titles.size }))
      .sort((a, b) => b.count - a.count || b.titles - a.titles || b.minutes - a.minutes)
      .slice(0, 10),
    streak: longestStreak(ws.map((w) => w.watched_on)),
  };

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
