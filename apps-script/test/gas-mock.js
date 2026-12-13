// An imitation of the Apps Script services Code.gs uses, so the back end can be
// tested in Node. Sheets are in-memory arrays; TMDB answers come from fake-tmdb.js.
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeTmdb } from './fake-tmdb.js';

const here = path.dirname(fileURLToPath(import.meta.url));

class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = this.sh.rows[this.r - 1 + i] || [];
      out.push(Array.from({ length: this.nc }, (_, j) => { const v = row[this.c - 1 + j]; return v === undefined ? '' : v; }));
    }
    return out;
  }
  setValues(vals) {
    if (vals.length !== this.nr || vals.some((v) => v.length !== this.nc)) throw new Error(`setValues size mismatch ${vals.length}x${vals[0]?.length} vs ${this.nr}x${this.nc}`);
    this.sh.writes++;
    vals.forEach((row, i) => {
      const ri = this.r - 1 + i;
      while (this.sh.rows.length <= ri) this.sh.rows.push([]);
      row.forEach((v, j) => {
        // Sheets stores text with a leading apostrophe as the text without it.
        this.sh.rows[ri][this.c - 1 + j] = typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v;
      });
    });
    return this;
  }
  setFontWeight() { return this; }
  setBackground() { return this; }
}

class Sheet {
  constructor(name) { this.name = name; this.rows = []; this.maxRows = 1000; this.maxCols = 26; this.writes = 0; }
  getName() { return this.name; }
  getLastRow() { let n = this.rows.length; while (n && !(this.rows[n - 1] || []).some((v) => v !== '' && v !== undefined)) n--; return n; }
  getLastColumn() { return Math.max(0, ...this.rows.map((r) => { let n = r.length; while (n && (r[n - 1] === '' || r[n - 1] === undefined)) n--; return n; })); }
  getMaxRows() { return Math.max(this.maxRows, this.rows.length); }
  getMaxColumns() { return this.maxCols; }
  insertRowsAfter(_, n) { this.maxRows += n; }
  insertColumnsAfter(_, n) { this.maxCols += n; }
  getRange(r, c, nr = 1, nc = 1) {
    if (r + nr - 1 > this.getMaxRows()) throw new Error(`Range beyond max rows (${r + nr - 1} > ${this.getMaxRows()})`);
    return new Range(this, r, c, nr, nc);
  }
  deleteRow(r) { this.rows.splice(r - 1, 1); this.maxRows--; }
  setFrozenRows() {}
}

class Spreadsheet {
  constructor(name) { this.name = name; this.id = crypto.randomUUID(); this.sheets = [new Sheet('Sheet1')]; }
  getId() { return this.id; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id; }
  setSpreadsheetTimeZone() {}
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }
  getSheets() { return this.sheets; }
  deleteSheet(s) { this.sheets = this.sheets.filter((x) => x !== s); }
}

export function makeEnv({ owner = 'owner@example.com', tmdbKey = 'k'.repeat(32), now = null } = {}) {
  const state = { files: {}, props: {}, cache: new Map(), outbox: [], fetches: 0, triggers: [], copies: [] };
  const clock = { offset: 0 };
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + clock.offset); }
    static now() { return RealDate.now() + clock.offset; }
  }
  const props = {
    getProperty: (k) => (k in state.props ? state.props[k] : null),
    setProperty: (k, v) => { state.props[k] = String(v); },
    deleteProperty: (k) => { delete state.props[k]; },
  };
  const cache = {
    get: (k) => { const e = state.cache.get(k); return e && e.exp > FakeDate.now() ? e.v : null; },
    getAll: (ks) => Object.fromEntries(ks.map((k) => [k, cache.get(k)]).filter(([, v]) => v != null)),
    put: (k, v, s = 600) => { if (String(v).length > 100000) throw new Error('Argument too large'); state.cache.set(k, { v: String(v), exp: FakeDate.now() + s * 1000 }); },
    putAll: (o, s) => Object.entries(o).forEach(([k, v]) => cache.put(k, v, s)),
    remove: (k) => state.cache.delete(k),
  };
  const tmdb = fakeTmdb();
  const ctx = {
    console, JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error, isNaN, isFinite, parseInt, encodeURIComponent, Date: FakeDate,
    PropertiesService: { getScriptProperties: () => props },
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => owner }) },
    Logger: { log: () => {} },
    SpreadsheetApp: {
      create: (n) => { const s = new Spreadsheet(n); state.files[s.id] = s; return s; },
      openById: (id) => { if (!state.files[id]) throw new Error('No sheet ' + id); return state.files[id]; },
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, s) => [...crypto.createHash('sha256').update(s, 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b)),
      formatDate: (d, tz, f) => d.toISOString().slice(0, 10),
    },
    MailApp: { sendEmail: (o) => state.outbox.push(o), getRemainingDailyQuota: () => 100 },
    UrlFetchApp: {
      fetch: () => ({ getResponseCode: () => 200, getContentText: () => '' }),
      fetchAll: (reqs) => reqs.map((r) => { state.fetches++; const res = tmdb(r.url); return { getResponseCode: () => res.status, getContentText: () => JSON.stringify(res.body) }; }),
    },
    ContentService: { createTextOutput: (t) => ({ setMimeType: () => t }), MimeType: { JSON: 'json' } },
    ScriptApp: {
      getProjectTriggers: () => state.triggers,
      deleteTrigger: (t) => { state.triggers = state.triggers.filter((x) => x !== t); },
      newTrigger: (fn) => { const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, inTimezone: () => b, everyMinutes: () => b,
        create: () => { const t = { getHandlerFunction: () => fn }; state.triggers.push(t); return t; } }; return b; },
    },
    DriveApp: {
      folder: null,
      createFolder: (n) => (ctx.DriveApp.folder = { id: 'folder1', n, isTrashed: () => false, getFiles: () => { let i = 0; return { hasNext: () => i < state.copies.length, next: () => state.copies[i++] }; }, getId: () => 'folder1' }),
      getFolderById: () => { if (!ctx.DriveApp.folder) throw new Error('none'); return ctx.DriveApp.folder; },
      getFileById: () => ({ makeCopy: (name) => { const t = FakeDate.now(); state.copies.push({ getName: () => name, getDateCreated: () => new FakeDate(t), isTrashed: () => false, setTrashed: () => {} }); } }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(here, '..', 'Code.gs'), 'utf8'), ctx, { filename: 'Code.gs' });
  if (tmdbKey) state.props.TMDB_API_KEY = tmdbKey;
  const call = (action, payload = {}, token) => JSON.parse(JSON.stringify(ctx.handle_(JSON.stringify({ action, payload, token }))));
  const sheet = (name) => Object.values(state.files)[0]?.getSheetByName(name);
  return { ctx, state, call, sheet, clock };
}

/** Signs in and returns the session token. */
export function signIn(env, email = 'owner@example.com') {
  env.call('auth.requestCode', { email });
  const code = /(\d{6})/.exec(env.state.outbox.at(-1).subject)[1];
  const r = env.call('auth.verifyCode', { email, code, device: 'Test' });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.data.token;
}
