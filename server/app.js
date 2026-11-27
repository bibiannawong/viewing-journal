import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as auth from './auth.js';
import { CatalogError, norm, parseRef } from './catalog/index.js';
import { mapLimit } from './catalog/util.js';
import { computeRecap } from './recap.js';
import { parseImportText } from './importer.js';
import { computeTracking, computeGlance } from './tracking.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, '..', 'public');
const ROLES = ['cast', 'director', 'writer', 'creator'];

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (msg) => new HttpError(400, msg);

// ---------- validation helpers ----------
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().startsWith(s);
const optInt = (v, lo, hi, name) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${name} must be a whole number from ${lo} to ${hi}`);
  return n;
};
const optText = (v, max) => (v == null || v === '' ? null : String(v).slice(0, max));
const httpsOrNull = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u.slice(0, 600) : null);

function cleanCredits(list) {
  if (!Array.isArray(list)) throw bad('credits must be a list');
  return list.slice(0, 150).map((c, i) => {
    const name = optText(c?.name, 200)?.trim();
    if (!name) throw bad('Each credit needs a name');
    if (!ROLES.includes(c.role)) throw bad(`Unknown credit role "${c.role}"`);
    return {
      key: typeof c.key === 'string' && /^(tmdb|tvmaze|wikidata):[A-Za-z0-9_-]+$/.test(c.key) ? c.key : null,
      name, role: c.role, character: optText(c.character, 200) || '', job: optText(c.job, 100) || '',
      photo: httpsOrNull(c.photo), gender: ['female', 'male'].includes(c.gender) ? c.gender : null,
      order: Number.isInteger(c.order) ? c.order : i,
    };
  });
}

function titleOut(t) {
  if (!t) return null;
  return {
    id: t.id, ref: `${t.source}:${t.media_type}:${t.source_id}`, source: t.source, source_id: t.source_id,
    media_type: t.media_type, name: t.name, year: t.year, poster_url: t.poster_url, backdrop_url: t.backdrop_url,
    overview: t.overview, runtime: t.runtime, genres: t.genres || [], credits: t.credits || [],
    original_name: t.original_name || null, hide_upnext: !!t.hide_upnext,
  };
}

const WATCH_COLS = `w.id, w.title_id, w.season, w.episode, w.episode_name, w.watched_on,
  to_char(w.watched_time, 'HH24:MI') as watched_time, w.runtime, w.rating, w.notes, w.is_rewatch, w.created_at, w.updated_at`;

export function createApp({ db, catalog, config = {} }) {
  const limited = (key, opts) => config.rateLimit !== false && auth.tooManyAttempts(key, opts);
  const allowed = (config.allowedEmails || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

  // ---------- data helpers (every query is scoped by user id) ----------
  async function ensureWatchlist(userId, q = db) {
    await q.query(`insert into lists (user_id, name, is_watchlist) values ($1, 'Watchlist', true) on conflict do nothing`, [userId]);
  }

  async function insertTitle(userId, d, q = db) {
    const { rows } = await q.query(
      `insert into titles (user_id, source, source_id, media_type, name, year, poster_url, backdrop_url, overview, runtime, genres, credits, original_name)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)
       on conflict (user_id, source, source_id) do update set updated_at = titles.updated_at
       returning *`,
      [userId, d.source, String(d.source_id), d.media_type, String(d.name).slice(0, 300), d.year ?? null,
        httpsOrNull(d.poster ?? d.poster_url), httpsOrNull(d.backdrop ?? d.backdrop_url), optText(d.overview, 4000),
        optInt(d.runtime, 0, 2000, 'runtime'), (d.genres || []).map(String).slice(0, 20), JSON.stringify(cleanCredits(d.credits || [])),
        d.source === 'tmdb' ? optText(d.original_name, 300) ?? '' : optText(d.original_name, 300)]
    );
    return rows[0];
  }

  /** Resolve {title_id} | {ref, snapshot?} | {manual} to a saved title row for this user. */
  async function ensureTitle(userId, body) {
    if (body.title_id) {
      const { rows } = await db.query('select * from titles where id = $1 and user_id = $2', [body.title_id, userId]);
      if (!rows[0]) throw new HttpError(404, 'Title not found');
      return rows[0];
    }
    if (body.manual) {
      const name = optText(body.manual.name, 300)?.trim();
      if (!name) throw bad('A title name is required');
      const media_type = body.manual.media_type === 'tv' ? 'tv' : 'movie';
      const year = optInt(body.manual.year, 1870, 2100, 'year');
      const { rows } = await db.query(
        `select * from titles where user_id = $1 and source = 'manual' and lower(name) = lower($2) and media_type = $3 and year is not distinct from $4`,
        [userId, name, media_type, year]);
      if (rows[0]) return rows[0];
      return insertTitle(userId, { source: 'manual', source_id: crypto.randomUUID().slice(0, 12), media_type, name, year, runtime: body.manual.runtime, genres: [], credits: [] });
    }
    const { source, media_type, id } = parseRef(body.ref);
    const { rows } = await db.query('select * from titles where user_id = $1 and source = $2 and source_id = $3', [userId, source, id]);
    if (rows[0]) return rows[0];
    let details;
    try {
      details = await catalog.title(body.ref);
    } catch (e) {
      const s = body.snapshot;
      if (!s?.name) throw e;
      details = { ...s, source, source_id: id, media_type, credits: s.credits || [] };
    }
    return insertTitle(userId, { ...details, source, source_id: id, media_type });
  }

  async function priorWatchExists(userId, titleId, season, episode, date, q = db, excludeId = null) {
    const { rows } = await q.query(
      `select 1 from watches where user_id = $1 and title_id = $2 and season is not distinct from $3
       and episode is not distinct from $4 and watched_on <= $5 and ($6::uuid is null or id <> $6) limit 1`,
      [userId, titleId, season, episode, date, excludeId]);
    return rows.length > 0;
  }

  function watchFields(body, partial = false) {
    const out = {};
    if (!partial || 'watched_on' in body) {
      if (!isDate(body.watched_on)) throw bad('watched_on must be a date (YYYY-MM-DD)');
      out.watched_on = body.watched_on;
    }
    if ('watched_time' in body) {
      const t = body.watched_time;
      if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw bad('watched_time must be HH:MM');
      out.watched_time = t || null;
    }
    if ('season' in body) out.season = optInt(body.season, 0, 200, 'season');
    if ('episode' in body) out.episode = optInt(body.episode, 0, 5000, 'episode');
    if ('episode_name' in body) out.episode_name = optText(body.episode_name, 300);
    if ('runtime' in body) out.runtime = optInt(body.runtime, 0, 2000, 'runtime');
    if ('rating' in body) out.rating = optInt(body.rating, 1, 10, 'rating');
    if ('notes' in body) out.notes = optText(body.notes, 10000);
    if ('is_rewatch' in body && body.is_rewatch !== null && body.is_rewatch !== undefined) out.is_rewatch = !!body.is_rewatch;
    return out;
  }

  async function createWatch(userId, title, f, q = db) {
    const runtime = f.runtime !== undefined ? f.runtime : title.runtime ?? null;
    const rewatch = f.is_rewatch ?? (await priorWatchExists(userId, title.id, f.season ?? null, f.episode ?? null, f.watched_on, q));
    const { rows } = await q.query(
      `insert into watches (user_id, title_id, season, episode, episode_name, watched_on, watched_time, runtime, rating, notes, is_rewatch)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [userId, title.id, f.season ?? null, f.episode ?? null, f.episode_name ?? null, f.watched_on, f.watched_time ?? null,
        runtime, f.rating ?? null, f.notes ?? null, rewatch]);
    return rows[0].id;
  }

  async function getWatch(userId, id) {
    const { rows } = await db.query(
      `select ${WATCH_COLS}, to_jsonb(t) - 'user_id' as title from watches w
       join titles t on t.id = w.title_id and t.user_id = w.user_id where w.id = $1 and w.user_id = $2`, [id, userId]);
    if (!rows[0]) throw new HttpError(404, 'Watch not found');
    return { ...rows[0], title: titleOut(rows[0].title) };
  }

  async function listWatches(userId, { q, type, title_id, limit = 50, offset = 0, from, to }) {
    const like = q ? `%${String(q).replace(/[%_\\]/g, (m) => '\\' + m)}%` : null;
    const params = [userId, like, type || null, title_id || null, from || null, to || null, Math.min(+limit || 50, 500), +offset || 0];
    const where = `w.user_id = $1
      and ($2::text is null or t.name ilike $2 or w.notes ilike $2 or w.episode_name ilike $2
           or exists (select 1 from jsonb_array_elements(t.credits) c where c->>'name' ilike $2))
      and ($3::text is null or t.media_type = $3)
      and ($4::uuid is null or w.title_id = $4)
      and ($5::date is null or w.watched_on >= $5) and ($6::date is null or w.watched_on <= $6)`;
    const [{ rows }, count] = await Promise.all([
      db.query(`select ${WATCH_COLS}, to_jsonb(t) - 'user_id' as title from watches w
        join titles t on t.id = w.title_id and t.user_id = w.user_id where ${where}
        order by w.watched_on desc, w.watched_time desc nulls last, w.created_at desc limit $7 offset $8`, params),
      db.query(`select count(*)::int as n from watches w join titles t on t.id = w.title_id and t.user_id = w.user_id where ${where}`, params.slice(0, 6)),
    ]);
    const nq = q ? String(q).toLowerCase() : null;
    return {
      total: count.rows[0].n,
      items: rows.map((r) => {
        const { credits, overview, ...title } = titleOut(r.title);
        const people = nq ? credits.filter((c) => c.name.toLowerCase().includes(nq)).map((c) => c.name) : [];
        return { ...r, title, matched_people: [...new Set(people)].slice(0, 3) };
      }),
    };
  }

  // Per-user caches for heavy read-only results, cleared whenever that user changes anything.
  const userCache = new Map();
  const cached = (userId, key, fn) => {
    let c = userCache.get(userId);
    if (!c) { c = new Map(); userCache.set(userId, c); if (userCache.size > 20) userCache.delete(userCache.keys().next().value); }
    if (!c.has(key)) { const p = Promise.resolve().then(fn); c.set(key, p); p.catch(() => c.delete(key)); }
    return c.get(key);
  };
  const forget = (userId) => userCache.delete(userId);

  /** Lean rows for recaps: each title is loaded once and shared, with only the credits recaps use. */
  function allWatchesForStats(userId) {
    return cached(userId, 'stats', async () => {
      const [t, w] = await Promise.all([
        db.query(`select id, name, media_type, poster_url, year, genres,
            coalesce((select jsonb_agg(jsonb_build_object('key', c->>'key', 'name', c->>'name', 'role', c->>'role',
                'gender', c->>'gender', 'photo', c->>'photo', 'order', (c->>'order')::int))
              from jsonb_array_elements(credits) c
              where c->>'role' in ('director', 'writer', 'creator') or (c->>'role' = 'cast' and coalesce((c->>'order')::int, 99) < 8)), '[]'::jsonb) as credits
          from titles where user_id = $1`, [userId]),
        db.query(`select w.id, w.title_id, w.watched_on, to_char(w.watched_time, 'HH24:MI') as watched_time, w.rating, w.is_rewatch,
            w.season, w.episode, w.time_estimated, coalesce(w.runtime, t.runtime, 0) as runtime
          from watches w join titles t on t.id = w.title_id and t.user_id = w.user_id where w.user_id = $1`, [userId]),
      ]);
      const titles = new Map(t.rows.map((x) => [x.id, x]));
      return w.rows.map(({ title_id, ...x }) => ({ ...x, title: titles.get(title_id) }));
    });
  }

  async function listsFor(userId) {
    await ensureWatchlist(userId);
    const { rows } = await db.query(
      `select l.id, l.name, l.is_watchlist, l.created_at, count(i.title_id)::int as count,
         coalesce((select jsonb_agg(p) from (select t.poster_url as p from list_items i2 join titles t on t.id = i2.title_id
           where i2.list_id = l.id and t.poster_url is not null order by i2.added_at desc limit 4) s), '[]'::jsonb) as posters
       from lists l left join list_items i on i.list_id = l.id
       where l.user_id = $1 group by l.id order by l.is_watchlist desc, l.created_at`, [userId]);
    return rows;
  }

  async function ownedList(userId, id) {
    const { rows } = await db.query('select * from lists where id = $1 and user_id = $2', [id, userId]);
    if (!rows[0]) throw new HttpError(404, 'List not found');
    return rows[0];
  }

  async function titleState(userId, title) {
    if (!title) return { title: null, watches: [], lists: [] };
    const [w, l] = await Promise.all([
      listWatches(userId, { title_id: title.id, limit: 500 }),
      db.query('select list_id from list_items where user_id = $1 and title_id = $2', [userId, title.id]),
    ]);
    return { title: titleOut(title), watches: w.items.map(({ title: _t, matched_people, ...x }) => x), lists: l.rows.map((r) => r.list_id) };
  }

  // ---------- backup ----------
  async function exportData(userId) {
    const [t, w, l, i] = await Promise.all([
      db.query('select * from titles where user_id = $1 order by created_at', [userId]),
      db.query(`select ${WATCH_COLS}, w.time_estimated from watches w where w.user_id = $1 order by watched_on, created_at`, [userId]),
      db.query('select * from lists where user_id = $1 order by created_at', [userId]),
      db.query('select list_id, title_id, added_at from list_items where user_id = $1 order by added_at', [userId]),
    ]);
    return {
      app: 'viewing-journal', version: 1, exported_at: new Date().toISOString(),
      titles: t.rows.map((x) => { const o = titleOut(x); delete o.ref; return o; }),
      watches: w.rows.map(({ id, created_at, updated_at, ...x }) => x),
      lists: l.rows.map((x) => ({ name: x.name, is_watchlist: x.is_watchlist, items: i.rows.filter((r) => r.list_id === x.id).map((r) => ({ title_id: r.title_id, added_at: r.added_at })) })),
    };
  }

  function checkBackup(data) {
    if (!data || data.app !== 'viewing-journal' || !Array.isArray(data.titles) || !Array.isArray(data.watches)) {
      throw bad('This file is not a Viewing Journal backup');
    }
    const titleIds = new Set(data.titles.map((t) => t.id));
    const problems = [];
    data.titles.forEach((t, n) => {
      if (!t.name || !['movie', 'tv'].includes(t.media_type) || !['tmdb', 'tvmaze', 'wikidata', 'manual'].includes(t.source) || !t.source_id) problems.push(`Title ${n + 1} is incomplete`);
    });
    data.watches.forEach((w, n) => {
      if (!titleIds.has(w.title_id)) problems.push(`Watch ${n + 1} points to a missing title`);
      else if (!isDate(w.watched_on)) problems.push(`Watch ${n + 1} has an invalid date`);
    });
    return problems;
  }

  async function importBackup(userId, data, { dryRun }) {
    const problems = checkBackup(data);
    return db.tx(async (q) => {
      const idMap = new Map();
      let newTitles = 0;
      for (const t of data.titles) {
        if (!t.name || !t.source_id) continue;
        const { rows } = await q.query('select id from titles where user_id = $1 and source = $2 and source_id = $3', [userId, t.source, String(t.source_id)]);
        if (rows[0]) idMap.set(t.id, rows[0].id);
        else { newTitles++; if (!dryRun) idMap.set(t.id, (await insertTitle(userId, t, q)).id); else idMap.set(t.id, null); }
      }
      let added = 0, duplicates = 0;
      for (const w of data.watches) {
        if (!idMap.has(w.title_id) || !isDate(w.watched_on)) continue;
        const tid = idMap.get(w.title_id);
        if (tid) {
          const { rows } = await q.query(
            `select 1 from watches where user_id = $1 and title_id = $2 and watched_on = $3 and season is not distinct from $4 and episode is not distinct from $5 limit 1`,
            [userId, tid, w.watched_on, w.season ?? null, w.episode ?? null]);
          if (rows.length) { duplicates++; continue; }
        }
        added++;
        if (!dryRun) {
          const f = watchFields({ ...w, is_rewatch: !!w.is_rewatch });
          const id = await createWatch(userId, { id: tid, runtime: null }, { ...f, runtime: f.runtime ?? null }, q);
          if (w.time_estimated) await q.query('update watches set time_estimated = true where id = $1 and user_id = $2', [id, userId]);
        }
      }
      let listItems = 0;
      for (const l of data.lists || []) {
        if (!l?.name) continue;
        let listId = null;
        if (!dryRun) {
          if (l.is_watchlist) { await ensureWatchlist(userId, q); listId = (await q.query('select id from lists where user_id = $1 and is_watchlist', [userId])).rows[0].id; }
          else listId = (await q.query(`insert into lists (user_id, name) values ($1, $2) on conflict (user_id, name) do update set name = excluded.name returning id`, [userId, String(l.name).slice(0, 120)])).rows[0].id;
        }
        for (const it of l.items || []) {
          if (!idMap.has(it.title_id)) continue;
          listItems++;
          if (!dryRun) await q.query('insert into list_items (list_id, title_id, user_id) values ($1, $2, $3) on conflict do nothing', [listId, idMap.get(it.title_id), userId]);
        }
      }
      return { titles: data.titles.length, newTitles, watches: added, duplicates, lists: (data.lists || []).length, listItems, problems: problems.slice(0, 50) };
    });
  }

  // ---------- Google Docs / text import ----------
  async function matchTitle(row) {
    const res = await catalog.search(row.title, row.media_hint || undefined);
    let cands = res.titles.slice(0, 8);
    if (row.media_hint) cands = cands.filter((c) => c.media_type === row.media_hint).concat(cands.filter((c) => c.media_type !== row.media_hint));
    const nt = norm(row.title);
    const exact = cands.filter((c) => norm(c.name) === nt);
    const yearHit = row.year ? exact.filter((c) => c.year === row.year) : exact;
    const flags = [];
    let match = null;
    if (yearHit.length === 1) match = yearHit[0];
    else if (yearHit.length > 1) { match = yearHit[0]; flags.push('ambiguous_title'); }
    else if (exact.length) { match = exact[0]; flags.push(row.year ? 'year_mismatch' : 'ambiguous_title'); }
    else if (cands.length) { match = cands[0]; flags.push('ambiguous_title'); }
    else flags.push('no_match');
    const slim = (c) => ({ ref: c.ref, name: c.name, year: c.year, media_type: c.media_type, poster: c.poster });
    return { match: match ? slim(match) : null, candidates: cands.slice(0, 6).map(slim), flags };
  }

  async function previewText(userId, text, order) {
    const { rows, format } = parseImportText(text, { order, today: new Date().toISOString().slice(0, 10) });
    if (rows.length > 2000) throw bad('Please import at most 2,000 rows at a time');
    const uniq = [...new Set(rows.filter((r) => r.title).map((r) => `${r.media_hint || ''}|${r.year || ''}|${r.title}`))];
    const results = new Map();
    await mapLimit(uniq, 4, async (k) => {
      const [media_hint, year, title] = k.split('|');
      try { results.set(k, await matchTitle({ title, media_hint: media_hint || null, year: year ? +year : null })); }
      catch { results.set(k, { match: null, candidates: [], flags: ['catalog_error'] }); }
    });
    // Mark rows that are already in the journal.
    const { rows: existing } = await db.query(
      `select t.source || ':' || t.media_type || ':' || t.source_id as ref, w.watched_on, w.season, w.episode
       from watches w join titles t on t.id = w.title_id and t.user_id = w.user_id where w.user_id = $1`, [userId]);
    const seen = new Set(existing.map((e) => `${e.ref}|${e.watched_on}|${e.season ?? ''}|${e.episode ?? ''}`));
    return {
      format,
      rows: rows.map((r) => {
        const m = r.title ? results.get(`${r.media_hint || ''}|${r.year || ''}|${r.title}`) : { match: null, candidates: [], flags: [] };
        const flags = [...r.flags, ...m.flags];
        if (m.match && r.date && seen.has(`${m.match.ref}|${r.date}|${r.season ?? ''}|${r.episode ?? ''}`)) flags.push('duplicate');
        return { ...r, match: m.match, candidates: m.candidates, flags };
      }),
    };
  }

  async function commitRows(userId, rows, { skipDuplicates = false } = {}) {
    if (!Array.isArray(rows) || !rows.length) throw bad('Nothing to import');
    if (rows.length > 2000) throw bad('Please import at most 2,000 rows at a time');
    const fields = rows.map((r, i) => {
      try { return watchFields(r); } catch (e) { throw bad(`Row ${i + 1}: ${e.message}`); }
    });
    const keys = [...new Set(rows.map((r) => r.ref || `manual|${r.manual?.media_type}|${r.manual?.name}|${r.manual?.year ?? ''}`))];
    const titles = new Map();
    await mapLimit(keys, 3, async (k) => {
      const r = rows.find((x) => (x.ref || `manual|${x.manual?.media_type}|${x.manual?.name}|${x.manual?.year ?? ''}`) === k);
      titles.set(k, await ensureTitle(userId, r.ref ? { ref: r.ref, snapshot: r.snapshot } : { manual: r.manual }));
    });
    const order = rows.map((r, i) => i).sort((a, b) => (fields[a].watched_on < fields[b].watched_on ? -1 : fields[a].watched_on > fields[b].watched_on ? 1 : 0));
    let created = 0, skipped = 0;
    await db.tx(async (q) => {
      for (const i of order) {
        const r = rows[i];
        const t = titles.get(r.ref || `manual|${r.manual?.media_type}|${r.manual?.name}|${r.manual?.year ?? ''}`);
        const f = fields[i];
        if (skipDuplicates) {
          const { rows: dup } = await q.query(
            `select 1 from watches where user_id = $1 and title_id = $2 and watched_on = $3 and season is not distinct from $4
               and episode is not distinct from $5 and (watched_time is null or $6::time is null or watched_time = $6::time) limit 1`,
            [userId, t.id, f.watched_on, f.season ?? null, f.episode ?? null, f.watched_time ?? null]);
          if (dup.length) { skipped++; continue; }
        }
        await createWatch(userId, t, f, q);
        created++;
      }
    });
    return { created, skipped, titles: titles.size };
  }

  // ---------- routing ----------
  const routes = [];
  const route = (method, pattern, handler, opts = { auth: true }) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, handler, opts });
  };
  const open = { auth: false };

  route('GET', '/api/health', async () => ({ ok: true, catalog: catalog.status() }), open);
  route('GET', '/api/me', async ({ user }) => ({ user, catalog: catalog.status() }), open);

  route('POST', '/api/auth/signup', async ({ body, req, res, secure }) => {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Enter a valid email address');
    if (password.length < 10) throw bad('Use a password of at least 10 characters');
    if (limited('signup:' + (req.socket.remoteAddress || ''))) throw new HttpError(429, 'Too many attempts. Try again later.');
    if (allowed.length) { if (!allowed.includes(email)) throw new HttpError(403, 'This email is not allowed to create an account here'); }
    else {
      const { rows } = await db.query('select count(*)::int as n from users');
      if (rows[0].n > 0) throw new HttpError(403, 'Sign-ups are closed. This journal already has an owner.');
    }
    const hash = await auth.hashPassword(password);
    let user;
    try {
      user = (await db.query('insert into users (email, password_hash) values ($1, $2) returning id, email', [email, hash])).rows[0];
    } catch (e) {
      if (String(e.message).includes('duplicate') || e.code === '23505') throw new HttpError(409, 'An account with this email already exists');
      throw e;
    }
    await ensureWatchlist(user.id);
    const token = await auth.createSession(db, user.id, req.headers['user-agent']);
    res.setHeader('Set-Cookie', auth.sessionCookie(token, { secure }));
    return { user };
  }, open);

  route('POST', '/api/auth/login', async ({ body, req, res, secure }) => {
    const email = String(body.email || '').trim().toLowerCase();
    if (limited('login:' + email) || limited('ip:' + (req.socket.remoteAddress || ''), { max: 40 })) {
      throw new HttpError(429, 'Too many sign-in attempts. Try again in 15 minutes.');
    }
    const { rows } = await db.query('select id, email, password_hash from users where email = $1', [email]);
    const ok = rows[0] && (await auth.verifyPassword(String(body.password || ''), rows[0].password_hash));
    if (!ok) throw new HttpError(401, 'Email or password is incorrect');
    const token = await auth.createSession(db, rows[0].id, req.headers['user-agent']);
    res.setHeader('Set-Cookie', auth.sessionCookie(token, { secure }));
    return { user: { id: rows[0].id, email: rows[0].email } };
  }, open);

  route('POST', '/api/auth/logout', async ({ req, res, secure }) => {
    await auth.destroySession(db, req);
    res.setHeader('Set-Cookie', auth.clearCookie({ secure }));
    return { ok: true };
  }, open);

  route('POST', '/api/auth/password', async ({ body, req, user }) => {
    const password = String(body.password || '');
    if (password.length < 10) throw bad('Use a password of at least 10 characters');
    await db.query('update users set password_hash = $2 where id = $1', [user.id, await auth.hashPassword(password)]);
    // Sign out every other device; this one stays signed in.
    const token = auth.parseCookies(req.headers.cookie).vj_session;
    await db.query(`delete from sessions where user_id = $1 and token_hash <> encode(sha256(convert_to($2, 'UTF8')), 'hex')`, [user.id, token]);
    return { ok: true };
  });

  route('GET', '/api/auth/signup-open', async () => {
    if (allowed.length) return { open: true, restricted: true };
    const { rows } = await db.query('select count(*)::int as n from users');
    return { open: rows[0].n === 0 };
  }, open);

  // Catalogue (proxied so credentials stay on the server)
  route('GET', '/api/catalog/search', async ({ query }) => catalog.search(query.q, ['movie', 'tv'].includes(query.type) ? query.type : undefined));
  route('GET', '/api/catalog/title', async ({ query, user }) => {
    const { source, id } = parseRef(query.ref);
    const { rows } = await db.query('select * from titles where user_id = $1 and source = $2 and source_id = $3', [user.id, source, id]);
    let details = null, catalogError = null;
    try { details = source === 'manual' ? null : await catalog.title(query.ref); }
    catch (e) { if (!rows[0]) throw e; catalogError = e.message; }
    if (!details && !rows[0]) throw new HttpError(404, 'Title not found');
    if (details && rows[0] && rows[0].original_name == null) {
      rows[0].original_name = details.original_name || '';
      await db.query('update titles set original_name = $3 where id = $1 and user_id = $2', [rows[0].id, user.id, rows[0].original_name]);
    }
    return { details, catalogError, ...(await titleState(user.id, rows[0])) };
  });
  route('GET', '/api/catalog/season', async ({ query }) => catalog.season(query.ref, optInt(query.season, 0, 200, 'season') ?? 1));
  route('GET', '/api/catalog/person', async ({ query, user }) => {
    const person = await catalog.person(query.key);
    const { rows } = await db.query(
      `select t.source || ':' || t.media_type || ':' || t.source_id as ref, count(distinct w.id)::int as watches,
         coalesce(array_agg(distinct li.list_id) filter (where li.list_id is not null), '{}') as lists
       from titles t left join watches w on w.title_id = t.id left join list_items li on li.title_id = t.id
       where t.user_id = $1 group by t.id`, [user.id]);
    const mine = new Map(rows.map((r) => [r.ref, r]));
    person.credits = person.credits.map((c) => ({ ...c, watches: mine.get(c.ref)?.watches || 0, lists: mine.get(c.ref)?.lists || [] }));
    return person;
  });

  route('GET', '/api/catalog/providers', async ({ query }) => ({ providers: await catalog.providers(query.ref).catch(() => null) }));

  // Fill in original-language titles for saved TMDB titles, a batch at a time.
  route('POST', '/api/titles/fill-original', async ({ body, user }) => {
    const limit = Math.min(optInt(body.limit, 1, 300, 'limit') ?? 100, 300);
    const { rows } = await db.query(`select id, source, media_type, source_id from titles where user_id = $1 and source = 'tmdb' and original_name is null limit $2`, [user.id, limit]);
    let filled = 0;
    await mapLimit(rows, 4, async (t) => {
      let o = '';
      try { o = (await catalog.title(`tmdb:${t.media_type}:${t.source_id}`)).original_name || ''; } catch (e) { if (e.status !== 404) return; }
      await db.query('update titles set original_name = $3 where id = $1 and user_id = $2', [t.id, user.id, o]);
      if (o) filled++;
    });
    const left = await db.query(`select count(*)::int as n from titles where user_id = $1 and source = 'tmdb' and original_name is null`, [user.id]);
    return { checked: rows.length, filled, remaining: left.rows[0].n };
  });

  // Saved titles
  route('POST', '/api/titles', async ({ body, user }) => ({ title: titleOut(await ensureTitle(user.id, body)) }));
  route('GET', '/api/titles/:id', async ({ params, user }) => {
    const { rows } = await db.query('select * from titles where id = $1 and user_id = $2', [params.id, user.id]);
    if (!rows[0]) throw new HttpError(404, 'Title not found');
    return titleState(user.id, rows[0]);
  });
  route('PATCH', '/api/titles/:id', async ({ params, body, user }) => {
    const sets = [], vals = [params.id, user.id];
    const add = (col, v, cast = '') => { vals.push(v); sets.push(`${col} = $${vals.length}${cast}`); };
    if ('credits' in body) add('credits', JSON.stringify(cleanCredits(body.credits)), '::jsonb');
    if ('runtime' in body) add('runtime', optInt(body.runtime, 0, 2000, 'runtime'));
    if ('year' in body) add('year', optInt(body.year, 1870, 2100, 'year'));
    if ('genres' in body) add('genres', (Array.isArray(body.genres) ? body.genres : []).map((g) => String(g).trim()).filter(Boolean).slice(0, 20));
    if ('name' in body) { const n = optText(body.name, 300)?.trim(); if (!n) throw bad('Name cannot be empty'); add('name', n); }
    if ('hide_upnext' in body) add('hide_upnext', !!body.hide_upnext);
    if (!sets.length) throw bad('Nothing to update');
    const { rows } = await db.query(`update titles set ${sets.join(', ')}, updated_at = now() where id = $1 and user_id = $2 returning *`, vals);
    if (!rows[0]) throw new HttpError(404, 'Title not found');
    return { title: titleOut(rows[0]) };
  });

  // Watches
  route('GET', '/api/watches', async ({ query, user }) => listWatches(user.id, query));
  route('POST', '/api/watches', async ({ body, user }) => {
    const f = watchFields(body);
    const title = await ensureTitle(user.id, body);
    return { watch: await getWatch(user.id, await createWatch(user.id, title, f)) };
  });
  route('GET', '/api/watches/:id', async ({ params, user }) => ({ watch: await getWatch(user.id, params.id) }));
  route('PATCH', '/api/watches/:id', async ({ params, body, user }) => {
    const f = watchFields(body, true);
    if ('watched_time' in f || 'watched_on' in f) f.time_estimated = false;
    const keys = Object.keys(f);
    if (!keys.length) throw bad('Nothing to update');
    const vals = [params.id, user.id, ...keys.map((k) => f[k])];
    const { rows } = await db.query(
      `update watches set ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = now() where id = $1 and user_id = $2 returning id`, vals);
    if (!rows[0]) throw new HttpError(404, 'Watch not found');
    return { watch: await getWatch(user.id, params.id) };
  });
  route('DELETE', '/api/watches/:id', async ({ params, user }) => {
    const { rows } = await db.query('delete from watches where id = $1 and user_id = $2 returning id', [params.id, user.id]);
    if (!rows[0]) throw new HttpError(404, 'Watch not found');
    return { ok: true };
  });

  // Re-read saved times for a date range as another time zone (e.g. viewing done in Hong Kong saved as London time).
  route('POST', '/api/watches/retime', async ({ body, user }) => {
    const { from, to } = body;
    const zone = /^[A-Za-z_]+\/[A-Za-z_]+$/;
    if (!isDate(from) || !isDate(to) || from > to) throw bad('Give a valid date range');
    if (!zone.test(body.savedAs || '') || !zone.test(body.actual || '')) throw bad('Give time zones like Europe/London');
    const { rows } = await db.query(
      `with moved as (
         select id, ((watched_on + watched_time) at time zone $4) at time zone $5 as local
         from watches where user_id = $1 and watched_time is not null and watched_on between $2 and $3)
       update watches w set watched_on = moved.local::date, watched_time = moved.local::time, updated_at = now()
       from moved where w.id = moved.id and w.user_id = $1 returning w.id`,
      [user.id, from, to, body.savedAs, body.actual]);
    return { changed: rows.length };
  });

  // Mark imported round-hour times (placeholders such as broadcast times) as estimated, so "When you watch" ignores them.
  route('POST', '/api/watches/estimated-times', async ({ body, user }) => {
    if (!isDate(body.importedOn)) throw bad('Give the import date');
    const { rows } = await db.query(
      `update watches set time_estimated = $3 where user_id = $1 and watched_time is not null and extract(minute from watched_time) = 0
         and created_at >= $2::date and created_at < $2::date + 1 returning id`, [user.id, body.importedOn, body.estimated !== false]);
    return { changed: rows.length };
  });

  // Home: recent activity, this month, next episodes
  route('GET', '/api/home', async ({ user, query }) => {
    const today = isDate(query.today) ? query.today : new Date().toISOString().slice(0, 10);
    const [recent, next, all] = await Promise.all([
      listWatches(user.id, { limit: 12 }),
      db.query(
        `select distinct on (w.title_id) w.title_id, w.season, w.episode, w.watched_on, to_jsonb(t) - 'user_id' as title
         from watches w join titles t on t.id = w.title_id and t.user_id = w.user_id
         where w.user_id = $1 and t.media_type = 'tv' and w.episode is not null
         order by w.title_id, w.watched_on desc, w.season desc, w.episode desc`, [user.id]),
      allWatchesForStats(user.id),
    ]);
    const month = computeRecap(all, { period: 'month', year: +today.slice(0, 4), month: +today.slice(5, 7) });
    return {
      glance: { 14: computeGlance(all, { today, days: 14 }), 30: computeGlance(all, { today, days: 30 }) },
      lastExportAt: (await db.query('select last_export_at from users where id = $1', [user.id])).rows[0]?.last_export_at || null,
      totalWatches: all.length,
      recent: recent.items,
      upNext: next.rows.sort((a, b) => (a.watched_on < b.watched_on ? 1 : -1)).slice(0, 8)
        .map((r) => ({ title: titleOut(r.title), last: { season: r.season, episode: r.episode, watched_on: r.watched_on } })),
      month: { range: month.range, totals: month.totals },
      lists: await listsFor(user.id),
    };
  });

  // Episode tracking: up next (episodes behind) and upcoming schedule
  route('GET', '/api/tracking', async ({ user, query }) => {
    const today = isDate(query.today) ? query.today : new Date().toISOString().slice(0, 10);
    return cached(user.id, `tracking|${today}`, async () => {
      // Shows watched in the last two years (most recent first), plus TV on your lists.
      const { rows: shows } = await db.query(
        `select t.*, (select max(watched_on) from watches w where w.title_id = t.id) as last_on,
                (select max(season) from watches w where w.title_id = t.id and w.episode is not null) as max_season
         from titles t where t.user_id = $1 and t.media_type = 'tv' and t.source <> 'manual' and not t.hide_upnext
           and ((select max(watched_on) from watches w where w.title_id = t.id) >= ($2::date - interval '2 years')
                or exists (select 1 from list_items i where i.title_id = t.id))
         order by last_on desc nulls last limit 36`, [user.id, today]);
      const ids = shows.map((t) => t.id);
      const { rows: ws } = ids.length ? await db.query(
        `select title_id, season, episode, watched_on from watches where user_id = $1 and title_id = any($2::uuid[]) and episode is not null`, [user.id, ids]) : { rows: [] };
      let failed = 0;
      const input = (await mapLimit(shows, 4, async (t) => {
        const title = titleOut(t);
        try {
          let fromSeason = t.max_season || 1;
          if (!t.max_season) {
            const d = await catalog.title(title.ref);
            fromSeason = Math.max(1, ...(d.seasons || []).filter((x) => x.number > 0).map((x) => x.number));
          }
          const { network, episodes, earlierAired } = await catalog.episodes(title.ref, { fromSeason });
          return { title, network, episodes, earlierAired: earlierAired || 0, watches: ws.filter((w) => w.title_id === t.id) };
        } catch { failed++; return null; }
      })).filter(Boolean);
      return { ...computeTracking(input, { today, days: 14 }), failed };
    });
  });

  // Lists
  route('GET', '/api/lists', async ({ user }) => ({ lists: await listsFor(user.id) }));
  route('POST', '/api/lists', async ({ body, user }) => {
    const name = optText(body.name, 120)?.trim();
    if (!name) throw bad('Give the list a name');
    try {
      const { rows } = await db.query('insert into lists (user_id, name) values ($1, $2) returning *', [user.id, name]);
      return { list: rows[0] };
    } catch (e) { if (e.code === '23505' || /duplicate/.test(e.message)) throw new HttpError(409, 'You already have a list with that name'); throw e; }
  });
  route('GET', '/api/lists/:id', async ({ params, user }) => {
    const list = await ownedList(user.id, params.id);
    const { rows } = await db.query(
      `select i.added_at, to_jsonb(t) - 'user_id' as title,
         (select count(*)::int from watches w where w.title_id = t.id and w.user_id = $2) as watches,
         (select max(rating) from watches w where w.title_id = t.id and w.user_id = $2) as best_rating
       from list_items i join titles t on t.id = i.title_id and t.user_id = i.user_id
       where i.list_id = $1 and i.user_id = $2 order by i.added_at desc`, [list.id, user.id]);
    return { list, items: rows.map((r) => ({ ...r, title: titleOut(r.title) })) };
  });
  route('PATCH', '/api/lists/:id', async ({ params, body, user }) => {
    const list = await ownedList(user.id, params.id);
    if (list.is_watchlist) throw bad('The Watchlist cannot be renamed');
    const name = optText(body.name, 120)?.trim();
    if (!name) throw bad('Give the list a name');
    const { rows } = await db.query('update lists set name = $3 where id = $1 and user_id = $2 returning *', [list.id, user.id, name]);
    return { list: rows[0] };
  });
  route('DELETE', '/api/lists/:id', async ({ params, user }) => {
    const list = await ownedList(user.id, params.id);
    if (list.is_watchlist) throw bad('The Watchlist cannot be deleted');
    await db.query('delete from lists where id = $1 and user_id = $2', [list.id, user.id]);
    return { ok: true };
  });
  route('POST', '/api/lists/:id/items', async ({ params, body, user }) => {
    const list = await ownedList(user.id, params.id);
    const title = await ensureTitle(user.id, body);
    await db.query('insert into list_items (list_id, title_id, user_id) values ($1, $2, $3) on conflict do nothing', [list.id, title.id, user.id]);
    return { ok: true, title: titleOut(title) };
  });
  route('DELETE', '/api/lists/:id/items/:titleId', async ({ params, user }) => {
    const list = await ownedList(user.id, params.id);
    await db.query('delete from list_items where list_id = $1 and title_id = $2 and user_id = $3', [list.id, params.titleId, user.id]);
    return { ok: true };
  });

  // Recaps
  route('GET', '/api/recap', async ({ query, user }) => {
    const period = ['month', 'year', 'all'].includes(query.period) ? query.period : 'month';
    const now = new Date();
    const year = optInt(query.year, 1900, 2200, 'year') ?? now.getUTCFullYear();
    const month = optInt(query.month, 1, 12, 'month') ?? now.getUTCMonth() + 1;
    const all = await allWatchesForStats(user.id);
    const years = [...new Set(all.map((w) => +w.watched_on.slice(0, 4)))].sort();
    return { ...computeRecap(all, { period, year, month }), years };
  });

  // Backups and imports
  route('GET', '/api/export', async ({ user, res }) => {
    await db.query('update users set last_export_at = now() where id = $1', [user.id]);
    res.setHeader('Content-Disposition', `attachment; filename="viewing-journal-${new Date().toISOString().slice(0, 10)}.json"`);
    return exportData(user.id);
  });
  route('POST', '/api/import/json/preview', async ({ body, user }) => importBackup(user.id, body.data, { dryRun: true }));
  route('POST', '/api/import/json/commit', async ({ body, user }) => importBackup(user.id, body.data, { dryRun: false }));
  route('POST', '/api/import/text/preview', async ({ body, user }) => previewText(user.id, body.text, body.order === 'mdy' ? 'mdy' : 'dmy'));
  route('POST', '/api/import/text/commit', async ({ body, user }) => commitRows(user.id, body.rows, { skipDuplicates: !!body.skipDuplicates }));
  route('POST', '/api/import/watchlist', async ({ body, user }) => {
    const items = Array.isArray(body.items) ? body.items.slice(0, 500) : [];
    await ensureWatchlist(user.id);
    const wl = (await db.query('select id from lists where user_id = $1 and is_watchlist', [user.id])).rows[0].id;
    let added = 0, failed = 0;
    await mapLimit(items, 3, async (it) => {
      try {
        const t = await ensureTitle(user.id, it.ref ? { ref: it.ref, snapshot: it.snapshot } : { manual: it.manual });
        const { rows } = await db.query('insert into list_items (list_id, title_id, user_id) values ($1, $2, $3) on conflict do nothing returning title_id', [wl, t.id, user.id]);
        added += rows.length;
      } catch { failed++; }
    });
    return { added, failed };
  });

  // ---------- HTTP plumbing ----------
  const STATIC_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon' };
  const CSP = "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

  function serveStatic(req, res, pathname) {
    let file = path.normalize(path.join(PUBLIC, decodeURIComponent(pathname)));
    if (!file.startsWith(PUBLIC)) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html');
    const ext = path.extname(file);
    res.writeHead(200, {
      'Content-Type': STATIC_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache', 'Last-Modified': fs.statSync(file).mtime.toUTCString(),
      'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
    });
    fs.createReadStream(file).pipe(res);
  }

  function readBody(req, limit = 8 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Request too large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(bad('Invalid JSON')); }
      });
      req.on('error', reject);
    });
  }

  return async function handler(req, res) {
    const url = new URL(req.url, 'http://local');
    const secure = config.secureCookies ?? (req.headers['x-forwarded-proto'] === 'https' || !!req.socket.encrypted);
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
      return serveStatic(req, res, url.pathname);
    }
    const json = (status, obj) => {
      if (res.headersSent) return;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify(obj));
    };
    try {
      const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
      if (!r) throw new HttpError(404, 'Not found');
      if (req.method !== 'GET') {
        // CSRF defence: JSON-only bodies plus a same-origin check.
        if (!/application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Send JSON');
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Cross-site request blocked');
      }
      const m = r.re.exec(url.pathname);
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      if (Object.values(params).some((v) => !/^[0-9a-f-]{36}$/i.test(v))) throw new HttpError(404, 'Not found');
      const user = await auth.userFromRequest(db, req);
      if (r.opts.auth && !user) throw new HttpError(401, 'Please sign in');
      const body = req.method === 'GET' ? {} : await readBody(req);
      const out = await r.handler({ req, res, body, params, query: Object.fromEntries(url.searchParams), user, secure });
      if (req.method !== 'GET' && user) forget(user.id);
      json(200, out);
    } catch (e) {
      const status = e instanceof HttpError || e instanceof CatalogError ? e.status : e.status || 500;
      if (status >= 500 && !(e instanceof CatalogError)) console.error(e);
      json(status, { error: status >= 500 && !(e instanceof CatalogError) ? 'Something went wrong on the server' : e.message });
    }
  };
}
