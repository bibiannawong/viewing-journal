// Reads Trakt JSON exports (history, ratings, watchlist, watched summaries — one file or many,
// official export or third-party exporters) and turns them into Viewing Journal rows.
// Pure: no DOM or network, so it runs in the browser and in tests.

const pad = (n) => String(n).padStart(2, '0');

/** Local date and time (in `timeZone`) of an ISO timestamp. */
export function localParts(iso, timeZone) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const f = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** Every object inside a JSON value (arrays and nested objects), depth-first. */
function* objects(v, depth = 0) {
  if (depth > 6 || v == null || typeof v !== 'object') return;
  if (Array.isArray(v)) { for (const x of v) yield* objects(x, depth + 1); return; }
  yield v;
  for (const k of Object.keys(v)) if (v[k] && typeof v[k] === 'object' && !['movie', 'show', 'episode', 'ids', 'season'].includes(k)) yield* objects(v[k], depth + 1);
}

const tmdbOf = (x) => (x?.ids?.tmdb ? String(x.ids.tmdb) : null);
const titleTarget = (kind, x) => {
  const id = tmdbOf(x);
  if (id) return { ref: `tmdb:${kind}:${id}`, snapshot: { name: x.title || 'Untitled', year: x.year || null, media_type: kind } };
  return { manual: { name: x?.title || 'Untitled', media_type: kind, year: x?.year || null }, unmatched: true };
};
const keyOf = (t, s, e) => `${t.ref || `manual:${t.manual.media_type}:${t.manual.name}:${t.manual.year ?? ''}`}|${s ?? ''}|${e ?? ''}`;

export function parseTrakt(files, { timeZone = 'Europe/London' } = {}) {
  const history = [], watchedSummary = [], ratings = new Map(), watchlist = new Map();
  const counts = { files: 0, history: 0, summary: 0, ratings: 0, watchlist: 0, skipped: 0 };
  for (const data of files) {
    counts.files++;
    for (const o of objects(data)) {
      // History entries: { watched_at, type: movie|episode, movie | episode+show }
      if (o.watched_at && (o.movie || (o.episode && o.show))) { history.push(o); continue; }
      // Ratings: { rated_at, rating, type, movie | show | episode+show | season }
      if (o.rated_at && typeof o.rating === 'number') {
        const t = o.type || (o.episode ? 'episode' : o.movie ? 'movie' : o.show ? 'show' : null);
        if (t === 'movie' && o.movie) ratings.set(keyOf(titleTarget('movie', o.movie)), o.rating);
        else if (t === 'episode' && o.episode && o.show) ratings.set(keyOf(titleTarget('tv', o.show), o.episode.season, o.episode.number), o.rating);
        else if (t === 'show' && o.show) ratings.set(keyOf(titleTarget('tv', o.show)) + '|show', o.rating);
        counts.ratings++;
        continue;
      }
      // Watchlist: { listed_at, type: movie|show, movie | show }
      if (o.listed_at && (o.movie || o.show) && !o.episode) {
        const t = o.movie ? titleTarget('movie', o.movie) : titleTarget('tv', o.show);
        watchlist.set(t.ref || keyOf(t), { ...t, listed_at: o.listed_at });
        continue;
      }
      // Watched summaries: { plays, last_watched_at, movie } or { show, seasons: [{ number, episodes: [{ number, plays, last_watched_at }] }] }
      if (o.last_watched_at && (o.movie || o.show) && 'plays' in o) watchedSummary.push(o);
    }
  }

  const rows = [];
  const add = (target, iso, extra) => {
    const at = localParts(iso, timeZone);
    if (!at) { counts.skipped++; return; }
    rows.push({ ...target, watched_on: at.date, watched_time: at.time, ...extra });
  };
  if (history.length) {
    for (const h of history) {
      if (h.movie) add(titleTarget('movie', h.movie), h.watched_at, {});
      else if (h.episode?.season != null && h.episode?.number != null) {
        add(titleTarget('tv', h.show), h.watched_at, { season: h.episode.season, episode: h.episode.number, episode_name: h.episode.title || null });
      } else counts.skipped++;
    }
    counts.history = rows.length;
  } else {
    // Only summaries available: one watch per title/episode at its last watched time.
    for (const w of watchedSummary) {
      if (w.movie) add(titleTarget('movie', w.movie), w.last_watched_at, {});
      else for (const s of w.seasons || []) for (const e of s.episodes || []) {
        add(titleTarget('tv', w.show), e.last_watched_at || w.last_watched_at, { season: s.number, episode: e.number });
      }
    }
    counts.summary = rows.length;
  }

  // Ratings belong to a title or episode on Trakt; put each on the latest watch of it.
  rows.sort((a, b) => (a.watched_on + a.watched_time < b.watched_on + b.watched_time ? -1 : 1));
  const latest = new Map();
  rows.forEach((r, i) => latest.set(keyOf(r, r.season, r.episode), i));
  let ratingsApplied = 0;
  for (const [k, i] of latest) if (ratings.has(k)) { rows[i].rating = ratings.get(k); ratingsApplied++; }

  const titles = new Set(rows.map((r) => keyOf(r)));
  const unmatched = new Set(rows.filter((r) => r.unmatched).map((r) => keyOf(r)));
  return {
    rows: rows.map(({ unmatched: _u, ...r }) => r),
    watchlist: [...watchlist.values()].map(({ unmatched: _u, listed_at, ...t }) => t),
    summary: {
      ...counts,
      watches: rows.length,
      movies: rows.filter((r) => (r.ref || '').includes(':movie:') || r.manual?.media_type === 'movie').length,
      episodes: rows.filter((r) => r.season != null).length,
      titles: titles.size,
      unmatchedTitles: unmatched.size,
      ratingsApplied,
      watchlist: watchlist.size,
      from: rows[0]?.watched_on || null,
      to: rows[rows.length - 1]?.watched_on || null,
      usedSummaries: !history.length && rows.length > 0,
    },
  };
}
