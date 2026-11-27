import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { parseImportText, findDate } from '../server/importer.js';
import { startServer, client } from './helpers.js';

const today = '2026-11-26';

test('dates: ISO, UK default, ambiguity, missing year, invalid', () => {
  assert.equal(findDate('2024-03-12', { today }).date, '2024-03-12');
  const amb = findDate('03/04/2024', { today });
  assert.equal(amb.date, '2024-04-03');
  assert.equal(amb.alt, '2024-03-04');
  assert.ok(amb.flags.includes('ambiguous_date'));
  assert.equal(findDate('03/04/2024', { today, order: 'mdy' }).date, '2024-03-04');
  const clear = findDate('25/12/2023', { today });
  assert.equal(clear.date, '2023-12-25');
  assert.deepEqual(clear.flags, []);
  assert.equal(findDate('12/25/2023', { today }).date, '2023-12-25', 'swapped when only one reading is valid');
  assert.equal(findDate('Sat 3rd Feb 2024', { today }).date, '2024-02-03');
  assert.equal(findDate('March 9, 2025', { today }).date, '2025-03-09');
  const noYear = findDate('14 Dec', { today });
  assert.equal(noYear.date, '2025-12-14', 'missing year resolves to the most recent past date');
  assert.ok(noYear.flags.includes('missing_year'));
  assert.ok(findDate('31/02/2024', { today }).flags.includes('invalid_date'));
});

test('Google Docs table paste (tab-separated with a header)', () => {
  const text = [
    'Date\tTitle\tRating\tNotes',
    '12/03/2024\tDune: Part Two\t9\tIMAX',
    '14/03/2024\tSeverance S01E02\t8/10\t',
    '03/04/2024\tDune (2021)\t4/5\trewatch with Sam',
    '\tArrival\t\t',
  ].join('\n');
  const { format, rows } = parseImportText(text, { today });
  assert.equal(format, 'table-tab');
  assert.equal(rows.length, 4);
  assert.deepEqual([rows[0].title, rows[0].date, rows[0].rating, rows[0].notes], ['Dune: Part Two', '2024-03-12', 9, 'IMAX']);
  assert.deepEqual([rows[1].title, rows[1].season, rows[1].episode, rows[1].media_hint, rows[1].rating], ['Severance', 1, 2, 'tv', 8]);
  assert.deepEqual([rows[2].title, rows[2].year, rows[2].rating], ['Dune', 2021, 8]);
  assert.ok(rows[2].flags.includes('rating_scaled'));
  assert.ok(rows[2].flags.includes('ambiguous_date'));
  assert.ok(rows[3].flags.includes('no_date'));
});

test('Google Docs prose paste with headings, bullets and mixed formats', () => {
  const text = `Films 2025
March 2025
• 3 Mar – Anora – 8.5/10 – loved the ending
• Severance 2x03, 21:30 (rewatch)
12/03/2025
Dune: Part Two
The Brutalist (2024) ★★★★ 3h 35m`;
  const { format, rows } = parseImportText(text, { today });
  assert.equal(format, 'text');
  const [anora, sev, dune, brut] = rows;
  assert.deepEqual([anora.title, anora.date, anora.rating, anora.notes], ['Anora', '2025-03-03', 9, 'loved the ending']);
  assert.ok(anora.flags.includes('rating_rounded'));
  assert.ok(anora.flags.includes('missing_year'), 'year came from the heading but is flagged');
  assert.deepEqual([sev.title, sev.season, sev.episode, sev.time, sev.is_rewatch], ['Severance', 2, 3, '21:30', true]);
  assert.ok(sev.flags.includes('no_date'));
  assert.equal(dune.title, 'Dune: Part Two');
  assert.equal(dune.date, '2025-03-12');
  assert.ok(dune.flags.includes('date_from_heading'));
  assert.deepEqual([brut.title, brut.year, brut.rating, brut.runtime], ['The Brutalist', 2024, 8, 215]);
  assert.ok(!rows.some((r) => /Films/.test(r.title)), 'heading-only lines are not rows');
});

test('pipe tables and CSV', () => {
  const md = '| Date | Film | Score |\n|---|---|---|\n| 2024-01-05 | Arrival | 10 |';
  const r1 = parseImportText(md, { today });
  assert.equal(r1.format, 'table-pipe');
  assert.deepEqual([r1.rows[0].title, r1.rows[0].date, r1.rows[0].rating], ['Arrival', '2024-01-05', 10]);
  const csv = 'Title,Date,Rating\n"Crouching Tiger, Hidden Dragon",2024-02-01,9';
  const r2 = parseImportText(csv, { today });
  assert.equal(r2.format, 'table-csv');
  assert.equal(r2.rows[0].title, 'Crouching Tiger, Hidden Dragon');
});

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.close(); });

test('text import: preview flags ambiguous titles and duplicates, commit saves corrected rows', async () => {
  const me = client(srv.base);
  await me.post('/api/auth/signup', { email: 'me@example.com', password: 'correct horse battery' });
  await me.post('/api/watches', { ref: 'tmdb:movie:329865', watched_on: '2024-01-05' });

  const text = 'Date\tTitle\tRating\n05/01/2024\tArrival\t10\n12/03/2024\tDune\t9\n13/03/2024\tDune (2021)\t8\n14/03/2024\tSeverance S01E01\t\n15/03/2024\tMy cousin\'s wedding video\t';
  const p = await me.post('/api/import/text/preview', { text });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const [arr, duneAmb, dune21, sev, home] = p.data.rows;
  assert.equal(arr.match.ref, 'tmdb:movie:329865');
  assert.ok(arr.flags.includes('duplicate'), 'already in the journal');
  assert.ok(duneAmb.flags.includes('ambiguous_title'), 'two films called Dune');
  assert.ok(duneAmb.candidates.length >= 2);
  assert.equal(dune21.match.ref, 'tmdb:movie:438631', 'year disambiguates');
  assert.ok(!dune21.flags.includes('ambiguous_title'));
  assert.equal(sev.match.ref, 'tmdb:tv:95396');
  assert.ok(home.flags.includes('no_match'));

  // The user picks Dune (1984), keeps the TV episode, saves the unmatched row as a manual title and skips the duplicate.
  const rows = [
    { ref: 'tmdb:movie:841', watched_on: '2024-03-12', rating: 9 },
    { ref: dune21.match.ref, watched_on: dune21.date, rating: 8 },
    { ref: sev.match.ref, watched_on: sev.date, season: 1, episode: 1 },
    { manual: { name: home.title, media_type: 'movie' }, watched_on: home.date },
  ];
  const c = await me.post('/api/import/text/commit', { rows });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(c.data.created, 4);
  const all = await me.get('/api/watches?limit=50');
  assert.equal(all.data.total, 5);
  assert.equal(all.data.items.find((w) => w.title.year === 1984).rating, 9);
  assert.equal((await me.post('/api/import/text/commit', { rows: [{ ref: 'tmdb:movie:841', watched_on: '2024-31-12' }] })).status, 400);
});

test('JSON backup: export, preview, restore into another account, idempotent re-import', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', { email: 'me@example.com', password: 'correct horse battery' });
  const lists = (await me.get('/api/lists')).data.lists;
  await me.post(`/api/lists/${lists[0].id}/items`, { ref: 'tmdb:tv:95396' });
  const custom = await me.post('/api/lists', { name: 'Comfort rewatches' });
  await me.post(`/api/lists/${custom.data.list.id}/items`, { ref: 'tmdb:movie:329865' });
  const backup = (await me.get('/api/export')).data;
  assert.equal(backup.app, 'viewing-journal');
  assert.equal(backup.watches.length, 5);

  const other = client(srv.base);
  await other.post('/api/auth/signup', { email: 'other@example.com', password: 'another long password' });
  const prev = await other.post('/api/import/json/preview', { data: backup });
  assert.deepEqual([prev.data.watches, prev.data.duplicates, prev.data.newTitles], [5, 0, backup.titles.length]);
  assert.equal((await other.get('/api/watches')).data.total, 0, 'preview writes nothing');
  const done = await other.post('/api/import/json/commit', { data: backup });
  assert.equal(done.data.watches, 5);
  const restored = await other.get('/api/watches?limit=50');
  assert.equal(restored.data.total, 5);
  const theirLists = (await other.get('/api/lists')).data.lists;
  assert.deepEqual(theirLists.map((l) => [l.name, l.count]), [['Watchlist', 1], ['Comfort rewatches', 1]]);
  const again = await other.post('/api/import/json/commit', { data: backup });
  assert.deepEqual([again.data.watches, again.data.duplicates], [0, 5]);
  // Garbage is refused.
  assert.equal((await other.post('/api/import/json/preview', { data: { hello: 1 } })).status, 400);
});

test('recap endpoint uses stored runtimes', async () => {
  const me = client(srv.base); await me.post('/api/auth/login', { email: 'me@example.com', password: 'correct horse battery' });
  const r = await me.get('/api/recap?period=month&year=2024&month=3');
  assert.equal(r.status, 200);
  assert.equal(r.data.totals.watches, 4, 'Dune 1984, Dune 2021, Severance and the manual title');
  assert.equal(r.data.totals.minutes, 137 + 155 + 50, 'manual title has no runtime');
  assert.equal(r.data.totals.longestStreak, 4);
  assert.deepEqual(r.data.years, [2024]);
});

test('backups keep estimated-time marks when restored', async () => {
  const a = client(srv.base); await a.post('/api/auth/login', { email: 'me@example.com', password: 'correct horse battery' });
  await a.post('/api/watches', { ref: 'tmdb:movie:329865', watched_on: '2022-02-02', watched_time: '09:00' });
  await a.post('/api/watches/estimated-times', { importedOn: new Date().toISOString().slice(0, 10) });
  const backup = (await a.get('/api/export')).data;
  const marked = backup.watches.filter((w) => w.time_estimated).length;
  assert.ok(marked >= 1);
  await srv.db.query(`insert into users (email, password_hash) values ('third@example.com', 'x')`);
  const third = client(srv.base);
  // Sign the third account in directly with a session for the test.
  const { createSession } = await import('../server/auth.js');
  const uid = (await srv.db.query(`select id from users where email = 'third@example.com'`)).rows[0].id;
  const token = await createSession(srv.db, uid);
  const res = await fetch(srv.base + '/api/import/json/commit', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `vj_session=${token}` }, body: JSON.stringify({ data: backup }) });
  assert.equal(res.status, 200);
  const { rows } = await srv.db.query('select count(*)::int as n from watches where user_id = $1 and time_estimated', [uid]);
  assert.equal(rows[0].n, marked);
});
