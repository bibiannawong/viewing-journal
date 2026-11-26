import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { parseTrakt, localParts } from '../public/js/trakt.js';
import { startServer, client } from './helpers.js';

// Shapes as in Trakt's export (sync/history, sync/ratings, sync/watchlist, sync/watched).
const movie = (title, year, tmdb) => ({ title, year, ids: { trakt: 1, slug: title.toLowerCase(), imdb: 'tt1', tmdb } });
const show = { title: 'Severance', year: 2022, ids: { trakt: 2, slug: 'severance', tvdb: 371980, imdb: 'tt11280740', tmdb: 95396 } };
const history = [
  { id: 1, watched_at: '2024-03-02T19:30:00.000Z', action: 'checkin', type: 'movie', movie: movie('Dune: Part Two', 2024, 693134) },
  { id: 2, watched_at: '2024-07-10T21:05:00.000Z', action: 'scrobble', type: 'episode', episode: { season: 1, number: 2, title: 'Half Loop', ids: { tmdb: 1 } }, show },
  { id: 3, watched_at: '2024-07-09T23:30:00.000Z', action: 'watch', type: 'episode', episode: { season: 1, number: 1, title: 'Good News About Hell', ids: {} }, show },
  { id: 4, watched_at: '2025-01-05T20:00:00.000Z', action: 'watch', type: 'movie', movie: movie('Dune: Part Two', 2024, 693134) },
  { id: 5, watched_at: '2023-11-11T15:00:00.000Z', action: 'watch', type: 'movie', movie: { title: 'Obscure Short', year: 1999, ids: { trakt: 9, tmdb: null } } },
];
const ratings = [
  { rated_at: '2025-01-06T00:00:00.000Z', rating: 9, type: 'movie', movie: movie('Dune: Part Two', 2024, 693134) },
  { rated_at: '2024-07-10T00:00:00.000Z', rating: 8, type: 'episode', episode: { season: 1, number: 2, ids: {} }, show },
  { rated_at: '2024-07-10T00:00:00.000Z', rating: 7, type: 'movie', movie: movie('Never Watched', 2020, 1234) },
];
const watchlist = [
  { rank: 1, id: 7, listed_at: '2025-02-01T00:00:00.000Z', notes: null, type: 'movie', movie: movie('Arrival', 2016, 329865) },
  { rank: 2, id: 8, listed_at: '2025-02-02T00:00:00.000Z', notes: null, type: 'show', show },
];

test('UTC times become UK local dates and times (GMT and BST)', () => {
  assert.deepEqual(localParts('2024-03-02T19:30:00.000Z', 'Europe/London'), { date: '2024-03-02', time: '19:30' });
  assert.deepEqual(localParts('2024-07-09T23:30:00.000Z', 'Europe/London'), { date: '2024-07-10', time: '00:30' }, 'summer time moves it past midnight');
});

test('history, ratings and watchlist from separate files', () => {
  const r = parseTrakt([history, ratings, watchlist]);
  assert.equal(r.summary.watches, 5);
  assert.deepEqual([r.summary.movies, r.summary.episodes, r.summary.titles, r.summary.unmatchedTitles], [3, 2, 3, 1]);
  assert.equal(r.rows[0].manual.name, 'Obscure Short', 'sorted oldest first; no TMDB id → own title');
  const ep1 = r.rows.find((x) => x.episode === 1);
  assert.deepEqual([ep1.ref, ep1.season, ep1.watched_on, ep1.watched_time, ep1.episode_name], ['tmdb:tv:95396', 1, '2024-07-10', '00:30', 'Good News About Hell']);
  const dunes = r.rows.filter((x) => x.ref === 'tmdb:movie:693134');
  assert.deepEqual(dunes.map((d) => d.rating ?? null), [null, 9], 'title rating goes on the latest watch');
  assert.equal(r.rows.find((x) => x.episode === 2).rating, 8);
  assert.equal(r.summary.ratingsApplied, 2);
  assert.equal(r.summary.ratings, 3);
  assert.deepEqual(r.watchlist.map((w) => w.ref), ['tmdb:movie:329865', 'tmdb:tv:95396']);
  assert.equal(r.summary.from, '2023-11-11');
});

test('one combined file from a third-party exporter, and summaries when there is no history', () => {
  const combined = parseTrakt([{ user: { username: 'x' }, history, ratings: { movies: ratings }, watchlist }]);
  assert.equal(combined.summary.watches, 5);
  assert.equal(combined.summary.watchlist, 2);
  const summaries = parseTrakt([[
    { plays: 2, last_watched_at: '2025-01-05T20:00:00.000Z', movie: movie('Dune: Part Two', 2024, 693134) },
    { plays: 3, last_watched_at: '2024-07-10T21:05:00.000Z', show, seasons: [{ number: 1, episodes: [{ number: 1, plays: 1, last_watched_at: '2024-07-09T23:30:00.000Z' }, { number: 2, plays: 1, last_watched_at: '2024-07-10T21:05:00.000Z' }] }] },
  ]]);
  assert.equal(summaries.summary.watches, 3);
  assert.equal(summaries.summary.usedSummaries, true);
  assert.equal(parseTrakt([{ nothing: true }]).summary.watches, 0);
});

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });

test('importing Trakt rows twice does not double anything; watchlist is added', async () => {
  const me = client(srv.base);
  await me.post('/api/auth/signup', { email: 'me@example.com', password: 'correct horse battery' });
  const { rows, watchlist: wl } = parseTrakt([history, ratings, watchlist]);
  const first = await me.post('/api/import/text/commit', { rows, skipDuplicates: true });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.deepEqual([first.data.created, first.data.skipped], [5, 0]);
  const again = await me.post('/api/import/text/commit', { rows, skipDuplicates: true });
  assert.deepEqual([again.data.created, again.data.skipped], [0, 5]);
  const all = (await me.get('/api/watches?limit=50')).data;
  assert.equal(all.total, 5);
  const dune = all.items.filter((w) => w.title.name === 'Dune: Part Two');
  assert.deepEqual(dune.map((w) => [w.watched_on, w.rating, w.is_rewatch]), [['2025-01-05', 9, true], ['2024-03-02', null, false]]);
  assert.equal(all.items.find((w) => w.episode === 1).watched_time, '00:30');
  const w = await me.post('/api/import/watchlist', { items: wl });
  assert.deepEqual(w.data, { added: 2, failed: 0 });
  assert.equal((await me.post('/api/import/watchlist', { items: wl })).data.added, 0, 'already there');
  const lists = (await me.get('/api/lists')).data.lists;
  assert.equal(lists.find((l) => l.is_watchlist).count, 2);
});
