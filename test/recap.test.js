import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRecap, longestStreak } from '../server/recap.js';

const T = {
  dune: { id: 'd', name: 'Dune', media_type: 'movie', genres: ['Science Fiction', 'Adventure'], credits: [{ key: 'tmdb:1', name: 'Denis Villeneuve', role: 'director' }, { key: 'tmdb:2', name: 'Rebecca Ferguson', role: 'cast', order: 1 }] },
  arrival: { id: 'a', name: 'Arrival', media_type: 'movie', genres: ['Drama', 'Science Fiction'], credits: [{ key: 'tmdb:1', name: 'Denis Villeneuve', role: 'director' }, { key: 'tmdb:3', name: 'Amy Adams', role: 'cast', order: 0 }, { key: 'tmdb:9', name: 'Extra', role: 'cast', order: 40 }] },
  sev: { id: 's', name: 'Severance', media_type: 'tv', genres: ['Drama'], credits: [{ key: 'tmdb:4', name: 'Adam Scott', role: 'cast', order: 0 }] },
};
const w = (title, watched_on, runtime, rating = null, is_rewatch = false) => ({ title, watched_on, runtime, rating, is_rewatch });

const data = [
  w(T.dune, '2026-10-30', 155, 8),
  w(T.dune, '2026-11-01', 155, 9, true),
  w(T.sev, '2026-11-02', 57, 9),
  w(T.sev, '2026-11-03', 53),
  w(T.sev, '2026-11-03', 50, 7),
  w(T.arrival, '2026-11-10', 116, 10),
  w(T.sev, '2026-11-30', 40),
  w(T.arrival, '2025-11-10', 116, 6),
];

test('longest streak counts consecutive days only once per day', () => {
  assert.deepEqual(longestStreak(['2026-11-03', '2026-11-01', '2026-11-02', '2026-11-02', '2026-11-05']), { days: 3, start: '2026-11-01', end: '2026-11-03' });
  assert.equal(longestStreak(['2026-12-31', '2027-01-01']).days, 2, 'across a year boundary');
  assert.equal(longestStreak([]).days, 0);
});

test('monthly recap totals, rankings, calendar and comparison', () => {
  const r = computeRecap(data, { period: 'month', year: 2026, month: 11 });
  assert.equal(r.range.label, 'November 2026');
  assert.deepEqual(r.totals, { minutes: 155 + 57 + 53 + 50 + 116 + 40, watches: 6, movies: 2, episodes: 4, rewatches: 1, activeDays: 5, longestStreak: 3, titles: 3, avgRating: 8.8 });
  assert.equal(r.calendar.length, 30);
  assert.deepEqual(r.calendar[2], { date: '2026-11-03', count: 2, minutes: 103 });
  assert.equal(r.topGenres[0].name, 'Drama'); // 4 Severance + 1 Arrival
  assert.equal(r.topGenres[0].count, 5);
  assert.equal(r.highestRated[0].name, 'Arrival');
  assert.equal(r.highestRated[0].rating, 10);
  assert.equal(r.highestRated.find((t) => t.name === 'Severance').rating, 8, 'average of rated watches');
  assert.equal(r.mostWatched[0].name, 'Severance');
  assert.equal(r.mostWatched[0].count, 4);
  assert.equal(r.topPeople[0].name, 'Adam Scott');
  const denis = r.topPeople.find((p) => p.name === 'Denis Villeneuve');
  assert.equal(denis.count, 2);
  assert.equal(denis.titles, 2);
  assert.ok(!r.topPeople.some((p) => p.name === 'Extra'), 'deep-billed cast are not counted');
  // October: one Dune watch.
  assert.equal(r.previous.range.label, 'October 2026');
  assert.equal(r.previous.totals.watches, 1);
  assert.deepEqual(r.previous.delta.watches, { diff: 5, pct: 500 });
  assert.deepEqual(r.previous.delta.minutes, { diff: 471 - 155, pct: Math.round(((471 - 155) / 155) * 100) });
});

test('January compares with the previous December', () => {
  const r = computeRecap([w(T.dune, '2025-12-31', 100), w(T.dune, '2026-01-01', 100)], { period: 'month', year: 2026, month: 1 });
  assert.equal(r.previous.range.label, 'December 2025');
  assert.equal(r.previous.totals.watches, 1);
  assert.equal(r.totals.longestStreak, 1, 'streak is counted inside the period');
});

test('yearly and all-time recaps', () => {
  const y = computeRecap(data, { period: 'year', year: 2026 });
  assert.equal(y.totals.watches, 7);
  assert.equal(y.breakdown.length, 12);
  assert.equal(y.breakdown[9].count, 1);
  assert.equal(y.breakdown[10].count, 6);
  assert.equal(y.previous.totals.watches, 1);
  assert.equal(y.previous.delta.watches.pct, 600);
  const all = computeRecap(data, { period: 'all' });
  assert.equal(all.totals.watches, 8);
  assert.equal(all.range.start, '2025-11-10');
  assert.deepEqual(all.breakdown.map((b) => [b.label, b.count]), [['2025', 1], ['2026', 7]]);
  assert.equal(all.previous, undefined);
  const empty = computeRecap([], { period: 'all' });
  assert.equal(empty.totals.watches, 0);
  assert.deepEqual(empty.breakdown, []);
});
