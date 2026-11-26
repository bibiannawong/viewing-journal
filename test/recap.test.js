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
  assert.equal(r.topGenres[0].name, 'Drama', 'Severance counts once (one season) + Arrival');
  assert.equal(r.topGenres[0].count, 2);
  assert.equal(r.highestRated[0].name, 'Arrival');
  assert.equal(r.highestRated[0].rating, 10);
  assert.equal(r.highestRated.find((t) => t.name === 'Severance').rating, 8, 'average of rated watches');
  assert.equal(r.mostWatched[0].name, 'Severance', 'most time spent');
  assert.equal(r.mostWatched[0].count, 4);
  const denis = r.topPeople.find((p) => p.name === 'Denis Villeneuve');
  assert.equal(r.topPeople[0].name, 'Denis Villeneuve', 'two films beat one TV season');
  assert.equal(denis.count, 2);
  assert.equal(r.topPeople.find((p) => p.name === 'Adam Scott').count, 1, 'four episodes of one season count once');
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

test('people split into actors, actresses, directors and writers; TV counts per season', () => {
  const show = { id: 'b', name: 'The Bear', media_type: 'tv', genres: ['Comedy'], credits: [
    { key: 'p1', name: 'Jeremy Allen White', role: 'cast', order: 0, gender: 'male' },
    { key: 'p2', name: 'Ayo Edebiri', role: 'cast', order: 1, gender: 'female' },
    { key: 'p3', name: 'Christopher Storer', role: 'creator' }, { key: 'p9', name: 'Episode Director', role: 'director' }, { key: 'p8', name: 'Staff Writer', role: 'writer' }] };
  const film = { id: 'f', name: 'Bottoms', media_type: 'movie', genres: ['Comedy'], credits: [
    { key: 'p2', name: 'Ayo Edebiri', role: 'cast', order: 1, gender: 'female' },
    { key: 'p4', name: 'Emma Seligman', role: 'director' }, { key: 'p4', name: 'Emma Seligman', role: 'writer' }, { key: 'p1', name: 'Jeremy Allen White', role: 'director' }] };
  const rows = [];
  for (let s = 1; s <= 2; s++) for (let e = 1; e <= 10; e++) rows.push({ title: show, season: s, episode: e, watched_on: '2026-03-0' + ((e % 9) + 1), runtime: 30 });
  rows.push({ title: film, watched_on: '2026-03-05', runtime: 90 }, { title: film, watched_on: '2026-03-06', runtime: 90, is_rewatch: true });
  const r = computeRecap(rows, { period: 'all' });
  assert.deepEqual(r.people.actresses.map((p) => [p.name, p.count, p.seasons, p.films]), [['Ayo Edebiri', 3, 2, 1]], '2 seasons + 1 film (rewatch counts once)');
  assert.deepEqual(r.people.actors.map((p) => [p.name, p.count]), [['Jeremy Allen White', 2]], 'acting only: two seasons');
  assert.deepEqual(r.people.directors.map((p) => [p.name, p.count]).sort(), [['Emma Seligman', 1], ['Jeremy Allen White', 1]], 'directing counts only the film he directed; TV episode directors are left out');
  assert.deepEqual(r.people.writers.map((p) => p.name).sort(), ['Christopher Storer', 'Emma Seligman'], 'creators count as writers');
  assert.equal(r.topGenres[0].count, 3, 'Comedy: two seasons and one film');
});

test('when you watch: day of week and hour of day', () => {
  const t = { id: 'x', name: 'X', media_type: 'movie', genres: [], credits: [] };
  const rows = [
    { title: t, watched_on: '2026-11-27', watched_time: '21:15', runtime: 100 }, // Friday
    { title: t, watched_on: '2026-11-20', watched_time: '21:45', runtime: 100 }, // Friday
    { title: t, watched_on: '2026-11-22', watched_time: '14:00', runtime: 100 }, // Sunday
    { title: t, watched_on: '2026-11-23', runtime: 100 },                         // Monday, no time
  ];
  const r = computeRecap(rows, { period: 'all' });
  assert.equal(r.when.busiestDay, 'Friday');
  assert.equal(r.when.busiestHour, 21);
  assert.deepEqual([r.when.timed, r.when.total], [3, 4]);
  assert.deepEqual(r.when.byWeekday.map((d) => d.count), [1, 0, 0, 0, 2, 0, 1]);
  assert.equal(r.when.byHour[14].count, 1);
});

test('each person lists the works behind their count, with seasons', () => {
  const show = { id: 's', name: 'Ted Lasso', media_type: 'tv', genres: [], credits: [{ key: 'hw', name: 'Hannah Waddingham', role: 'cast', order: 1, gender: 'female' }] };
  const film = { id: 'f', name: 'Krypton Factor', media_type: 'movie', genres: [], credits: [{ key: 'hw', name: 'Hannah Waddingham', role: 'cast', order: 0, gender: 'female' }] };
  const rows = [
    { title: show, season: 1, episode: 1, watched_on: '2026-01-02', runtime: 30 },
    { title: show, season: 3, episode: 1, watched_on: '2026-05-02', runtime: 30 },
    { title: film, watched_on: '2026-03-01', runtime: 90 },
  ];
  const hw = computeRecap(rows, { period: 'year', year: 2026 }).people.actresses[0];
  assert.equal(hw.count, 3);
  assert.deepEqual(hw.works.map((w) => [w.name, w.seasons]), [['Ted Lasso', [1, 3]], ['Krypton Factor', []]], 'most recently watched first');
});
