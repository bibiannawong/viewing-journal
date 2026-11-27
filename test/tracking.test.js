import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { computeTracking, computeGlance, addDays } from '../server/tracking.js';
import { startServer, client } from './helpers.js';

const eps = (season, n, start, every = 7) => Array.from({ length: n }, (_, i) => ({ season, episode: i + 1, name: `E${i + 1}`, airdate: addDays(start, i * every), airstamp: null, runtime: 50 }));
const show = (name, episodes, watches) => ({ title: { id: name, name, media_type: 'tv' }, network: 'Net', episodes, watches });
const W = (season, episode, watched_on = '2026-11-01') => ({ season, episode, watched_on });

test('behind count, next episode, caught-up shows and skipped episodes', () => {
  const today = '2026-11-26';
  const r = computeTracking([
    show('Weekly', [...eps(1, 8, '2025-01-01'), ...eps(2, 10, '2026-10-10')], [W(1, 8), W(2, 1), W(2, 2, '2026-11-20')]),
    show('CaughtUp', eps(1, 4, '2026-11-01'), [W(1, 1), W(1, 2), W(1, 3), W(1, 4)]),
    show('Binge', eps(1, 6, '2026-01-01', 0), [W(1, 2, '2026-06-01')]),
    show('NotStarted', eps(1, 3, '2026-11-25'), []),
    show('Gap', eps(1, 5, '2026-01-01', 0), [W(1, 1, '2026-01-05'), W(1, 4, '2026-02-01')]),
  ], { today });
  const names = r.upNext.map((u) => u.title.name);
  assert.deepEqual(names, ['Weekly', 'Binge', 'Gap'], 'sorted by most recently watched; caught-up and unstarted shows excluded');
  const weekly = r.upNext[0];
  assert.deepEqual([weekly.next.season, weekly.next.episode, weekly.behind], [2, 3, 5], 'S2E3..E7 have aired (E7 on 21 Nov)');
  assert.equal(weekly.aired, 15);
  assert.equal(weekly.watched, 10);
  assert.deepEqual([r.upNext[1].next.episode, r.upNext[1].behind], [3, 4]);
  assert.deepEqual([r.upNext[2].next.episode, r.upNext[2].behind], [5, 1], 'progress counts from the furthest episode logged');
  // Schedule: today..today+14 for every followed show, including unstarted ones.
  assert.deepEqual(r.schedule.map((e) => `${e.title.name} ${e.season}x${e.episode} ${e.airdate}`), [
    'Weekly 2x8 2026-11-28', 'NotStarted 1x2 2026-12-02', 'Weekly 2x9 2026-12-05', 'NotStarted 1x3 2026-12-09',
  ], 'next 14 days, in air order; already-aired episodes are not scheduled');
});

test('at a glance: per-day minutes over 14 and 30 days', () => {
  const rows = [
    { watched_on: '2026-11-26', runtime: 50, title: { media_type: 'tv' } },
    { watched_on: '2026-11-26', runtime: 120, title: { media_type: 'movie' } },
    { watched_on: '2026-11-13', runtime: 30, title: { media_type: 'tv' } },
    { watched_on: '2026-11-12', runtime: 999, title: { media_type: 'movie' } },
  ];
  const g = computeGlance(rows, { today: '2026-11-26', days: 14 });
  assert.equal(g.perDay.length, 14);
  assert.equal(g.perDay[0].date, '2026-11-13');
  assert.equal(g.perDay[13].minutes, 170);
  assert.deepEqual([g.minutes, g.episodes, g.movies], [200, 2, 1]);
  assert.equal(computeGlance(rows, { today: '2026-11-26', days: 30 }).minutes, 1199);
});

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });

test('tracking endpoint uses catalogue air dates and my logged episodes', async () => {
  const me = client(srv.base);
  await me.post('/api/auth/signup', { email: 'me@example.com', password: 'correct horse battery' });
  for (const [s, e] of [[1, 9], [2, 1], [2, 2]]) await me.post('/api/watches', { ref: 'tmdb:tv:95396', season: s, episode: e, watched_on: '2026-11-20' });
  await me.post('/api/watches', { ref: 'tmdb:movie:693134', watched_on: '2026-11-26' });
  const r = await me.get('/api/tracking?today=2026-11-26');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.upNext.length, 1);
  const u = r.data.upNext[0];
  assert.deepEqual([u.title.name, u.next.season, u.next.episode, u.behind, u.network], ['Severance', 2, 3, 5, 'Apple TV+']);
  assert.deepEqual(r.data.schedule.map((e) => e.episode), [8, 9]);
  assert.equal(r.data.schedule[0].airstamp, '2026-11-28T02:00:00+00:00');
  const home = await me.get('/api/home?today=2026-11-26');
  assert.equal(home.data.glance[14].minutes, 50 * 3 + 167, 'episodes default to the show runtime');
  assert.equal(home.data.glance[14].perDay.length, 14);
  assert.equal(home.data.glance[30].episodes, 3);
  assert.equal((await client(srv.base).get('/api/tracking')).status, 401);
});

test('hiding a show removes it from Up next and the schedule; showing it again brings it back', async () => {
  const me = client(srv.base);
  await me.post('/api/auth/login', { email: 'me@example.com', password: 'correct horse battery' });
  const before = (await me.get('/api/tracking?today=2026-11-26')).data;
  assert.equal(before.upNext.length, 1);
  const id = before.upNext[0].title.id;
  assert.equal((await me.patch(`/api/titles/${id}`, { hide_upnext: true })).data.title.hide_upnext, true);
  const hidden = (await me.get('/api/tracking?today=2026-11-26')).data;
  assert.deepEqual([hidden.upNext.length, hidden.schedule.length], [0, 0]);
  await me.patch(`/api/titles/${id}`, { hide_upnext: false });
  assert.equal((await me.get('/api/tracking?today=2026-11-26')).data.upNext.length, 1);
});

test('whole season can be logged in one go, skipping episodes already logged', async () => {
  const me = client(srv.base);
  await me.post('/api/auth/login', { email: 'me@example.com', password: 'correct horse battery' });
  const rows = Array.from({ length: 9 }, (_, i) => ({ ref: 'tmdb:tv:95396', season: 1, episode: i + 1, watched_on: '2026-11-25' }));
  const r = await me.post('/api/import/text/commit', { rows: rows.filter((x) => x.episode !== 9), skipDuplicates: true });
  assert.equal(r.data.created, 8, 'S1E9 was already logged, so it was left out by the app');
  const s1 = (await me.get('/api/watches?limit=100&type=tv')).data.items.filter((w) => w.season === 1);
  assert.equal(new Set(s1.map((w) => w.episode)).size, 9);
});
