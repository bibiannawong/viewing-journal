// Pure logic for "Up next to watch" (episodes behind) and the upcoming schedule.
const pad = (n) => String(n).padStart(2, '0');
export const addDays = (iso, n) => {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const after = (e, s, n) => e.season > s || (e.season === s && e.episode > n);
const byEp = (a, b) => a.season - b.season || a.episode - b.episode;

/**
 * shows: [{ title, network, episodes: [{season, episode, name, airdate, airstamp, runtime}],
 *           watches: [{season, episode, watched_on}] }]
 * Up next: shows with at least one episode logged and aired episodes after the furthest one.
 * Schedule: episodes airing from today to today + days, for every followed show.
 */
export function computeTracking(shows, { today, days = 14 }) {
  const horizon = addDays(today, days);
  const upNext = [], schedule = [];
  for (const s of shows) {
    const eps = (s.episodes || []).filter((e) => e.season > 0 && e.episode > 0).sort(byEp);
    const logged = (s.watches || []).filter((w) => w.season > 0 && w.episode != null);
    const seen = new Set(logged.map((w) => `${w.season}:${w.episode}`));
    const aired = eps.filter((e) => e.airdate && e.airdate <= today);
    if (logged.length) {
      const last = logged.reduce((a, b) => (after(b, a.season, a.episode) ? b : a));
      const remaining = aired.filter((e) => after(e, last.season, last.episode) && !seen.has(`${e.season}:${e.episode}`));
      if (remaining.length) {
        upNext.push({
          title: s.title, network: s.network || null, next: remaining[0], behind: remaining.length,
          aired: (s.earlierAired || 0) + aired.length, watched: (s.earlierAired || 0) + aired.length - remaining.length, // how far through the aired episodes you are
          last_watched_on: logged.map((w) => w.watched_on).sort().pop(),
        });
      }
    }
    for (const e of eps) {
      if (e.airdate && e.airdate >= today && e.airdate <= horizon) {
        schedule.push({ title: s.title, network: s.network || null, ...e, watched: seen.has(`${e.season}:${e.episode}`) });
      }
    }
  }
  upNext.sort((a, b) => (a.last_watched_on < b.last_watched_on ? 1 : a.last_watched_on > b.last_watched_on ? -1 : b.behind - a.behind));
  schedule.sort((a, b) => (a.airstamp || a.airdate + 'T99') < (b.airstamp || b.airdate + 'T99') ? -1 : 1);
  return { upNext, schedule };
}

/** "At a glance": minutes per day for the last `days` days, plus totals. */
export function computeGlance(rows, { today, days }) {
  const start = addDays(today, -(days - 1));
  const inRange = rows.filter((w) => w.watched_on >= start && w.watched_on <= today);
  const perDay = Array.from({ length: days }, (_, i) => {
    const date = addDays(start, i);
    const d = inRange.filter((w) => w.watched_on === date);
    const names = new Map();
    for (const w of d) {
      const n = names.get(w.title.id) || { name: w.title.name, media_type: w.title.media_type, episodes: 0 };
      if (w.title.media_type === 'tv') n.episodes++;
      names.set(w.title.id, n);
    }
    return {
      date, count: d.length, minutes: d.reduce((s, w) => s + (w.runtime || 0), 0),
      episodes: d.filter((w) => w.title.media_type === 'tv').length, movies: d.filter((w) => w.title.media_type === 'movie').length,
      titles: [...names.values()].slice(0, 6),
    };
  });
  return {
    days, start, end: today, perDay,
    minutes: inRange.reduce((s, w) => s + (w.runtime || 0), 0),
    episodes: inRange.filter((w) => w.title.media_type === 'tv').length,
    movies: inRange.filter((w) => w.title.media_type === 'movie').length,
  };
}
