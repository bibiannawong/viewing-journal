// The journal's working copy, kept on this device (IndexedDB) so the app opens
// instantly and works offline. Changes are saved here first, then sent to the
// Google Sheet in the background; changes from your other devices are pulled in.
import { remote } from './remote.js';

export const TABLES = ['Titles', 'Watches', 'Lists', 'ListItems', 'Settings'];
const DB_NAME = 'viewing-journal';
const PUSH_BATCH = 500;

let db = null;
let ver = 0;
/** Goes up whenever any data changes (used to know when cached summaries are stale). */
export const version = () => ver;
const mem = Object.fromEntries(TABLES.map((t) => [t, new Map()]));
const status = { pending: 0, state: 'idle', lastSyncAt: null, error: null, tmdb: null };
const listeners = new Set();
export const onStatus = (fn) => { listeners.add(fn); fn(status); return () => listeners.delete(fn); };
const emitStatus = () => listeners.forEach((f) => f(status));

// ---------------------------------------------------------------- IndexedDB
function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      for (const s of ['rec', 'out', 'meta', 'cache']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

async function getAll(store) {
  const tx = db.transaction(store, 'readonly');
  const s = tx.objectStore(store);
  const [keys, vals] = await Promise.all([reqP(s.getAllKeys()), reqP(s.getAll())]);
  return keys.map((k, i) => [k, vals[i]]);
}
export async function metaGet(k) { return reqP(db.transaction('meta').objectStore('meta').get(k)); }
export async function metaSet(k, v) { const tx = db.transaction('meta', 'readwrite'); tx.objectStore('meta').put(v, k); return done(tx); }

/** Persistent catalogue cache used by catalog/util.js memo(). */
export const catalogCache = {
  get: async (k) => (db ? reqP(db.transaction('cache').objectStore('cache').get(k)) : null),
  set: async (k, v) => { if (!db) return; const tx = db.transaction('cache', 'readwrite'); tx.objectStore('cache').put(v, k); return done(tx); },
};

// ---------------------------------------------------------------- reading
export const all = (table) => mem[table].values();
export const rows = (table) => [...mem[table].values()];
export const byId = (table, id) => mem[table].get(id) || null;
export const count = (table) => mem[table].size;
export const isEmpty = () => TABLES.every((t) => mem[t].size === 0);

export async function load() {
  db = await open();
  for (const [k, v] of await getAll('rec')) {
    const t = k.slice(0, k.indexOf('/'));
    if (mem[t]) mem[t].set(v.id, v);
  }
  status.pending = (await getAll('out')).length;
  status.lastSyncAt = (await metaGet('since')) || null;
  status.tmdb = (await metaGet('tmdb')) ?? null;
  emitStatus();
  setTimeout(pruneCache, 5000);
}

/** Drops expired catalogue results so the device copy doesn't grow forever. */
function pruneCache() {
  try {
    const tx = db.transaction('cache', 'readwrite');
    const now = Date.now();
    tx.objectStore('cache').openCursor().onsuccess = (e) => {
      const c = e.target.result;
      if (!c) return;
      if (!c.value || c.value.exp < now) c.delete();
      c.continue();
    };
  } catch { /* not critical */ }
}

// ---------------------------------------------------------------- writing
const nowIso = () => new Date().toISOString();
export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16);
}));

/**
 * Saves records locally and queues them for the Sheet.
 * changes: [{table, record}] — record is the full record; a deleted_at value deletes it.
 */
export async function write(changes) {
  if (!changes.length) return;
  const stamp = nowIso();
  const tx = db.transaction(['rec', 'out'], 'readwrite');
  const rec = tx.objectStore('rec'), out = tx.objectStore('out');
  ver++;
  for (const { table, record } of changes) {
    const r = { ...record, updated_at: stamp };
    if (!r.created_at) r.created_at = stamp;
    const k = `${table}/${r.id}`;
    if (r.deleted_at) { mem[table].delete(r.id); rec.delete(k); }
    else { mem[table].set(r.id, r); rec.put(r, k); }
    out.put({ table, record: r }, k);
  }
  await done(tx);
  status.pending = (await getAll('out')).length;
  emitStatus();
  schedulePush();
}
export const put = (table, record) => write([{ table, record }]);
export const remove = (table, id) => {
  const cur = mem[table].get(id);
  return cur ? write([{ table, record: { ...cur, deleted_at: nowIso() } }]) : Promise.resolve();
};

// ---------------------------------------------------------------- syncing
let pushTimer = null, pushing = null, retryMs = 4000;
function schedulePush(ms = 400) {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { push().catch(() => {}); }, ms);
}

/** Sends queued changes in batches. Resolves when the queue is empty (or offline). */
export function push() {
  if (pushing) return pushing;
  pushing = (async () => {
    try {
      for (;;) {
        const queued = await getAll('out');
        status.pending = queued.length;
        if (!queued.length) break;
        status.state = 'saving'; emitStatus();
        const batch = queued.slice(0, PUSH_BATCH);
        const res = await remote('sync.push', { records: batch.map(([, v]) => v) });
        // Drop what was sent, unless it changed again meanwhile.
        const tx = db.transaction(['out', 'rec'], 'readwrite');
        const out = tx.objectStore('out');
        const now = await Promise.all(batch.map(([k]) => reqP(out.get(k))));
        batch.forEach(([k, v], i) => { if (now[i] && now[i].record.updated_at === v.record.updated_at) out.delete(k); });
        // The Sheet had a newer version (edited on another device): take it.
        for (const { table, record } of res.newer || []) applyRemote(tx, table, record);
        await done(tx);
        if (res.newer?.length) changedRemotely();
      }
      status.state = 'idle'; status.error = null; retryMs = 4000;
    } catch (e) {
      status.state = e.code === 'OFFLINE' ? 'offline' : 'error';
      status.error = e.message;
      if (e.code !== 'AUTH') { schedulePush(retryMs); retryMs = Math.min(retryMs * 2, 120000); }
    } finally {
      pushing = null;
      emitStatus();
    }
  })();
  return pushing;
}

function applyRemote(tx, table, r) {
  if (!mem[table]) return;
  ver++;
  const k = `${table}/${r.id}`;
  const rec = tx.objectStore('rec');
  if (r.deleted_at) { mem[table].delete(r.id); rec.delete(k); }
  else { mem[table].set(r.id, r); rec.put(r, k); }
}

let remoteTimer = null;
function changedRemotely() {
  clearTimeout(remoteTimer);
  remoteTimer = setTimeout(() => window.dispatchEvent(new CustomEvent('vj:remote')), 50);
}

let pulling = null;
/** Fetches changes from the Sheet (everything, the first time on this device). */
export function pull({ full = false } = {}) {
  if (pulling) return pulling;
  pulling = (async () => {
    try {
      await push();
      const since = full ? null : await metaGet('since');
      if (!since) { status.state = 'loading'; emitStatus(); }
      const res = await remote('sync.pull', since ? { since } : {});
      const queued = new Map(await getAll('out'));
      const tx = db.transaction(['rec', 'meta'], 'readwrite');
      let n = 0;
      if (res.full) {
        // Replace the local copy, keeping anything not yet sent.
        for (const t of TABLES) {
          const keep = new Set((res.tables[t] || []).map((r) => r.id));
          for (const id of [...mem[t].keys()]) {
            if (!keep.has(id) && !queued.has(`${t}/${id}`)) { mem[t].delete(id); tx.objectStore('rec').delete(`${t}/${id}`); n++; }
          }
        }
      }
      for (const t of TABLES) {
        for (const r of res.tables[t] || []) {
          const q = queued.get(`${t}/${r.id}`);
          if (q && q.record.updated_at >= r.updated_at) continue; // our unsent change is newer
          const cur = mem[t].get(r.id);
          if (cur && cur.updated_at === r.updated_at && !r.deleted_at) continue;
          applyRemote(tx, t, r); n++;
        }
      }
      tx.objectStore('meta').put(res.serverTime, 'since');
      if (res.tmdb !== undefined) tx.objectStore('meta').put(res.tmdb, 'tmdb');
      await done(tx);
      if (n) ver++;
      status.lastSyncAt = res.serverTime;
      if (res.tmdb !== undefined) status.tmdb = res.tmdb;
      status.state = 'idle'; status.error = null;
      if (n) changedRemotely();
      return n;
    } catch (e) {
      status.state = e.code === 'OFFLINE' ? 'offline' : 'error';
      status.error = e.message;
      throw e;
    } finally {
      pulling = null;
      emitStatus();
    }
  })();
  return pulling;
}

/** Background sync: on start, when the app comes back to the front, and every minute while open. */
export function startSync() {
  const tick = () => { if (document.visibilityState === 'visible') pull().catch(() => {}); };
  document.addEventListener('visibilitychange', tick);
  addEventListener('online', () => { push().catch(() => {}); tick(); });
  setInterval(tick, 60000);
}

/** Signing out: forget everything on this device. */
export async function wipe() {
  ver++;
  for (const t of TABLES) mem[t].clear();
  if (!db) return;
  const tx = db.transaction(['rec', 'out', 'meta', 'cache'], 'readwrite');
  for (const s of ['rec', 'out', 'meta', 'cache']) tx.objectStore(s).clear();
  await done(tx);
  status.pending = 0; status.lastSyncAt = null; emitStatus();
}

export const syncStatus = () => status;
