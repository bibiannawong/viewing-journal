// Back-end tests: node --test apps-script/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, signIn } from './gas-mock.js';

const ok = (r) => { assert.ok(r.ok, JSON.stringify(r.error)); return r.data; };
const fail = (r, code) => { assert.equal(r.ok, false, 'expected failure'); assert.equal(r.error.code, code, JSON.stringify(r.error)); };

function ready() {
  const env = makeEnv();
  env.ctx.setup();
  return env;
}
const rec = (id, extra = {}) => ({ id, updated_at: new Date().toISOString(), ...extra });
const title = (id, extra = {}) => rec(id, { source: 'tmdb', source_id: '693134', media_type: 'movie', name: 'Dune: Part Two', year: 2024, genres: ['Science Fiction'], credits: [{ name: 'Zendaya', role: 'cast', order: 1 }], hide_upnext: false, ...extra });

test('fails cleanly before setup', () => {
  const env = makeEnv();
  fail(env.call('sync.pull', {}, 'x'.repeat(64)), 'NOT_SET_UP');
});

test('setup makes every tab with headers and the owner, and is safe to repeat', () => {
  const env = ready();
  env.ctx.setup();
  const ss = Object.values(env.state.files)[0];
  assert.deepEqual(ss.getSheets().map((s) => s.getName()).sort(), ['ListItems', 'Lists', 'LoginCodes', 'Sessions', 'Settings', 'Titles', 'Watches']);
  assert.equal(env.state.props.OWNER_EMAIL, 'owner@example.com');
  assert.equal(env.sheet('Watches').getRange(1, 1, 1, 6).getValues()[0].join(','), 'id,updated_at,deleted_at,server_at,created_at,title_id');
  assert.equal(env.state.triggers.length, 1);
});

test('only the owner gets a code; wrong codes are limited; sessions work', () => {
  const env = ready();
  ok(env.call('auth.requestCode', { email: 'stranger@example.com' }));
  assert.equal(env.state.outbox.length, 0, 'no email to strangers');
  fail(env.call('sync.pull', {}, 'nope'), 'AUTH');
  ok(env.call('auth.requestCode', { email: 'Owner@Example.com ' }));
  assert.equal(env.state.outbox.length, 1);
  for (let i = 0; i < 4; i++) fail(env.call('auth.verifyCode', { email: 'owner@example.com', code: '000000' }), 'INVALID_CODE');
  const code = /(\d{6})/.exec(env.state.outbox[0].subject)[1];
  fail(env.call('auth.verifyCode', { email: 'owner@example.com', code: code === '111111' ? '222222' : '111111' }), 'INVALID_CODE'); // 5th wrong try burns it
  fail(env.call('auth.verifyCode', { email: 'owner@example.com', code }), 'INVALID_CODE');
  const token = signIn(env);
  ok(env.call('sync.pull', {}, token));
  ok(env.call('auth.signOut', {}, token));
  fail(env.call('sync.pull', {}, token), 'AUTH');
});

test('push and pull round-trip every column type exactly', () => {
  const env = ready();
  const token = signIn(env);
  const t = title('t1', { original_name: '', overview: '=SUM(1,2) and 1/2', poster_url: 'https://x/p.jpg' });
  const w = rec('w1', { title_id: 't1', watched_on: '2024-03-02', watched_time: '09:05', season: null, episode: null, rating: 9, notes: '007 — 3/4 "quoted"', is_rewatch: false, runtime: 167 });
  ok(env.call('sync.push', { records: [{ table: 'Titles', record: t }, { table: 'Watches', record: w }, { table: 'Settings', record: rec('last_export_at', { value: '2026-01-01T00:00:00.000Z' }) }] }, token));
  const all = ok(env.call('sync.pull', {}, token));
  assert.equal(all.full, true);
  assert.equal(all.tmdb, true);
  const w2 = all.tables.Watches[0];
  assert.equal(w2.watched_on, '2024-03-02');
  assert.equal(w2.watched_time, '09:05');
  assert.equal(w2.notes, '007 — 3/4 "quoted"');
  assert.equal(w2.rating, 9);
  assert.equal(w2.is_rewatch, false);
  assert.equal(w2.season, null);
  const t2 = all.tables.Titles[0];
  assert.equal(t2.overview, '=SUM(1,2) and 1/2');
  assert.deepEqual(t2.credits, t.credits);
  assert.equal(t2.original_name, null, 'empty string comes back as null');
  assert.equal(all.tables.Settings[0].value, '2026-01-01T00:00:00.000Z');
});

test('last write wins; deletions travel; pull since only returns changes', () => {
  const env = ready();
  const token = signIn(env);
  const first = ok(env.call('sync.push', { records: [{ table: 'Lists', record: rec('l1', { name: 'Old', updated_at: '2026-01-02T00:00:00.000Z' }) }] }, token));
  const since = first.serverTime;
  env.clock.offset += 60000;
  // An older edit from an offline device loses, and the device is told the newer version.
  const stale = ok(env.call('sync.push', { records: [{ table: 'Lists', record: rec('l1', { name: 'Stale', updated_at: '2026-01-01T00:00:00.000Z' }) }] }, token));
  assert.equal(stale.saved, 0);
  assert.equal(stale.newer[0].record.name, 'Old');
  ok(env.call('sync.push', { records: [{ table: 'Lists', record: rec('l2', { name: 'New list', updated_at: '2026-01-03T00:00:00.000Z' }) }] }, token));
  ok(env.call('sync.push', { records: [{ table: 'Lists', record: rec('l1', { name: 'Old', updated_at: '2026-01-04T00:00:00.000Z', deleted_at: '2026-01-04T00:00:00.000Z' }) }] }, token));
  env.clock.offset += 60000;
  const ch = ok(env.call('sync.pull', { since: new Date(Date.parse(since) + 30000).toISOString() }, token));
  assert.deepEqual(ch.tables.Lists.map((l) => l.id).sort(), ['l1', 'l2']);
  assert.ok(ch.tables.Lists.find((l) => l.id === 'l1').deleted_at);
  const full = ok(env.call('sync.pull', {}, token));
  assert.deepEqual(full.tables.Lists.map((l) => l.id), ['l2'], 'a full pull leaves deleted records out');
  env.clock.offset += 60000;
  const quiet = ok(env.call('sync.pull', { since: new Date(Date.now() + env.clock.offset).toISOString() }, token));
  assert.equal(quiet.changed, false);
});

test('a large import: 3,000 watches in batches, with few sheet writes', () => {
  const env = ready();
  const token = signIn(env);
  ok(env.call('sync.push', { records: [{ table: 'Titles', record: title('t1') }] }, token));
  const all = Array.from({ length: 3000 }, (_, i) => ({ table: 'Watches', record: rec(`w${i}`, { title_id: 't1', watched_on: '2020-01-01', rating: (i % 10) + 1 }) }));
  const before = env.sheet('Watches').writes;
  for (let i = 0; i < all.length; i += 600) ok(env.call('sync.push', { records: all.slice(i, i + 600) }, token));
  assert.ok(env.sheet('Watches').writes - before <= 5, 'one block write per batch');
  // Re-sending the same batch (a retry) updates in place, no duplicates.
  ok(env.call('sync.push', { records: all.slice(0, 600).map((x) => ({ ...x, record: { ...x.record, updated_at: new Date(Date.now() + 1000).toISOString() } })) }, token));
  const pulled = ok(env.call('sync.pull', {}, token));
  assert.equal(pulled.tables.Watches.length, 3000);
  fail(env.call('sync.push', { records: all.slice(0, 601) }, token), 'INVALID');
});

test('bad records are refused', () => {
  const env = ready();
  const token = signIn(env);
  fail(env.call('sync.push', { records: [{ table: 'Sessions', record: rec('s') }] }, token), 'INVALID');
  fail(env.call('sync.push', { records: [{ table: 'Watches', record: rec('w', { watched_on: '2/3/24' }) }] }, token), 'INVALID');
  fail(env.call('sync.push', { records: [{ table: 'Watches', record: { id: 'w' } }] }, token), 'INVALID');
  fail(env.call('sync.push', { records: [{ table: 'Watches', record: rec('bad id!') }] }, token), 'INVALID');
});

test('TMDB proxy: adds the key, only allows catalogue paths, caches', () => {
  const env = ready();
  const token = signIn(env);
  const r = ok(env.call('tmdb.batch', { requests: [{ path: '/search/multi', params: { query: 'dune', language: 'en-GB' } }, { path: '/movie/693134', params: { append_to_response: 'credits', language: 'en-GB' } }, { path: '/movie/1', params: { language: 'en-GB' } }] }, token));
  assert.equal(r.responses[0].status, 200);
  assert.ok(r.responses[0].body.results.length >= 2);
  assert.equal(r.responses[1].body.title, 'Dune: Part Two');
  assert.equal(r.responses[2].status, 404);
  const n = env.state.fetches;
  ok(env.call('tmdb.batch', { requests: [{ path: '/movie/693134', params: { language: 'en-GB', append_to_response: 'credits' } }] }, token));
  assert.equal(env.state.fetches, n, 'served from cache');
  fail(env.call('tmdb.batch', { requests: [{ path: '/account/1', params: {} }] }, token), 'INVALID');
  fail(env.call('tmdb.batch', { requests: [{ path: '/movie/1', params: {} }] }, null), 'AUTH');
  delete env.state.props.TMDB_API_KEY;
  fail(env.call('tmdb.batch', { requests: [{ path: '/movie/1' }] }, token), 'NO_TMDB');
  assert.equal(ok(env.call('ping')).tmdb, false);
});

test('nightly: backup, purge old deletions, tidy sign-in records', () => {
  const env = ready();
  const token = signIn(env);
  ok(env.call('sync.push', { records: [{ table: 'Lists', record: rec('gone', { name: 'x', deleted_at: '2020-01-01T00:00:00.000Z' }) }, { table: 'Lists', record: rec('kept', { name: 'y' }) }] }, token));
  env.ctx.nightly();
  assert.equal(env.state.copies.length, 1);
  const lists = env.sheet('Lists');
  assert.equal(lists.getLastRow(), 2, 'old deletion removed');
  assert.ok(env.state.props.LAST_NIGHTLY_AT);
  ok(env.call('sync.pull', {}, token));
});
