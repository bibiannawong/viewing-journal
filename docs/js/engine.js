// The journal's logic, running in the browser against the local copy of your data
// (store.js). It answers the same calls the old server did, so the screens are unchanged.
import * as store from './store.js';
import { remote, setToken, deviceLabel } from './remote.js';
import { createCatalog } from './catalog/index.js';
import { CatalogError, norm, parseRef, mapLimit, setPersistentCache } from './catalog/util.js';
import { tmdbProxyFetch } from './catalog/proxy.js';
import { computeRecap } from './logic/recap.js';
import { parseImportText } from './logic/importer.js';
import { computeTracking, computeGlance } from './logic/tracking.js';
import { computeBadges, computeRewatches, computeCountries, computeTaste, computeMoods, monthChallenges, pickFilter, MOOD_KEYS } from './logic/fun.js';

const ROLES = ['cast', 'director', 'writer', 'creator'];
const WATCHLIST_ID = 'watchlist';

export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (msg) => new ApiError(400, msg);
const notFound = (msg) => new ApiError(404, msg);

// ---------------------------------------------------------------- catalogue
let catalog = null;
let catalogMode = null;
function getCatalog() {
  const mode = store.syncStatus().tmdb ? 'tmdb' : 'free';
  if (!catalog || mode !== catalogMode) {
    catalogMode = mode;
    setPersistentCache(store.catalogCache);
    catalog = createCatalog({ tmdbKey: mode === 'tmdb' ? 'proxy' : null, tmdbOpts: { fetchImpl: tmdbProxyFetch } });
  }
  return catalog;
}
const catalogStatus = () => getCatalog().status();

// ---------------------------------------------------------------- validation helpers
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().startsWith(s);
const optInt = (v, lo, hi, name) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${name} must be a whole number from ${lo} to ${hi}`);
  return n;
};
const optText = (v, max) => (v == null || v === '' ? null : String(v).slice(0, max));
const httpsOrNull = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u.slice(0, 600) : null);
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nowIso = () => new Date().toISOString();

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

const refOf = (t) => `${t.source}:${t.media_type}:${t.source_id}`;
function titleOut(t) {
  if (!t) return null;
  return {
    id: t.id, ref: refOf(t), source: t.source, source_id: t.source_id,
    media_type: t.media_type, name: t.name, year: t.year ?? null, poster_url: t.poster_url || null, backdrop_url: t.backdrop_url || null,
    overview: t.overview || null, runtime: t.runtime ?? null, genres: t.genres || [], credits: t.credits || [],
    original_name: t.original_name || null, hide_upnext: !!t.hide_upnext,
    countries: Array.isArray(t.countries) ? t.countries : null, language: t.language || null,
  };
}

// ---------------------------------------------------------------- indexes (rebuilt when data changes)
let idx = null, idxVer = -1;
function index() {
  if (idx && idxVer === store.version()) return idx;
  const byRef = new Map(), watchesByTitle = new Map(), itemsByTitle = new Map(), itemsByList = new Map();
  for (const t of store.all('Titles')) byRef.set(refOf(t), t);
  for (const w of store.all('Watches')) {
    if (!watchesByTitle.has(w.title_id)) watchesByTitle.set(w.title_id, []);
    watchesByTitle.get(w.title_id).push(w);
  }
  for (const i of store.all('ListItems')) {
    if (!itemsByTitle.has(i.title_id)) itemsByTitle.set(i.title_id, []);
    itemsByTitle.get(i.title_id).push(i);
    if (!itemsByList.has(i.list_id)) itemsByList.set(i.list_id, []);
    itemsByList.get(i.list_id).push(i);
  }
  idx = { byRef, watchesByTitle, itemsByTitle, itemsByList, cache: new Map() };
  idxVer = store.version();
  return idx;
}
const memoIdx = (key, fn) => { const c = index().cache; if (!c.has(key)) c.set(key, fn()); return c.get(key); };

const watchSort = (a, b) => (a.watched_on < b.watched_on ? 1 : a.watched_on > b.watched_on ? -1
  : (a.watched_time || '') < (b.watched_time || '') ? 1 : (a.watched_time || '') > (b.watched_time || '') ? -1
    : (a.created_at || '') < (b.created_at || '') ? 1 : -1);

function watchOut(w) {
  return {
    id: w.id, title_id: w.title_id, season: w.season ?? null, episode: w.episode ?? null, episode_name: w.episode_name || null,
    watched_on: w.watched_on, watched_time: w.watched_time || null, runtime: w.runtime ?? null, rating: w.rating ?? null,
    notes: w.notes || null, is_rewatch: !!w.is_rewatch, mood: w.mood || null, created_at: w.created_at, updated_at: w.updated_at,
  };
}

// ---------------------------------------------------------------- data helpers
function ensureWatchlist(changes) {
  if (store.byId('Lists', WATCHLIST_ID)) return;
  const rec = { id: WATCHLIST_ID, name: 'Watchlist', is_watchlist: true };
  if (changes) changes.push({ table: 'Lists', record: rec });
  else store.put('Lists', rec);
}

function newTitleRecord(d) {
  return {
    id: store.newId(), source: d.source, source_id: String(d.source_id), media_type: d.media_type,
    name: String(d.name).slice(0, 300), year: d.year ?? null,
    poster_url: httpsOrNull(d.poster ?? d.poster_url), backdrop_url: httpsOrNull(d.backdrop ?? d.backdrop_url),
    overview: optText(d.overview, 4000), runtime: optInt(d.runtime, 0, 2000, 'runtime'),
    genres: (d.genres || []).map(String).slice(0, 20), credits: cleanCredits(d.credits || []),
    original_name: d.source === 'tmdb' ? optText(d.original_name, 300) ?? '' : optText(d.original_name, 300),
    hide_upnext: false,
    countries: Array.isArray(d.countries) ? d.countries.filter((c) => /^[A-Z]{2}$/.test(c)).slice(0, 6) : null,
    language: typeof d.language === 'string' && /^[a-z]{2,3}$/.test(d.language) ? d.language : null,
  };
}

/** Resolve {title_id} | {ref, snapshot?} | {manual} to a saved title (saving it if new). */
async function ensureTitle(body, pending) {
  if (body.title_id) {
    const t = store.byId('Titles', body.title_id);
    if (!t) throw notFound('Title not found');
    return t;
  }
  if (body.manual) {
    const name = optText(body.manual.name, 300)?.trim();
    if (!name) throw bad('A title name is required');
    const media_type = body.manual.media_type === 'tv' ? 'tv' : 'movie';
    const year = optInt(body.manual.year, 1870, 2100, 'year');
    const hit = store.rows('Titles').concat(pending ? pending.titles : []).find((t) => t.source === 'manual' && t.name.toLowerCase() === name.toLowerCase() && t.media_type === media_type && (t.year ?? null) === year);
    if (hit) return hit;
    const rec = newTitleRecord({ source: 'manual', source_id: store.newId().slice(0, 12), media_type, name, year, runtime: body.manual.runtime, genres: [], credits: [] });
    return saveNewTitle(rec, pending);
  }
  const { source, media_type, id } = parseRef(body.ref);
  const ref = `${source}:${media_type}:${id}`;
  const existing = index().byRef.get(ref) || (pending && pending.titles.find((t) => refOf(t) === ref));
  if (existing) return existing;
  let details;
  try {
    details = await getCatalog().title(ref);
  } catch (e) {
    const s = body.snapshot;
    if (!s?.name) throw e;
    details = { ...s, credits: s.credits || [] };
  }
  const again = index().byRef.get(ref) || (pending && pending.titles.find((t) => refOf(t) === ref));
  if (again) return again;
  return saveNewTitle(newTitleRecord({ ...details, source, source_id: id, media_type }), pending);
}
async function saveNewTitle(rec, pending) {
  if (pending) { pending.titles.push(rec); return rec; }
  await store.put('Titles', rec);
  return store.byId('Titles', rec.id);
}

function priorWatchExists(titleId, season, episode, date, excludeId = null, extra = []) {
  const ws = (index().watchesByTitle.get(titleId) || []).concat(extra.filter((w) => w.title_id === titleId));
  return ws.some((w) => (w.season ?? null) === (season ?? null) && (w.episode ?? null) === (episode ?? null) && w.watched_on <= date && w.id !== excludeId);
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
  if ('mood' in body) {
    if (body.mood && !MOOD_KEYS.includes(body.mood)) throw bad('Unknown mood');
    out.mood = body.mood || null;
  }
  return out;
}

function newWatchRecord(title, f, extra = []) {
  const runtime = f.runtime !== undefined ? f.runtime : title.runtime ?? null;
  const rewatch = f.is_rewatch ?? priorWatchExists(title.id, f.season ?? null, f.episode ?? null, f.watched_on, null, extra);
  return {
    id: store.newId(), title_id: title.id, season: f.season ?? null, episode: f.episode ?? null, episode_name: f.episode_name ?? null,
    watched_on: f.watched_on, watched_time: f.watched_time ?? null, runtime, rating: f.rating ?? null, notes: f.notes ?? null,
    is_rewatch: rewatch, time_estimated: !!f.time_estimated, mood: f.mood ?? null,
  };
}

function getWatch(id) {
  const w = store.byId('Watches', id);
  const t = w && store.byId('Titles', w.title_id);
  if (!w || !t) throw notFound('Watch not found');
  return { ...watchOut(w), title: titleOut(t) };
}

function listWatches({ q, type, title_id, limit = 50, offset = 0, from, to } = {}) {
  const nq = q ? String(q).toLowerCase() : null;
  let ws = title_id ? (index().watchesByTitle.get(title_id) || []).slice() : store.rows('Watches');
  const out = [];
  for (const w of ws) {
    const t = store.byId('Titles', w.title_id);
    if (!t) continue;
    if (type && t.media_type !== type) continue;
    if (from && w.watched_on < from) continue;
    if (to && w.watched_on > to) continue;
    let people = [];
    if (nq) {
      people = (t.credits || []).filter((c) => c.name.toLowerCase().includes(nq)).map((c) => c.name);
      const hit = t.name.toLowerCase().includes(nq) || (t.original_name || '').toLowerCase().includes(nq)
        || (w.notes || '').toLowerCase().includes(nq) || (w.episode_name || '').toLowerCase().includes(nq) || people.length;
      if (!hit) continue;
    }
    out.push({ w, t, people });
  }
  out.sort((a, b) => watchSort(a.w, b.w));
  const lim = Math.min(+limit || 50, 500), off = +offset || 0;
  return {
    total: out.length,
    items: out.slice(off, off + lim).map(({ w, t, people }) => {
      const { credits, overview, ...title } = titleOut(t);
      return { ...watchOut(w), title, matched_people: [...new Set(people)].slice(0, 3) };
    }),
  };
}

/** Lean rows for recaps: each watch with its effective runtime and a slim title. */
function allWatchesForStats() {
  return memoIdx('stats', () => {
    const titles = new Map();
    for (const t of store.all('Titles')) {
      titles.set(t.id, {
        id: t.id, name: t.name, media_type: t.media_type, poster_url: t.poster_url || null, year: t.year ?? null, genres: t.genres || [],
        countries: Array.isArray(t.countries) ? t.countries : null, language: t.language || null, original_name: t.original_name || null, source: t.source, ref: refOf(t),
        credits: (t.credits || []).filter((c) => c.role !== 'cast' || (c.order ?? 99) < 8)
          .map((c) => ({ key: c.key, name: c.name, role: c.role, gender: c.gender, photo: c.photo, order: c.order })),
      });
    }
    const out = [];
    for (const w of store.all('Watches')) {
      const title = titles.get(w.title_id);
      if (!title) continue;
      const t = store.byId('Titles', w.title_id);
      out.push({ id: w.id, watched_on: w.watched_on, watched_time: w.watched_time || null, rating: w.rating ?? null, is_rewatch: !!w.is_rewatch,
        season: w.season ?? null, episode: w.episode ?? null, time_estimated: !!w.time_estimated, runtime: w.runtime ?? t.runtime ?? 0, mood: w.mood || null, title });
    }
    return out;
  });
}

function listsFor() {
  ensureWatchlist();
  const ix = index();
  return store.rows('Lists').map((l) => {
    const items = (ix.itemsByList.get(l.id) || []).filter((i) => store.byId('Titles', i.title_id))
      .sort((a, b) => (a.added_at < b.added_at ? 1 : -1));
    return {
      id: l.id, name: l.name, is_watchlist: !!l.is_watchlist, created_at: l.created_at, count: items.length,
      posters: items.map((i) => store.byId('Titles', i.title_id).poster_url).filter(Boolean).slice(0, 4),
    };
  }).sort((a, b) => (b.is_watchlist - a.is_watchlist) || ((a.created_at || '') < (b.created_at || '') ? -1 : 1));
}

function ownedList(id) {
  const l = store.byId('Lists', id);
  if (!l) throw notFound('List not found');
  return l;
}

function titleState(t) {
  if (!t) return { title: null, watches: [], lists: [] };
  const w = listWatches({ title_id: t.id, limit: 500 });
  return {
    title: titleOut(t),
    watches: w.items.map(({ title: _t, matched_people, ...x }) => x),
    lists: (index().itemsByTitle.get(t.id) || []).map((i) => i.list_id),
  };
}

const itemId = (listId, titleId) => `${listId}|${titleId}`;

// ---------------------------------------------------------------- backup
function exportData() {
  const titles = store.rows('Titles').sort((a, b) => ((a.created_at || '') < (b.created_at || '') ? -1 : 1));
  const watches = store.rows('Watches').sort((a, b) => (a.watched_on < b.watched_on ? -1 : a.watched_on > b.watched_on ? 1 : (a.created_at || '') < (b.created_at || '') ? -1 : 1));
  const ix = index();
  return {
    app: 'viewing-journal', version: 1, exported_at: nowIso(),
    titles: titles.map((x) => { const o = titleOut(x); delete o.ref; return o; }),
    watches: watches.map((w) => { const { id, created_at, updated_at, ...x } = watchOut(w); return { ...x, time_estimated: !!w.time_estimated }; }),
    lists: listsFor().map((l) => ({ name: l.name, is_watchlist: l.is_watchlist,
      items: (ix.itemsByList.get(l.id) || []).map((i) => ({ title_id: i.title_id, added_at: i.added_at })) })),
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

async function importBackup(data, { dryRun }) {
  const problems = checkBackup(data);
  const ix = index();
  const changes = [];
  const idMap = new Map();
  let newTitles = 0;
  const usedIds = new Set(store.rows('Titles').map((t) => t.id));
  for (const t of data.titles) {
    if (!t.name || !t.source_id || !['movie', 'tv'].includes(t.media_type) || !['tmdb', 'tvmaze', 'wikidata', 'manual'].includes(t.source)) continue;
    const ref = `${t.source}:${t.media_type}:${t.source_id}`;
    const have = ix.byRef.get(ref) || changes.find((c) => c.table === 'Titles' && refOf(c.record) === ref)?.record;
    if (have) { idMap.set(t.id, have.id); continue; }
    newTitles++;
    let rec;
    try { rec = newTitleRecord(t); } catch { rec = newTitleRecord({ ...t, credits: [] }); }
    // Keep the original id when it is free, so a backup restores to the same records.
    if (typeof t.id === 'string' && /^[0-9a-f-]{36}$/i.test(t.id) && !usedIds.has(t.id)) rec.id = t.id.toLowerCase();
    rec.hide_upnext = !!t.hide_upnext;
    usedIds.add(rec.id);
    idMap.set(t.id, rec.id);
    changes.push({ table: 'Titles', record: rec });
  }
  const seen = new Set();
  // Same title, day, episode AND time = the same watch. Two watches of the same episode on the
  // same day at different times are real rewatches and are both kept.
  const watchKey = (tid, w) => `${tid}|${w.watched_on}|${w.season ?? ''}|${w.episode ?? ''}|${String(w.watched_time || '').slice(0, 5)}`;
  for (const w of store.all('Watches')) seen.add(watchKey(w.title_id, w));
  let added = 0, duplicates = 0;
  const newWatches = [];
  for (const w of data.watches) {
    if (!idMap.has(w.title_id) || !isDate(w.watched_on)) continue;
    const tid = idMap.get(w.title_id);
    const key = watchKey(tid, w);
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    added++;
    let f;
    try { f = watchFields({ ...w, is_rewatch: !!w.is_rewatch }); } catch { added--; continue; }
    const rec = newWatchRecord({ id: tid, runtime: null }, { ...f, runtime: f.runtime ?? null, time_estimated: !!w.time_estimated }, newWatches);
    newWatches.push(rec);
    changes.push({ table: 'Watches', record: rec });
  }
  let listItems = 0;
  const lists = store.rows('Lists');
  for (const l of data.lists || []) {
    if (!l?.name) continue;
    let listId;
    if (l.is_watchlist) { listId = WATCHLIST_ID; if (!store.byId('Lists', WATCHLIST_ID) && !changes.some((c) => c.record.id === WATCHLIST_ID)) ensureWatchlist(changes); }
    else {
      const name = String(l.name).slice(0, 120);
      const have = lists.find((x) => x.name === name) || changes.find((c) => c.table === 'Lists' && c.record.name === name)?.record;
      if (have) listId = have.id;
      else { listId = store.newId(); changes.push({ table: 'Lists', record: { id: listId, name, is_watchlist: false } }); }
    }
    for (const it of l.items || []) {
      if (!idMap.has(it.title_id)) continue;
      listItems++;
      const id = itemId(listId, idMap.get(it.title_id));
      if (store.byId('ListItems', id) || changes.some((c) => c.record.id === id)) continue;
      changes.push({ table: 'ListItems', record: { id, list_id: listId, title_id: idMap.get(it.title_id), added_at: it.added_at || nowIso() } });
    }
  }
  if (!dryRun) await store.write(changes);
  return { titles: data.titles.length, newTitles, watches: added, duplicates, lists: (data.lists || []).length, listItems, problems: problems.slice(0, 50) };
}

// ---------------------------------------------------------------- Google Docs / text import
async function matchTitle(row) {
  const res = await getCatalog().search(row.title, row.media_hint || undefined);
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

async function previewText(text, order) {
  const { rows, format } = parseImportText(text, { order, today: localToday() });
  if (rows.length > 2000) throw bad('Please import at most 2,000 rows at a time');
  const uniq = [...new Set(rows.filter((r) => r.title).map((r) => `${r.media_hint || ''}|${r.year || ''}|${r.title}`))];
  const results = new Map();
  await mapLimit(uniq, 6, async (k) => {
    const [media_hint, year, title] = k.split('|');
    try { results.set(k, await matchTitle({ title, media_hint: media_hint || null, year: year ? +year : null })); }
    catch { results.set(k, { match: null, candidates: [], flags: ['catalog_error'] }); }
  });
  const seen = new Set();
  for (const w of store.all('Watches')) {
    const t = store.byId('Titles', w.title_id);
    if (t) seen.add(`${refOf(t)}|${w.watched_on}|${w.season ?? ''}|${w.episode ?? ''}`);
  }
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

const rowKey = (r) => r.ref || `manual|${r.manual?.media_type}|${r.manual?.name}|${r.manual?.year ?? ''}`;

async function commitRows(rows, { skipDuplicates = false } = {}) {
  if (!Array.isArray(rows) || !rows.length) throw bad('Nothing to import');
  if (rows.length > 2000) throw bad('Please import at most 2,000 rows at a time');
  const fields = rows.map((r, i) => {
    try { return watchFields(r); } catch (e) { throw bad(`Row ${i + 1}: ${e.message}`); }
  });
  const keys = [...new Set(rows.map(rowKey))];
  const pending = { titles: [] };
  const titles = new Map();
  await mapLimit(keys, 6, async (k) => {
    const r = rows.find((x) => rowKey(x) === k);
    titles.set(k, await ensureTitle(r.ref ? { ref: r.ref, snapshot: r.snapshot } : { manual: r.manual }, pending));
  });
  const order = rows.map((r, i) => i).sort((a, b) => (fields[a].watched_on < fields[b].watched_on ? -1 : fields[a].watched_on > fields[b].watched_on ? 1 : 0));
  let created = 0, skipped = 0;
  const made = [];
  for (const i of order) {
    const t = titles.get(rowKey(rows[i]));
    const f = fields[i];
    if (skipDuplicates) {
      const pool = (index().watchesByTitle.get(t.id) || []).concat(made.filter((w) => w.title_id === t.id));
      const dup = pool.some((w) => w.watched_on === f.watched_on && (w.season ?? null) === (f.season ?? null) && (w.episode ?? null) === (f.episode ?? null)
        && (!w.watched_time || !f.watched_time || w.watched_time === f.watched_time));
      if (dup) { skipped++; continue; }
    }
    made.push(newWatchRecord(t, f, made));
    created++;
  }
  await store.write([...pending.titles.map((record) => ({ table: 'Titles', record })), ...made.map((record) => ({ table: 'Watches', record }))]);
  return { created, skipped, titles: titles.size };
}

// ---------------------------------------------------------------- tracking (Up next and schedule)
let trackingCache = null;
async function tracking(today) {
  const key = `${today}|${store.version()}|${catalogMode}`;
  if (trackingCache?.key === key) return trackingCache.value;
  const value = (async () => {
    const ix = index();
    const cutoff = (() => { const d = new Date(today + 'T00:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() - 2); return d.toISOString().slice(0, 10); })();
    const shows = store.rows('Titles').filter((t) => t.media_type === 'tv' && t.source !== 'manual' && !t.hide_upnext).map((t) => {
      const ws = ix.watchesByTitle.get(t.id) || [];
      const last_on = ws.reduce((m, w) => (w.watched_on > m ? w.watched_on : m), '');
      const max_season = ws.filter((w) => w.episode != null).reduce((m, w) => Math.max(m, w.season || 0), 0) || null;
      return { t, ws, last_on, max_season };
    }).filter((s) => s.last_on >= cutoff || (ix.itemsByTitle.get(s.t.id) || []).length)
      .sort((a, b) => (a.last_on < b.last_on ? 1 : a.last_on > b.last_on ? -1 : 0)).slice(0, 36);
    let failed = 0;
    const cat = getCatalog();
    const input = (await mapLimit(shows, 8, async (s) => {
      const title = titleOut(s.t);
      try {
        let fromSeason = s.max_season || 1;
        if (!s.max_season) {
          const d = await cat.title(title.ref);
          fromSeason = Math.max(1, ...(d.seasons || []).filter((x) => x.number > 0).map((x) => x.number));
        }
        const { network, episodes, earlierAired } = await cat.episodes(title.ref, { fromSeason });
        return { title, network, episodes, earlierAired: earlierAired || 0,
          watches: s.ws.filter((w) => w.episode != null).map((w) => ({ season: w.season, episode: w.episode, watched_on: w.watched_on })) };
      } catch { failed++; return null; }
    })).filter(Boolean);
    return { ...computeTracking(input, { today, days: 14 }), failed };
  })();
  trackingCache = { key, value };
  value.catch(() => { if (trackingCache?.value === value) trackingCache = null; });
  return value;
}

// ---------------------------------------------------------------- fun helpers
function originsTodo() {
  return store.rows('Titles').filter((t) => (t.source === 'tmdb' || t.source === 'tvmaze') && !Array.isArray(t.countries));
}
function watchlistIds() {
  return new Set((index().itemsByList.get(WATCHLIST_ID) || []).map((i) => i.title_id));
}
/** Every month's challenges from your first watch until now (for the Challenger badge and history). */
function challengeHistory() {
  return memoIdx('challenges', () => {
    const rows = allWatchesForStats();
    if (!rows.length) return [];
    const first = rows.reduce((m, w) => (w.watched_on < m ? w.watched_on : m), '9999');
    const now = localToday().slice(0, 7);
    const swaps = settingGet('challenge_swaps') || {};
    const wl = watchlistIds();
    const out = [];
    let [y, m] = first.slice(0, 7).split('-').map(Number);
    while (`${y}-${String(m).padStart(2, '0')}` <= now) {
      const ym = `${y}-${String(m).padStart(2, '0')}`;
      const r = monthChallenges(rows, ym, { swapped: swaps[ym] || [], watchlistIds: wl });
      r.challenges.forEach((c) => out.push({ ym, ...c }));
      m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  });
}
function summariseHistory(hist) {
  const by = new Map();
  for (const c of hist) { const x = by.get(c.ym) || { ym: c.ym, done: 0, total: 0, icons: [] }; x.total++; if (c.done) { x.done++; x.icons.push(c.icon); } by.set(c.ym, x); }
  return [...by.values()].sort((a, b) => (a.ym < b.ym ? 1 : -1));
}

// ---------------------------------------------------------------- one-off repairs
// The old server stored titles by TMDB number only, so a film and a show with the same
// number were merged on the Trakt import (Nov 2026). Checked by hand against her data on 19 Dec 2026.
const MIXUPS = [
  // film that wrongly holds a show's episodes  →  the show
  { from: 'tmdb:movie:2288', to: 'tmdb:tv:2288', episodes: true },     // Closer → Prison Break
  { from: 'tmdb:movie:6964', to: 'tmdb:tv:6964', episodes: true },     // Something's Gotta Give → Galileo
  { from: 'tmdb:movie:241259', to: 'tmdb:tv:241259', episodes: true }, // Alice Through the Looking Glass → Baby Reindeer
  { from: 'tmdb:movie:8358', to: 'tmdb:tv:8358', episodes: true },     // Cast Away → Lie to Me
  { from: 'tmdb:movie:46705', to: 'tmdb:tv:46705', episodes: true },   // Blue Valentine → Jack Taylor
  // show that wrongly holds a film's watch (a "whole show" entry from the import)  →  the film
  { from: 'tmdb:tv:693', to: 'tmdb:movie:693', episodes: false },      // Desperate Housewives → Meet the Fockers
  { from: 'tmdb:tv:105', to: 'tmdb:movie:105', episodes: false },      // Sex and the City → Back to the Future
  { from: 'tmdb:tv:688', to: 'tmdb:movie:688', episodes: false },      // The West Wing → The Bridges of Madison County
  { from: 'tmdb:tv:547', to: 'tmdb:movie:547', episodes: false },      // Medical Investigation → The Horse Whisperer
  { from: 'tmdb:tv:578', to: 'tmdb:movie:578', episodes: false },      // Numb3rs → Jaws
  { from: 'tmdb:tv:217', to: 'tmdb:movie:217', episodes: false },      // Inside the Actors Studio → Indiana Jones and the Kingdom of the Crystal Skull
];
const IMPORT_CUTOFF = '2026-11-27'; // only entries that came from the import, not ones logged since

async function repairMixups() {
  if (settingGet('repair_mixups_2026_12')) return null;
  const ix = index();
  const pending = { titles: [] };
  const changes = [];
  let moved = 0;
  for (const m of MIXUPS) {
    const from = ix.byRef.get(m.from);
    if (!from) continue;
    const ws = (ix.watchesByTitle.get(from.id) || []).filter((w) => (m.episodes ? w.season != null || w.episode != null
      : w.season == null && w.episode == null && w.watched_on < IMPORT_CUTOFF));
    if (!ws.length) continue;
    const to = await ensureTitle({ ref: m.to }, pending); // needs the catalogue; throws (and retries next time) if offline
    for (const w of ws) { changes.push({ table: 'Watches', record: { ...w, title_id: to.id, runtime: null } }); moved++; }
  }
  // Recompute "rewatch" for the moved watches against everything else on their new title.
  const all = store.rows('Watches').map((w) => changes.find((c) => c.record.id === w.id)?.record || w);
  for (const c of changes) {
    const w = c.record;
    const earlier = all.some((o) => o.id !== w.id && o.title_id === w.title_id && (o.season ?? null) === (w.season ?? null) && (o.episode ?? null) === (w.episode ?? null)
      && (o.watched_on < w.watched_on || (o.watched_on === w.watched_on && (o.watched_time || '') < (w.watched_time || ''))));
    w.is_rewatch = earlier;
  }
  await store.write([...pending.titles.map((record) => ({ table: 'Titles', record })), ...changes,
    { table: 'Settings', record: { id: 'repair_mixups_2026_12', value: { at: nowIso(), moved } } }]);
  return { moved };
}

// ---------------------------------------------------------------- the API the screens use
const settingGet = (k) => store.byId('Settings', k)?.value ?? null;

export const api = {
  // Account
  me: async () => ({ user: { email: localStorage.getItem('vj.email') || '' }, catalog: catalogStatus() }),
  requestCode: (email) => remote('auth.requestCode', { email }),
  verifyCode: async (email, code) => {
    const r = await remote('auth.verifyCode', { email, code, device: deviceLabel() });
    setToken(r.token);
    try { localStorage.setItem('vj.email', r.email); } catch { /* private mode */ }
    return r;
  },
  logout: async () => {
    try { await store.push(); } catch { /* offline */ }
    try { await remote('auth.signOut'); } catch { /* already signed out */ }
    setToken('');
    await store.wipe();
  },
  signOutOthers: () => remote('auth.signOutOthers'),

  // Home
  home: async () => {
    const today = localToday();
    const all = allWatchesForStats();
    const recent = listWatches({ limit: 12 });
    const latest = new Map();
    for (const w of store.all('Watches')) {
      if (w.episode == null) continue;
      const t = store.byId('Titles', w.title_id);
      if (!t || t.media_type !== 'tv') continue;
      const cur = latest.get(w.title_id);
      if (!cur || w.watched_on > cur.watched_on || (w.watched_on === cur.watched_on && ((w.season ?? 0) > (cur.season ?? 0) || ((w.season ?? 0) === (cur.season ?? 0) && w.episode > cur.episode)))) latest.set(w.title_id, w);
    }
    const month = computeRecap(all, { period: 'month', year: +today.slice(0, 4), month: +today.slice(5, 7) });
    return {
      glance: { 14: computeGlance(all, { today, days: 14 }), 30: computeGlance(all, { today, days: 30 }) },
      lastExportAt: settingGet('last_export_at'),
      totalWatches: all.length,
      recent: recent.items,
      upNext: [...latest.values()].sort((a, b) => (a.watched_on < b.watched_on ? 1 : -1)).slice(0, 8)
        .map((w) => ({ title: titleOut(store.byId('Titles', w.title_id)), last: { season: w.season, episode: w.episode, watched_on: w.watched_on } })),
      month: { range: month.range, totals: month.totals },
      lists: listsFor(),
    };
  },
  tracking: () => tracking(localToday()),

  // Catalogue
  search: (q, type) => getCatalog().search(q, ['movie', 'tv'].includes(type) ? type : undefined),
  catalogTitle: async (ref) => {
    const { source, media_type, id } = parseRef(ref);
    const row = index().byRef.get(`${source}:${media_type}:${id}`) || null;
    let details = null, catalogError = null;
    try { details = source === 'manual' ? null : await getCatalog().title(ref); }
    catch (e) { if (!row) throw e; catalogError = e.message; }
    if (!details && !row) throw notFound('Title not found');
    if (details && row && row.original_name == null) await store.put('Titles', { ...row, original_name: details.original_name || '' });
    const fresh = row ? store.byId('Titles', row.id) : null;
    return { details, catalogError, ...titleState(fresh) };
  },
  season: (ref, season) => {
    const { source } = parseRef(ref);
    if (source === 'manual') return Promise.resolve({ season: Number(season), episodes: [] });
    return getCatalog().season(ref, optInt(season, 0, 200, 'season') ?? 1);
  },
  providers: async (ref) => ({ providers: await getCatalog().providers(ref).catch(() => null) }),
  person: async (key) => {
    const person = await getCatalog().person(key);
    const ix = index();
    person.credits = person.credits.map((c) => {
      const t = ix.byRef.get(c.ref);
      return { ...c, watches: t ? (ix.watchesByTitle.get(t.id) || []).length : 0, lists: t ? (ix.itemsByTitle.get(t.id) || []).map((i) => i.list_id) : [] };
    });
    return person;
  },
  fillOriginal: async (limit = 150) => {
    const todo = store.rows('Titles').filter((t) => t.source === 'tmdb' && t.original_name == null).slice(0, Math.min(limit, 300));
    let filled = 0;
    const changes = [];
    await mapLimit(todo, 8, async (t) => {
      let o = '';
      try { o = (await getCatalog().title(refOf(t))).original_name || ''; } catch (e) { if (e.status !== 404) return; }
      changes.push({ table: 'Titles', record: { ...t, original_name: o } });
      if (o) filled++;
    });
    await store.write(changes);
    return { checked: todo.length, filled, remaining: store.rows('Titles').filter((t) => t.source === 'tmdb' && t.original_name == null).length };
  },

  // Saved titles
  saveTitle: async (b) => ({ title: titleOut(await ensureTitle(b)) }),
  savedTitle: async (id) => {
    const t = store.byId('Titles', id);
    if (!t) throw notFound('Title not found');
    return titleState(t);
  },
  patchTitle: async (id, body) => {
    const t = store.byId('Titles', id);
    if (!t) throw notFound('Title not found');
    const next = { ...t };
    let any = false;
    if ('credits' in body) { next.credits = cleanCredits(body.credits); any = true; }
    if ('runtime' in body) { next.runtime = optInt(body.runtime, 0, 2000, 'runtime'); any = true; }
    if ('year' in body) { next.year = optInt(body.year, 1870, 2100, 'year'); any = true; }
    if ('genres' in body) { next.genres = (Array.isArray(body.genres) ? body.genres : []).map((g) => String(g).trim()).filter(Boolean).slice(0, 20); any = true; }
    if ('name' in body) { const n = optText(body.name, 300)?.trim(); if (!n) throw bad('Name cannot be empty'); next.name = n; any = true; }
    if ('hide_upnext' in body) { next.hide_upnext = !!body.hide_upnext; any = true; }
    if (!any) throw bad('Nothing to update');
    await store.put('Titles', next);
    return { title: titleOut(store.byId('Titles', id)) };
  },

  // Watches
  watches: async (p) => listWatches(p),
  watch: async (id) => ({ watch: getWatch(id) }),
  addWatch: async (body) => {
    const f = watchFields(body);
    const pending = { titles: [] };
    const title = await ensureTitle(body, pending);
    const rec = newWatchRecord(title, f);
    await store.write([...pending.titles.map((record) => ({ table: 'Titles', record })), { table: 'Watches', record: rec }]);
    return { watch: getWatch(rec.id) };
  },
  patchWatch: async (id, body) => {
    const f = watchFields(body, true);
    if ('watched_time' in f || 'watched_on' in f) f.time_estimated = false;
    if (!Object.keys(f).length) throw bad('Nothing to update');
    const w = store.byId('Watches', id);
    if (!w) throw notFound('Watch not found');
    await store.put('Watches', { ...w, ...f });
    return { watch: getWatch(id) };
  },
  delWatch: async (id) => {
    if (!store.byId('Watches', id)) throw notFound('Watch not found');
    await store.remove('Watches', id);
    return { ok: true };
  },

  // Lists
  lists: async () => ({ lists: listsFor() }),
  list: async (id) => {
    const list = ownedList(id);
    const ix = index();
    const items = (ix.itemsByList.get(id) || []).map((i) => ({ i, t: store.byId('Titles', i.title_id) })).filter((x) => x.t)
      .sort((a, b) => (a.i.added_at < b.i.added_at ? 1 : -1))
      .map(({ i, t }) => {
        const ws = ix.watchesByTitle.get(t.id) || [];
        const rated = ws.map((w) => w.rating).filter((r) => r != null);
        return { added_at: i.added_at, title: titleOut(t), watches: ws.length, best_rating: rated.length ? Math.max(...rated) : null };
      });
    return { list: { id: list.id, name: list.name, is_watchlist: !!list.is_watchlist, created_at: list.created_at }, items };
  },
  addList: async (name) => {
    name = optText(name, 120)?.trim();
    if (!name) throw bad('Give the list a name');
    if (store.rows('Lists').some((l) => l.name === name)) throw new ApiError(409, 'You already have a list with that name');
    const rec = { id: store.newId(), name, is_watchlist: false };
    await store.put('Lists', rec);
    return { list: store.byId('Lists', rec.id) };
  },
  renameList: async (id, name) => {
    const list = ownedList(id);
    if (list.is_watchlist) throw bad('The Watchlist cannot be renamed');
    name = optText(name, 120)?.trim();
    if (!name) throw bad('Give the list a name');
    if (store.rows('Lists').some((l) => l.name === name && l.id !== id)) throw new ApiError(409, 'You already have a list with that name');
    await store.put('Lists', { ...list, name });
    return { list: store.byId('Lists', id) };
  },
  delList: async (id) => {
    const list = ownedList(id);
    if (list.is_watchlist) throw bad('The Watchlist cannot be deleted');
    const stamp = nowIso();
    const items = index().itemsByList.get(id) || [];
    await store.write([{ table: 'Lists', record: { ...list, deleted_at: stamp } }, ...items.map((i) => ({ table: 'ListItems', record: { ...i, deleted_at: stamp } }))]);
    return { ok: true };
  },
  addToList: async (id, body) => {
    if (id === WATCHLIST_ID) ensureWatchlist();
    const list = ownedList(id);
    const pending = { titles: [] };
    const title = await ensureTitle(body, pending);
    const iid = itemId(list.id, title.id);
    const changes = pending.titles.map((record) => ({ table: 'Titles', record }));
    if (!store.byId('ListItems', iid)) changes.push({ table: 'ListItems', record: { id: iid, list_id: list.id, title_id: title.id, added_at: nowIso() } });
    await store.write(changes);
    return { ok: true, title: titleOut(store.byId('Titles', title.id)) };
  },
  removeFromList: async (id, titleId) => {
    ownedList(id);
    await store.remove('ListItems', itemId(id, titleId));
    return { ok: true };
  },

  // Recaps
  recap: async (q = {}) => {
    const period = ['month', 'year', 'all'].includes(q.period) ? q.period : 'month';
    const now = new Date();
    const year = optInt(q.year, 1900, 2200, 'year') ?? now.getFullYear();
    const month = optInt(q.month, 1, 12, 'month') ?? now.getMonth() + 1;
    const all = allWatchesForStats();
    const years = [...new Set(all.map((w) => +w.watched_on.slice(0, 4)))].sort();
    return { ...computeRecap(all, { period, year, month }), years };
  },

  repairMixups: () => repairMixups(),

  // Fun
  setting: async (k) => settingGet(k),
  setSetting: async (k, value) => { await store.put('Settings', { id: String(k), value }); return { ok: true }; },
  badges: async () => {
    const all = allWatchesForStats();
    const r = memoIdx('badges', () => computeBadges(all, { challengeDates: challengeHistory().filter((c) => c.done).map((c) => c.doneOn) }));
    let seen = settingGet('badges_seen');
    if (!Array.isArray(seen)) { seen = r.earned.map((e) => e.id); await store.put('Settings', { id: 'badges_seen', value: seen }); }
    const seenSet = new Set(seen);
    return { ...r, fresh: r.earned.filter((e) => !seenSet.has(e.id)) };
  },
  markBadgesSeen: async () => {
    const r = memoIdx('badges', () => computeBadges(allWatchesForStats(), { challengeDates: challengeHistory().filter((c) => c.done).map((c) => c.doneOn) }));
    await store.put('Settings', { id: 'badges_seen', value: r.earned.map((e) => e.id) });
    return { ok: true };
  },
  rewatches: async () => memoIdx('rewatches', () => computeRewatches(allWatchesForStats())),
  countries: async () => {
    const r = memoIdx('countries', () => computeCountries(allWatchesForStats()));
    return { ...r, pending: originsTodo().length };
  },
  taste: async () => ({ ...memoIdx('taste', () => computeTaste(allWatchesForStats())), pending: originsTodo().length }),
  moods: async (q = {}) => {
    let rows = allWatchesForStats();
    if (q.from) rows = rows.filter((w) => w.watched_on >= q.from);
    if (q.to) rows = rows.filter((w) => w.watched_on <= q.to);
    return computeMoods(rows);
  },
  challenges: async (ym) => {
    ym = /^\d{4}-\d{2}$/.test(ym || '') ? ym : localToday().slice(0, 7);
    const swaps = settingGet('challenge_swaps') || {};
    const cur = monthChallenges(allWatchesForStats(), ym, { swapped: swaps[ym] || [], watchlistIds: watchlistIds() });
    const hist = challengeHistory();
    return { ...cur, history: summariseHistory(hist), totalDone: hist.filter((c) => c.done).length, isCurrent: ym === localToday().slice(0, 7) };
  },
  swapChallenge: async (ym, id) => {
    if (ym !== localToday().slice(0, 7)) throw bad('Only this month’s challenges can be swapped');
    const swaps = { ...(settingGet('challenge_swaps') || {}) };
    swaps[ym] = [...new Set([...(swaps[ym] || []), id])];
    await store.put('Settings', { id: 'challenge_swaps', value: swaps });
    return { ok: true };
  },
  /** Candidates for "What should I watch?": watchlist, shows you're behind on, and old favourites. */
  pickPool: async ({ source = 'watchlist', listId = null } = {}) => {
    const ix = index();
    const filmMins = (t) => t.runtime || null;
    if (source === 'behind') {
      const tr = await tracking(localToday());
      return { items: tr.upNext.map((u) => ({ title: u.title, minutes: u.next.runtime || u.title.runtime || null, note: `${u.next.season}x${String(u.next.episode).padStart(2, '0')}${u.next.name ? ' – ' + u.next.name : ''} · ${u.behind} behind`, next: u.next })) };
    }
    if (source === 'favourites') {
      const yearAgo = (() => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d.toISOString().slice(0, 10); })();
      const items = [];
      for (const t of store.all('Titles')) {
        const ws = ix.watchesByTitle.get(t.id) || [];
        const best = Math.max(0, ...ws.map((w) => w.rating || 0));
        const last = ws.reduce((m, w) => (w.watched_on > m ? w.watched_on : m), '');
        if (best >= 8 && last && last < yearAgo) items.push({ title: titleOut(t), minutes: t.media_type === 'movie' ? filmMins(t) : t.runtime || null, note: `You gave it ${best}/10 · last watched ${last.slice(0, 4)}` });
      }
      return { items };
    }
    const id = source === 'list' && listId ? listId : WATCHLIST_ID;
    const items = (ix.itemsByList.get(id) || []).map((i) => store.byId('Titles', i.title_id)).filter(Boolean)
      .map((t) => ({ title: titleOut(t), minutes: t.media_type === 'movie' ? filmMins(t) : t.runtime || null, note: (ix.watchesByTitle.get(t.id) || []).length ? 'Started' : 'Not watched yet' }));
    return { items };
  },
  pickFilter: (items, f) => pickFilter(items, f),
  /** Fills in country and language for titles saved before they were recorded. */
  fillOrigins: async (limit = 120) => {
    const todo = originsTodo().slice(0, Math.min(limit, 400));
    const cat = getCatalog();
    const changes = [];
    await mapLimit(todo, 40, async (t) => {
      let o = null;
      try { o = await cat.origin(refOf(t)); } catch (e) { if (e.status !== 404) return; }
      changes.push({ table: 'Titles', record: { ...t, countries: o?.countries || [], language: o?.language || t.language || null } });
    });
    await store.write(changes);
    return { checked: todo.length, saved: changes.length, remaining: originsTodo().length };
  },

  // Backups and imports
  exportData: async () => {
    const data = exportData();
    await store.put('Settings', { id: 'last_export_at', value: data.exported_at });
    return data;
  },
  importJsonPreview: (data) => importBackup(data, { dryRun: true }),
  importJsonCommit: (data) => importBackup(data, { dryRun: false }),
  importTextPreview: (text, order) => previewText(text, order === 'mdy' ? 'mdy' : 'dmy'),
  importTextCommit: (rows, skipDuplicates = false) => commitRows(rows, { skipDuplicates: !!skipDuplicates }),
  importWatchlist: async (items) => {
    items = Array.isArray(items) ? items.slice(0, 500) : [];
    ensureWatchlist();
    const pending = { titles: [] };
    let added = 0, failed = 0;
    const changes = [];
    await mapLimit(items, 6, async (it) => {
      try {
        const t = await ensureTitle(it.ref ? { ref: it.ref, snapshot: it.snapshot } : { manual: it.manual }, pending);
        const iid = itemId(WATCHLIST_ID, t.id);
        if (!store.byId('ListItems', iid) && !changes.some((c) => c.record.id === iid)) {
          changes.push({ table: 'ListItems', record: { id: iid, list_id: WATCHLIST_ID, title_id: t.id, added_at: nowIso() } }); added++;
        }
      } catch { failed++; }
    });
    await store.write([...pending.titles.map((record) => ({ table: 'Titles', record })), ...changes]);
    return { added, failed };
  },
};

export { CatalogError };
