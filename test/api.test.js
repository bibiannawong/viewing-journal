import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client } from './helpers.js';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });

const ME = { email: 'me@example.com', password: 'correct horse battery' };

test('auth: sign-up, sign-in, protection and allow-list', async () => {
  const anon = client(srv.base);
  assert.equal((await anon.get('/api/watches')).status, 401);
  const phone = client(srv.base);
  const s = await phone.post('/api/auth/signup', ME);
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.match(phone.cookie, /^vj_session=/);
  assert.equal((await client(srv.base).post('/api/auth/signup', { email: 'stranger@example.com', password: 'abcdefghijkl' })).status, 403);
  assert.equal((await client(srv.base).post('/api/auth/login', { ...ME, password: 'wrong password!' })).status, 401);
  // Cross-site POST is refused even with a valid session.
  const res = await fetch(srv.base + '/api/lists', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: phone.cookie, Origin: 'https://evil.example' }, body: '{"name":"x"}' });
  assert.equal(res.status, 403);
  // A form post (non-JSON) is refused.
  const form = await fetch(srv.base + '/api/lists', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: phone.cookie }, body: 'name=x' });
  assert.equal(form.status, 415);
});

test('starts empty, then a watch logged on one device is read from a separate session', async () => {
  const phone = client(srv.base);
  await phone.post('/api/auth/login', ME);
  const desktop = client(srv.base);
  const login = await desktop.post('/api/auth/login', ME);
  assert.equal(login.status, 200);
  assert.notEqual(phone.cookie, desktop.cookie, 'two independent sessions');

  const empty = await desktop.get('/api/watches');
  assert.equal(empty.data.total, 0, 'journal starts empty');

  const created = await phone.post('/api/watches', {
    ref: 'tmdb:movie:693134', watched_on: '2026-11-20', watched_time: '21:15', rating: 9, notes: 'IMAX, incredible sound',
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.watch.runtime, 167, 'runtime defaults to catalogue runtime');
  assert.equal(created.data.watch.is_rewatch, false);

  const seen = await desktop.get('/api/watches');
  assert.equal(seen.data.total, 1);
  const w = seen.data.items[0];
  assert.equal(w.title.name, 'Dune: Part Two');
  assert.equal(w.watched_on, '2026-11-20');
  assert.equal(w.watched_time, '21:15');
  assert.equal(w.rating, 9);
  assert.equal(w.notes, 'IMAX, incredible sound');
  assert.equal(w.title.credits, undefined, 'history rows stay light');
  assert.equal((await desktop.get(`/api/titles/${w.title_id}`)).data.title.credits.find((c) => c.role === 'director').name, 'Denis Villeneuve');

  // Edit on desktop, read back on phone.
  const edited = await desktop.patch(`/api/watches/${w.id}`, { rating: 10, watched_time: null });
  assert.equal(edited.data.watch.rating, 10);
  const back = await phone.get(`/api/watches/${w.id}`);
  assert.equal(back.data.watch.rating, 10);
  assert.equal(back.data.watch.watched_time, null);
});

test('rewatches are detected and can be logged explicitly; delete works', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', ME);
  const again = await me.post('/api/watches', { ref: 'tmdb:movie:693134', watched_on: '2026-11-25', rating: 10 });
  assert.equal(again.data.watch.is_rewatch, true, 'second watch flagged as rewatch');
  const earlier = await me.post('/api/watches', { ref: 'tmdb:movie:329865', watched_on: '2020-01-01', is_rewatch: true });
  assert.equal(earlier.data.watch.is_rewatch, true, 'explicit rewatch kept');
  const ep1 = await me.post('/api/watches', { ref: 'tmdb:tv:95396', season: 1, episode: 1, episode_name: 'Good News About Hell', runtime: 57, watched_on: '2026-11-21' });
  const ep2 = await me.post('/api/watches', { ref: 'tmdb:tv:95396', season: 1, episode: 2, runtime: 53, watched_on: '2026-11-22' });
  assert.equal(ep1.data.watch.is_rewatch, false);
  assert.equal(ep2.data.watch.is_rewatch, false, 'a different episode is not a rewatch');
  const del = await me.del(`/api/watches/${earlier.data.watch.id}`);
  assert.equal(del.status, 200);
  assert.equal((await me.get(`/api/watches/${earlier.data.watch.id}`)).status, 404);
  // Title is only fetched from the catalogue once per account.
  const titleCalls = srv.provider.calls.title;
  await me.post('/api/watches', { ref: 'tmdb:tv:95396', season: 1, episode: 3, watched_on: '2026-11-23' });
  assert.equal(srv.provider.calls.title, titleCalls);
});

test('validation rejects bad input', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', ME);
  assert.equal((await me.post('/api/watches', { ref: 'tmdb:movie:693134', watched_on: '2026-02-30' })).status, 400);
  assert.equal((await me.post('/api/watches', { ref: 'tmdb:movie:693134', watched_on: '2026-02-03', rating: 11 })).status, 400);
  assert.equal((await me.post('/api/watches', { ref: 'nonsense', watched_on: '2026-02-03' })).status, 400);
  assert.equal((await me.post('/api/watches', { ref: 'tmdb:movie:693134', watched_on: '2026-02-03', watched_time: '25:00' })).status, 400);
});

test('history search by title, person and notes', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', ME);
  const byTitle = await me.get('/api/watches?q=sever');
  assert.equal(byTitle.data.total, 3);
  const byPerson = await me.get('/api/watches?q=' + encodeURIComponent('rebecca ferguson'));
  assert.equal(byPerson.data.total, 2, 'both Dune: Part Two watches');
  assert.deepEqual(byPerson.data.items[0].matched_people, ['Rebecca Ferguson']);
  const byCreator = await me.get('/api/watches?q=erickson');
  assert.equal(byCreator.data.total, 3);
  const byNotes = await me.get('/api/watches?q=imax');
  assert.equal(byNotes.data.total, 1);
  const tvOnly = await me.get('/api/watches?type=tv');
  assert.equal(tvOnly.data.total, 3);
  const pct = await me.get('/api/watches?q=%25');
  assert.equal(pct.data.total, 0, 'LIKE wildcards are escaped');
});

test('lists: watchlist, custom lists, add from search/filmography, log from list', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', ME);
  let { data } = await me.get('/api/lists');
  const watchlist = data.lists.find((l) => l.is_watchlist);
  assert.ok(watchlist, 'Watchlist exists');
  assert.equal(watchlist.count, 0);

  // From search (by catalogue ref) and from a filmography.
  assert.equal((await me.post(`/api/lists/${watchlist.id}/items`, { ref: 'tmdb:movie:438631' })).status, 200);
  const person = await me.get('/api/catalog/person?key=tmdb:137427');
  const arrival = person.data.credits.find((c) => c.name === 'Arrival');
  assert.ok(arrival);
  await me.post(`/api/lists/${watchlist.id}/items`, { ref: arrival.ref });
  await me.post(`/api/lists/${watchlist.id}/items`, { ref: arrival.ref }); // idempotent

  const made = await me.post('/api/lists', { name: 'Villeneuve deep dive' });
  assert.equal(made.status, 200);
  assert.equal((await me.post('/api/lists', { name: 'Villeneuve deep dive' })).status, 409);
  // From history (by saved title id).
  const hist = await me.get('/api/watches?q=dune');
  await me.post(`/api/lists/${made.data.list.id}/items`, { title_id: hist.data.items[0].title_id });

  ({ data } = await me.get(`/api/lists/${watchlist.id}`));
  assert.deepEqual(data.items.map((i) => i.title.name).sort(), ['Arrival', 'Dune']);

  // Log a watch straight from the list item.
  const dune = data.items.find((i) => i.title.name === 'Dune');
  const logged = await me.post('/api/watches', { title_id: dune.title.id, watched_on: '2026-11-24', rating: 8 });
  assert.equal(logged.data.watch.title.name, 'Dune');
  ({ data } = await me.get(`/api/lists/${watchlist.id}`));
  assert.equal(data.items.find((i) => i.title.name === 'Dune').watches, 1);

  // Filmography reflects saved state.
  const p2 = await me.get('/api/catalog/person?key=tmdb:137427');
  assert.ok(p2.data.credits.find((c) => c.name === 'Arrival').lists.includes(watchlist.id));

  // Rename, remove, delete; watchlist protected.
  assert.equal((await me.patch(`/api/lists/${made.data.list.id}`, { name: 'Denis' })).data.list.name, 'Denis');
  await me.del(`/api/lists/${watchlist.id}/items/${dune.title.id}`);
  ({ data } = await me.get(`/api/lists/${watchlist.id}`));
  assert.deepEqual(data.items.map((i) => i.title.name), ['Arrival']);
  assert.equal((await me.del(`/api/lists/${watchlist.id}`)).status, 400);
  assert.equal((await me.del(`/api/lists/${made.data.list.id}`)).status, 200);
});

test('every record is scoped to the signed-in account', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', ME);
  const other = client(srv.base);
  assert.equal((await other.post('/api/auth/signup', { email: 'other@example.com', password: 'another long password' })).status, 200);
  assert.equal((await other.get('/api/watches')).data.total, 0);
  const mine = (await me.get('/api/watches')).data.items[0];
  assert.equal((await other.get(`/api/watches/${mine.id}`)).status, 404);
  assert.equal((await other.patch(`/api/watches/${mine.id}`, { rating: 1 })).status, 404);
  assert.equal((await other.del(`/api/watches/${mine.id}`)).status, 404);
  assert.equal((await other.post('/api/watches', { title_id: mine.title_id, watched_on: '2026-01-01' })).status, 404);
  const myLists = (await me.get('/api/lists')).data.lists;
  assert.equal((await other.get(`/api/lists/${myLists[0].id}`)).status, 404);
  assert.equal((await other.post(`/api/lists/${myLists[0].id}/items`, { ref: 'tmdb:movie:841' })).status, 404);
  assert.equal((await other.get('/api/recap?period=all')).data.totals.watches, 0);
  assert.equal((await me.get(`/api/watches/${mine.id}`)).data.watch.rating, mine.rating, 'untouched');
  // DB-level guard: a watch cannot point at another account's title.
  const otherUser = (await srv.db.query(`select id from users where email = 'other@example.com'`)).rows[0].id;
  await assert.rejects(srv.db.query(`insert into watches (user_id, title_id, watched_on) values ($1, $2, '2026-01-01')`, [otherUser, mine.title_id]));
});

test('credits can be filled in by hand, and manual titles work', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', ME);
  const saved = await me.post('/api/titles', { ref: 'tmdb:movie:999' });
  assert.deepEqual(saved.data.title.credits, []);
  const upd = await me.patch(`/api/titles/${saved.data.title.id}`, {
    credits: [{ name: 'Jane Doe', role: 'director' }, { name: 'Sam Lee', role: 'cast', character: 'Lead', gender: 'female' }], runtime: 92,
  });
  assert.equal(upd.status, 200);
  assert.equal(upd.data.title.credits.length, 2);
  assert.equal((await me.patch(`/api/titles/${saved.data.title.id}`, { credits: [{ name: 'X', role: 'grip' }] })).status, 400);
  const manual = await me.post('/api/watches', { manual: { name: 'Home video night', media_type: 'movie', year: 2001, runtime: 80 }, watched_on: '2026-11-02' });
  assert.equal(manual.data.watch.title.source, 'manual');
  assert.equal(manual.data.watch.runtime, 80);
  const search = await me.get('/api/watches?q=jane%20doe');
  assert.equal(search.data.total, 0, 'no watch of the indie yet');
  await me.post('/api/watches', { title_id: saved.data.title.id, watched_on: '2026-11-03' });
  assert.equal((await me.get('/api/watches?q=jane%20doe')).data.total, 1);
});

test('catalogue search and title details are proxied', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', ME);
  const s = await me.get('/api/catalog/search?q=dune');
  assert.deepEqual(s.data.titles.map((t) => t.year), [2024, 2021, 1984]);
  const t = await me.get('/api/catalog/title?ref=tmdb:movie:693134');
  assert.equal(t.data.details.name, 'Dune: Part Two');
  assert.equal(t.data.watches.length, 2, 'my watches of this title');
  const season = await me.get('/api/catalog/season?ref=tmdb:tv:95396&season=1');
  assert.equal(season.data.episodes.length, 9);
});

test('changing the password signs out other devices and the new password works', async () => {
  const a = client(srv.base); await a.post('/api/auth/login', ME);
  const b = client(srv.base); await b.post('/api/auth/login', ME);
  assert.equal((await a.post('/api/auth/password', { password: 'short' })).status, 400);
  assert.equal((await a.post('/api/auth/password', { password: 'a brand new password' })).status, 200);
  assert.equal((await a.get('/api/watches')).status, 200, 'this device stays signed in');
  assert.equal((await b.get('/api/watches')).status, 401, 'other devices are signed out');
  assert.equal((await client(srv.base).post('/api/auth/login', ME)).status, 401, 'old password no longer works');
  assert.equal((await client(srv.base).post('/api/auth/login', { ...ME, password: 'a brand new password' })).status, 200);
  assert.equal((await client(srv.base).post('/api/auth/password', { password: 'whatever12345' })).status, 401);
});

test('re-time watches from London time to Hong Kong time for a date range, and back', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', { ...ME, password: 'a brand new password' });
  const a = (await me.post('/api/watches', { ref: 'tmdb:movie:841', watched_on: '2024-12-01', watched_time: '13:30' })).data.watch;
  const b = (await me.post('/api/watches', { ref: 'tmdb:movie:841', watched_on: '2024-12-02', watched_time: '17:15' })).data.watch;
  const outside = (await me.post('/api/watches', { ref: 'tmdb:movie:841', watched_on: '2025-03-01', watched_time: '20:00' })).data.watch;
  const r = await me.post('/api/watches/retime', { from: '2024-12-01', to: '2024-12-02', savedAs: 'Europe/London', actual: 'Asia/Hong_Kong' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.changed, 2);
  const A = (await me.get(`/api/watches/${a.id}`)).data.watch, B = (await me.get(`/api/watches/${b.id}`)).data.watch;
  assert.deepEqual([A.watched_on, A.watched_time], ['2024-12-01', '21:30'], 'GMT+8 in winter');
  assert.deepEqual([B.watched_on, B.watched_time], ['2024-12-03', '01:15'], 'crosses midnight');
  assert.equal((await me.get(`/api/watches/${outside.id}`)).data.watch.watched_time, '20:00', 'outside the range untouched');
  const back = await me.post('/api/watches/retime', { from: '2024-12-01', to: '2024-12-03', savedAs: 'Asia/Hong_Kong', actual: 'Europe/London' });
  assert.equal(back.data.changed, 2);
  assert.equal((await me.get(`/api/watches/${b.id}`)).data.watch.watched_time, '17:15', 'reversible');
  assert.equal((await me.post('/api/watches/retime', { from: '2024-12-01', to: '2024-12-02', savedAs: 'nope', actual: 'Asia/Hong_Kong' })).status, 400);
});

test('imported round-hour times can be marked estimated and are left out of "when you watch"', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', { ...ME, password: 'a brand new password' });
  const today = new Date().toISOString().slice(0, 10);
  const w = (await me.post('/api/watches', { ref: 'tmdb:movie:841', watched_on: '2023-05-05', watched_time: '09:00' })).data.watch;
  await me.post('/api/watches', { ref: 'tmdb:movie:841', watched_on: '2023-05-06', watched_time: '21:47' });
  const before = (await me.get('/api/recap?period=all')).data.when.timed;
  const r = await me.post('/api/watches/estimated-times', { importedOn: today });
  assert.ok(r.data.changed >= 1);
  const after = (await me.get('/api/recap?period=all')).data.when;
  assert.equal(after.timed, before - r.data.changed, 'round-hour times are left out; 21:47 stays');
  await me.patch(`/api/watches/${w.id}`, { watched_time: '09:00' });
  assert.equal((await me.get('/api/recap?period=all')).data.when.timed, before - r.data.changed + 1, 'editing the time makes it count again');
});

test('original titles, UK providers, backup reminder date and recap first/last watch', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', { ...ME, password: 'a brand new password' });
  const w = await me.post('/api/watches', { ref: 'tmdb:movie:11647', watched_on: '2026-01-03', watched_time: '21:12' });
  assert.equal(w.data.watch.title.original_name, '無間道');
  const hist = await me.get('/api/watches?q=infernal');
  assert.equal(hist.data.items[0].title.original_name, '無間道', 'shown in history rows');
  const pr = await me.get('/api/catalog/providers?ref=tmdb:movie:693134');
  assert.deepEqual(pr.data.providers.stream.map((x) => x.name), ['Netflix']);
  assert.equal((await me.get('/api/catalog/providers?ref=tmdb:movie:841')).data.providers, null);
  assert.equal((await me.get('/api/home')).data.lastExportAt, null);
  await me.get('/api/export');
  assert.ok((await me.get('/api/home')).data.lastExportAt, 'export date recorded');
  const fill = await me.post('/api/titles/fill-original', { limit: 50 });
  assert.equal(fill.status, 200);
  assert.equal(fill.data.remaining, 0);
  const r = (await me.get('/api/recap?period=year&year=2026')).data;
  assert.equal(r.firstWatch.name, 'Infernal Affairs');
  assert.ok(r.lastWatch.watched_on >= r.firstWatch.watched_on);
});
