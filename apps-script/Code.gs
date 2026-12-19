/**
 * Viewing Journal — Apps Script back end (one file).
 *
 * The app (static files on GitHub Pages) keeps a full copy of your journal on
 * each device and sends changes here. This script stores them in a private
 * Google Sheet ("Viewing Journal — Data"), signs you in with an emailed code,
 * fetches TMDB data with your key (so the key never reaches the browser), and
 * backs the sheet up every night.
 *
 * FIRST TIME: choose "setup" in the function menu above and press Run.
 * Then Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 *
 * Script Properties (Project Settings > Script Properties):
 *   TMDB_API_KEY  your TMDB v3 API key or v4 read access token (recommended)
 *   OWNER_EMAIL   the email you sign in with (default: this Google account)
 *
 * Every request:  POST text/plain  {"action": "...", "token": "...", "payload": {...}}
 * Every reply:    {"ok": true, "data": ...}  or  {"ok": false, "error": {code, message}}
 */

var APP_VERSION = '2.1.0';
var SCHEMA_VERSION = 2;
var TZ = 'Europe/London';

// ---------------------------------------------------------------------------
// Tables: one tab each. Only ever ADD columns (at the end) or tables.
// Types: str, int, bool, json, date (YYYY-MM-DD), time (HH:mm), ts (ISO timestamp)
// ---------------------------------------------------------------------------

var SYNC_COLUMNS = [['id', 'str'], ['updated_at', 'ts'], ['deleted_at', 'ts'], ['server_at', 'ts'], ['created_at', 'ts']];

var TABLES = {
  Titles: { sync: true, cols: [
    ['source', 'str'], ['source_id', 'str'], ['media_type', 'str'], ['name', 'str'], ['original_name', 'str'],
    ['year', 'int'], ['poster_url', 'str'], ['backdrop_url', 'str'], ['overview', 'str'], ['runtime', 'int'],
    ['genres', 'json'], ['credits', 'json'], ['hide_upnext', 'bool'],
    ['countries', 'json'], ['language', 'str']
  ]},
  Watches: { sync: true, cols: [
    ['title_id', 'str'], ['watched_on', 'date'], ['watched_time', 'time'], ['season', 'int'], ['episode', 'int'],
    ['episode_name', 'str'], ['runtime', 'int'], ['rating', 'int'], ['notes', 'str'], ['is_rewatch', 'bool'],
    ['time_estimated', 'bool'], ['mood', 'str']
  ]},
  Lists: { sync: true, cols: [['name', 'str'], ['is_watchlist', 'bool']] },
  ListItems: { sync: true, cols: [['list_id', 'str'], ['title_id', 'str'], ['added_at', 'ts']] },
  Settings: { sync: true, cols: [['value', 'json']] },
  // internal
  Sessions: { sync: false, cols: [['token_hash', 'str'], ['email', 'str'], ['device_label', 'str'],
    ['last_seen_at', 'ts'], ['expires_at', 'ts'], ['revoked_at', 'ts']] },
  LoginCodes: { sync: false, cols: [['email', 'str'], ['code_hash', 'str'], ['expires_at', 'ts'],
    ['attempts', 'int'], ['used_at', 'ts']] }
};

function columns_(table) {
  if (!TABLES[table]) throw apiError_('BAD_TABLE', 'Unknown table: ' + table);
  return SYNC_COLUMNS.concat(TABLES[table].cols);
}
function types_(table) {
  var m = {};
  columns_(table).forEach(function (c) { m[c[0]] = c[1]; });
  return m;
}
function syncTables_() { return Object.keys(TABLES).filter(function (t) { return TABLES[t].sync; }); }

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

function routes_() { return {
  'ping':             { fn: ping_, auth: false },
  'auth.requestCode': { fn: authRequestCode_, auth: false },
  'auth.verifyCode':  { fn: authVerifyCode_, auth: false },
  'auth.signOut':     { fn: authSignOut_ },
  'auth.signOutOthers': { fn: authSignOutOthers_ },
  'sync.pull':        { fn: syncPull_ },
  'sync.push':        { fn: syncPush_ },
  'tmdb.batch':       { fn: tmdbBatch_ },
  'backup.now':       { fn: function () { backup_('manual'); return { at: props_().getProperty('LAST_BACKUP_AT') }; } }
}; }

function doGet() { return json_({ ok: true, data: { service: 'Viewing Journal', version: APP_VERSION } }); }
function doPost(e) { return json_(handle_(e && e.postData ? e.postData.contents : '')); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/** Pure request handler (also used by tests). Never throws. */
function handle_(body) {
  var req;
  try { req = JSON.parse(body || '{}'); } catch (e) { return { ok: false, error: { code: 'BAD_REQUEST', message: 'Request was not valid JSON.' } }; }
  try {
    var route = routes_()[req.action];
    if (!route) throw apiError_('BAD_REQUEST', 'Unknown action.');
    ensureMigrated_();
    var ctx = route.auth === false ? null : requireSession_(req.token);
    return { ok: true, data: route.fn(req.payload || {}, ctx) };
  } catch (err) {
    if (err && err.apiCode) return { ok: false, error: { code: err.apiCode, message: err.message } };
    console.error(err && err.stack ? err.stack : err);
    return { ok: false, error: { code: 'SERVER', message: 'Something went wrong on the server. Please try again.' } };
  }
}

function ping_() {
  return { pong: true, version: APP_VERSION, tmdb: !!tmdbKey_(), time: nowIso_() };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function nowIso_() { return new Date().toISOString(); }
function props_() { return PropertiesService.getScriptProperties(); }
function apiError_(code, message) { var e = new Error(message); e.apiCode = code; return e; }
function normEmail_(s) { return String(s || '').trim().toLowerCase(); }
function isEmail_(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s); }
function randomToken_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); }
function escHtml_(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function randomDigits_(n) {
  var out = '';
  while (out.length < n) {
    var hex = Utilities.getUuid().replace(/-/g, '');
    for (var i = 0; i < hex.length && out.length < n; i += 2) {
      var b = parseInt(hex.substr(i, 2), 16);
      if (b < 250) out += String(b % 10);
    }
  }
  return out;
}

function hash_(value) {
  var pepper = props_().getProperty('PEPPER') || '';
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, pepper + '|' + value, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length === 1 ? '0' + v : v; }).join('');
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw apiError_('BUSY', 'The journal is busy saving. Please try again.');
  try { return fn(); } finally { lock.releaseLock(); }
}

function rateLimit_(key, max, seconds) {
  var c = CacheService.getScriptCache();
  var k = 'rl:' + key;
  var n = Number(c.get(k) || 0) + 1;
  c.put(k, String(n), seconds);
  if (n > max) throw apiError_('RATE_LIMIT', 'Too many attempts. Please wait a few minutes and try again.');
}

// ---------------------------------------------------------------------------
// Sheet storage
// ---------------------------------------------------------------------------

var _ss = null, _sheets = {};
function ss_() {
  if (_ss) return _ss;
  var id = props_().getProperty('SHEET_ID');
  if (!id) throw apiError_('NOT_SET_UP', 'The journal has not been set up yet. Run setup() in Apps Script.');
  return (_ss = SpreadsheetApp.openById(id));
}
function sheet_(t) {
  if (_sheets[t]) return _sheets[t];
  var sh = ss_().getSheetByName(t);
  if (!sh) throw apiError_('NOT_SET_UP', 'Missing tab "' + t + '". Run setup() in Apps Script.');
  return (_sheets[t] = sh);
}

var MAX_CELL = 45000; // a cell holds 50,000 characters

function fromCell_(v, type) {
  if (v === '' || v === null || v === undefined) return null;
  if (v instanceof Date) {
    if (type === 'date') return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
    if (type === 'time') return Utilities.formatDate(v, TZ, 'HH:mm');
    return v.toISOString();
  }
  switch (type) {
    case 'bool': return v === true || String(v).toUpperCase() === 'TRUE';
    case 'int': var n = Number(v); return isFinite(n) ? n : null;
    case 'json': try { return JSON.parse(v); } catch (e) { return null; }
    default: return String(v);
  }
}

/** Text gets a leading apostrophe so Sheets never turns it into a date, number or formula. */
function toCell_(v, type) {
  if (v === null || v === undefined || v === '') return '';
  if (type === 'bool') return v ? 'TRUE' : 'FALSE';
  if (type === 'int') return Number(v);
  return "'" + (type === 'json' ? JSON.stringify(v) : String(v));
}

/** Validates one incoming record against its table. Throws INVALID on bad input. */
function clean_(table, input) {
  var types = types_(table);
  var out = {};
  var bad = function (k, why) { return apiError_('INVALID', table + '.' + k + ' ' + why); };
  Object.keys(types).forEach(function (k) {
    if (k === 'server_at') return;
    var v = input[k], t = types[k];
    if (v === undefined || v === null || v === '') { out[k] = null; return; }
    switch (t) {
      case 'str': v = String(v); if (v.length > MAX_CELL) throw bad(k, 'is too long'); break;
      case 'int': if (typeof v !== 'number' || Math.floor(v) !== v) throw bad(k, 'must be a whole number'); break;
      case 'bool': v = !!v; break;
      case 'json': if (JSON.stringify(v).length > MAX_CELL) throw bad(k, 'is too large'); break;
      case 'date': if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad(k, 'must be YYYY-MM-DD'); break;
      case 'time': if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad(k, 'must be HH:mm'); break;
      case 'ts': if (isNaN(Date.parse(v))) throw bad(k, 'must be a timestamp'); v = new Date(v).toISOString(); break;
    }
    out[k] = v;
  });
  if (!out.id || !/^[A-Za-z0-9:_.|-]{1,120}$/.test(out.id)) throw bad('id', 'is missing or invalid');
  if (!out.updated_at) throw bad('updated_at', 'is missing');
  return out;
}

/** Reads a whole tab: {headers, rows: [[...]], records: [{...}]} */
function readTable_(table) {
  var sh = sheet_(table);
  var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  var headers = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
  var types = types_(table);
  var values = lastRow > 1 ? sh.getRange(2, 1, lastRow - 1, lastCol).getValues() : [];
  var records = [];
  for (var r = 0; r < values.length; r++) {
    if (values[r][0] === '' || values[r][0] === null) { records.push(null); continue; }
    var o = {};
    for (var i = 0; i < headers.length; i++) if (types[headers[i]]) o[headers[i]] = fromCell_(values[r][i], types[headers[i]]);
    records.push(o);
  }
  return { sheet: sh, headers: headers, records: records };
}

function toRow_(table, headers, rec) {
  var types = types_(table);
  return headers.map(function (h) { return types[h] ? toCell_(rec[h], types[h]) : ''; });
}

/**
 * Saves records into a table, last write wins by updated_at.
 * Returns {saved: n, newer: [records the sheet already had a newer version of]}.
 */
function upsert_(table, incoming) {
  var tab = readTable_(table);
  var index = {};
  tab.records.forEach(function (r, i) { if (r) index[r.id] = i; });
  var now = nowIso_();
  var changedRows = {}, appended = [], newer = [];
  incoming.forEach(function (rec) {
    var i = index[rec.id];
    var cur = i === undefined ? null : tab.records[i];
    if (cur && cur.updated_at && Date.parse(cur.updated_at) > Date.parse(rec.updated_at)) { newer.push(cur); return; }
    rec.server_at = now;
    if (!rec.created_at) rec.created_at = cur && cur.created_at || rec.updated_at;
    if (cur) { tab.records[i] = rec; changedRows[i] = true; }
    else { index[rec.id] = tab.records.length; tab.records.push(rec); appended.push(rec); }
  });
  var sh = tab.sheet, headers = tab.headers;
  var changed = Object.keys(changedRows).map(Number).sort(function (a, b) { return a - b; });
  if (changed.length > 25) {
    // Many edits: rewrite the existing block in one go.
    var existing = tab.records.length - appended.length;
    var block = [];
    for (var r = 0; r < existing; r++) block.push(tab.records[r] ? toRow_(table, headers, tab.records[r]) : headers.map(function () { return ''; }));
    if (block.length) sh.getRange(2, 1, block.length, headers.length).setValues(block);
  } else {
    changed.forEach(function (i) { sh.getRange(i + 2, 1, 1, headers.length).setValues([toRow_(table, headers, tab.records[i])]); });
  }
  if (appended.length) {
    var start = tab.records.length - appended.length + 2;
    if (sh.getMaxRows() < start + appended.length - 1) sh.insertRowsAfter(sh.getMaxRows(), start + appended.length - 1 - sh.getMaxRows());
    sh.getRange(start, 1, appended.length, headers.length).setValues(appended.map(function (r) { return toRow_(table, headers, r); }));
  }
  if (TABLES[table].sync && (changed.length || appended.length)) props_().setProperty('CHANGE_STAMP', now);
  return { saved: changed.length + appended.length, newer: newer };
}

function deleteRowsWhere_(table, pred) {
  var tab = readTable_(table), n = 0;
  for (var i = tab.records.length - 1; i >= 0; i--) {
    if (tab.records[i] && pred(tab.records[i])) { tab.sheet.deleteRow(i + 2); n++; }
  }
  return n;
}

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------

var SYNC_OVERLAP_MS = 15000;

/** No "since": everything (not deleted). With "since": every record saved after it, deletions included. */
function syncPull_(p) {
  var serverTime = nowIso_();
  var since = p.since ? Date.parse(p.since) : NaN;
  var tables = {};
  if (!isNaN(since)) {
    var stamp = props_().getProperty('CHANGE_STAMP');
    if (stamp && Date.parse(stamp) < since - SYNC_OVERLAP_MS) return { serverTime: serverTime, changed: false, tables: {} };
  }
  var any = false;
  syncTables_().forEach(function (t) {
    var rows = readTable_(t).records.filter(function (r) {
      if (!r) return false;
      if (isNaN(since)) return !r.deleted_at;
      return Date.parse(r.server_at || r.updated_at) > since - SYNC_OVERLAP_MS;
    });
    rows.forEach(function (r) { delete r.server_at; });
    if (rows.length) any = true;
    tables[t] = rows;
  });
  return { serverTime: serverTime, changed: any, full: isNaN(since), tables: tables, tmdb: !!tmdbKey_() };
}

/** payload {records: [{table, record}]} — at most 600 per call. */
function syncPush_(p) {
  var list = Array.isArray(p.records) ? p.records : [];
  if (list.length > 600) throw apiError_('INVALID', 'Send at most 600 changes at a time.');
  var byTable = {};
  list.forEach(function (x) {
    if (!x || !TABLES[x.table] || !TABLES[x.table].sync) throw apiError_('INVALID', 'Unknown table.');
    (byTable[x.table] = byTable[x.table] || []).push(clean_(x.table, x.record || {}));
  });
  return withLock_(function () {
    var saved = 0, newer = [];
    Object.keys(byTable).forEach(function (t) {
      var r = upsert_(t, byTable[t]);
      saved += r.saved;
      r.newer.forEach(function (rec) { delete rec.server_at; newer.push({ table: t, record: rec }); });
    });
    return { saved: saved, newer: newer, serverTime: nowIso_() };
  });
}

// ---------------------------------------------------------------------------
// TMDB (the key stays here)
// ---------------------------------------------------------------------------

function tmdbKey_() { return (props_().getProperty('TMDB_API_KEY') || '').trim(); }

var TMDB_PATH = /^\/(search\/(multi|movie|tv|person)|movie\/\d+(\/(watch\/providers|credits|external_ids))?|tv\/\d+(\/(season\/\d+|watch\/providers|aggregate_credits|external_ids))?|person\/\d+(\/combined_credits)?|find\/[A-Za-z0-9]+)$/;

/** payload {requests: [{path, params}]} — up to 40 GETs, fetched in parallel and cached for 6 hours. */
function tmdbBatch_(p) {
  var key = tmdbKey_();
  if (!key) throw apiError_('NO_TMDB', 'Add your TMDB key in Apps Script (Script Properties: TMDB_API_KEY).');
  var reqs = Array.isArray(p.requests) ? p.requests.slice(0, 40) : [];
  var bearer = key.length > 40;
  var cache = CacheService.getScriptCache();
  var urls = reqs.map(function (r) {
    var path = String(r && r.path || '');
    if (!TMDB_PATH.test(path)) throw apiError_('INVALID', 'That catalogue request is not allowed.');
    var params = r.params || {};
    var q = Object.keys(params).sort().map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(String(params[k]).slice(0, 200));
    });
    return 'https://api.themoviedb.org/3' + path + (q.length ? '?' + q.join('&') : '');
  });
  var cacheKeys = urls.map(function (u) { return 'tmdb:' + hash_(u).slice(0, 40); });
  var hits = urls.length ? cache.getAll(cacheKeys) : {};
  var out = new Array(urls.length), todo = [];
  urls.forEach(function (u, i) {
    if (hits[cacheKeys[i]]) out[i] = { status: 200, body: JSON.parse(hits[cacheKeys[i]]) };
    else todo.push(i);
  });
  if (todo.length) {
    var responses = UrlFetchApp.fetchAll(todo.map(function (i) {
      var u = urls[i];
      if (!bearer) u += (u.indexOf('?') === -1 ? '?' : '&') + 'api_key=' + encodeURIComponent(key);
      return { url: u, muteHttpExceptions: true, headers: bearer ? { Authorization: 'Bearer ' + key, Accept: 'application/json' } : { Accept: 'application/json' } };
    }));
    var toCache = {};
    responses.forEach(function (res, j) {
      var i = todo[j], code = res.getResponseCode(), text = res.getContentText();
      var body = null;
      try { body = JSON.parse(text); } catch (e) { body = null; }
      out[i] = { status: code, body: body };
      if (code === 200 && text.length < 95000) toCache[cacheKeys[i]] = text;
    });
    try { if (Object.keys(toCache).length) cache.putAll(toCache, 21600); } catch (e) { /* cache full: fine */ }
  }
  return { responses: out };
}

// ---------------------------------------------------------------------------
// Sign-in with an emailed code
// ---------------------------------------------------------------------------

var CODE_MINUTES = 10, CODE_MAX_ATTEMPTS = 5, SESSION_DAYS = 365;

function allowedEmails_() {
  var pr = props_();
  var list = String(pr.getProperty('OWNER_EMAIL') || '').split(',').map(normEmail_).filter(isEmail_);
  return list;
}

function authRequestCode_(p) {
  var email = normEmail_(p.email);
  if (!isEmail_(email)) throw apiError_('INVALID', 'Please enter a valid email address.');
  rateLimit_('code-global', 20, 3600);
  rateLimit_('code:' + email, 5, 3600);
  if (allowedEmails_().indexOf(email) !== -1) {
    var code = randomDigits_(6);
    withLock_(function () {
      var tab = readTable_('LoginCodes');
      var old = tab.records.filter(function (c) { return c && c.email === email && !c.used_at; });
      old.forEach(function (c) { c.used_at = nowIso_(); c.updated_at = nowIso_(); });
      if (old.length) upsert_('LoginCodes', old);
      upsert_('LoginCodes', [{ id: Utilities.getUuid(), updated_at: nowIso_(), email: email,
        code_hash: hash_('code|' + email + '|' + code),
        expires_at: new Date(Date.now() + CODE_MINUTES * 60000).toISOString(), attempts: 0 }]);
    });
    MailApp.sendEmail({ to: email, name: 'Viewing Journal', subject: 'Your Viewing Journal code: ' + code,
      body: 'Your Viewing Journal sign-in code is ' + code + '. It works for ' + CODE_MINUTES + ' minutes.',
      htmlBody: '<div style="font-family:Helvetica,Arial,sans-serif;padding:24px;background:#f4f3f1">' +
        '<div style="max-width:420px;margin:0 auto;background:#fff;border-radius:12px;padding:26px">' +
        '<div style="font-weight:800;font-size:20px;letter-spacing:.02em">VIEWING JOURNAL</div>' +
        '<p style="color:#444">Your sign-in code:</p>' +
        '<div style="font-size:34px;letter-spacing:8px;font-weight:bold;color:#c8102e;margin:14px 0">' + code + '</div>' +
        '<p style="color:#777;font-size:13px">It works for ' + CODE_MINUTES + ' minutes. If you didn\'t ask for it, ignore this email.</p></div></div>' });
  }
  return { sent: true, minutes: CODE_MINUTES };
}

function authVerifyCode_(p) {
  var email = normEmail_(p.email);
  var code = String(p.code || '').replace(/\D/g, '');
  if (!isEmail_(email) || code.length !== 6) throw apiError_('INVALID_CODE', 'That code isn\'t right. Check the email and try again.');
  rateLimit_('verify:' + email, 15, 900);
  return withLock_(function () {
    var now = Date.now();
    var codes = readTable_('LoginCodes').records.filter(function (c) {
      return c && c.email === email && !c.used_at && Date.parse(c.expires_at) > now;
    }).sort(function (a, b) { return a.updated_at < b.updated_at ? 1 : -1; });
    var c = codes[0];
    if (!c) throw apiError_('INVALID_CODE', 'That code has expired. Ask for a new one.');
    c.attempts = Number(c.attempts || 0) + 1;
    c.updated_at = nowIso_();
    if (c.code_hash !== hash_('code|' + email + '|' + code)) {
      if (c.attempts >= CODE_MAX_ATTEMPTS) c.used_at = nowIso_();
      upsert_('LoginCodes', [c]);
      throw apiError_('INVALID_CODE', c.attempts >= CODE_MAX_ATTEMPTS ? 'Too many wrong tries. Ask for a new code.' : 'That code isn\'t right. Check the email and try again.');
    }
    c.used_at = nowIso_();
    upsert_('LoginCodes', [c]);
    if (allowedEmails_().indexOf(email) === -1) throw apiError_('INVALID_CODE', 'That code isn\'t right.');
    var token = randomToken_();
    var session = { id: Utilities.getUuid(), updated_at: nowIso_(), token_hash: hash_('session|' + token), email: email,
      device_label: String(p.device || 'Unknown device').slice(0, 80), last_seen_at: nowIso_(),
      expires_at: new Date(now + SESSION_DAYS * 86400000).toISOString() };
    upsert_('Sessions', [session]);
    return { token: token, sessionId: session.id, email: email };
  });
}

function requireSession_(token) {
  if (!token || typeof token !== 'string' || token.length < 40) throw apiError_('AUTH', 'Please sign in.');
  var h = hash_('session|' + token);
  var cache = CacheService.getScriptCache();
  var cached = cache.get('sess:' + h);
  var s = cached ? JSON.parse(cached) : null;
  if (!s) {
    s = readTable_('Sessions').records.filter(function (x) { return x && x.token_hash === h; })[0];
    if (!s || s.revoked_at || Date.parse(s.expires_at) < Date.now()) throw apiError_('AUTH', 'Please sign in again.');
    if (allowedEmails_().indexOf(s.email) === -1) throw apiError_('AUTH', 'Please sign in again.');
    cache.put('sess:' + h, JSON.stringify(s), 600);
  }
  // Sliding expiry, refreshed at most once a day.
  if (Date.now() - Date.parse(s.last_seen_at) > 86400000) {
    withLock_(function () {
      s.last_seen_at = nowIso_();
      s.updated_at = nowIso_();
      s.expires_at = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
      upsert_('Sessions', [s]);
    });
    cache.put('sess:' + h, JSON.stringify(s), 600);
  }
  return { session: s };
}

function authSignOut_(p, ctx) {
  withLock_(function () {
    ctx.session.revoked_at = nowIso_();
    ctx.session.updated_at = nowIso_();
    upsert_('Sessions', [ctx.session]);
  });
  CacheService.getScriptCache().remove('sess:' + ctx.session.token_hash);
  return { signedOut: true };
}

function authSignOutOthers_(p, ctx) {
  var n = 0;
  withLock_(function () {
    var others = readTable_('Sessions').records.filter(function (s) { return s && !s.revoked_at && s.id !== ctx.session.id; });
    others.forEach(function (s) { s.revoked_at = nowIso_(); s.updated_at = nowIso_(); CacheService.getScriptCache().remove('sess:' + s.token_hash); });
    if (others.length) upsert_('Sessions', others);
    n = others.length;
  });
  return { signedOut: n };
}

// ---------------------------------------------------------------------------
// Setup, schema, nightly job, backups
// ---------------------------------------------------------------------------

function setup() {
  var pr = props_();
  if (!pr.getProperty('PEPPER')) pr.setProperty('PEPPER', randomToken_());
  if (!pr.getProperty('OWNER_EMAIL')) pr.setProperty('OWNER_EMAIL', normEmail_(Session.getEffectiveUser().getEmail()));
  if (!pr.getProperty('SHEET_ID')) {
    var ss = SpreadsheetApp.create('Viewing Journal — Data');
    ss.setSpreadsheetTimeZone(TZ);
    pr.setProperty('SHEET_ID', ss.getId());
  }
  withLock_(migrate_);
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'nightly') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('nightly').timeBased().everyDays(1).atHour(4).inTimezone(TZ).create();
  UrlFetchApp.fetch('https://api.tvmaze.com/', { muteHttpExceptions: true }); // asks for the "connect to external services" permission now
  var msg = 'Viewing Journal is set up.\nData sheet: ' + ss_().getUrl() +
    '\nYou will sign in as: ' + pr.getProperty('OWNER_EMAIL') +
    '\nTMDB key: ' + (tmdbKey_() ? 'found' : 'not added yet (Script Properties: TMDB_API_KEY)') +
    '\nNext: Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).';
  Logger.log(msg);
  return msg;
}

function ensureMigrated_() {
  if (props_().getProperty('SCHEMA_VERSION') === String(SCHEMA_VERSION)) return;
  withLock_(function () { if (props_().getProperty('SCHEMA_VERSION') !== String(SCHEMA_VERSION)) migrate_(); });
}

/** Adds any missing tabs and columns. Never removes or reorders anything. */
function migrate_() {
  var ss = ss_();
  Object.keys(TABLES).forEach(function (t) {
    var sh = ss.getSheetByName(t) || ss.insertSheet(t);
    var want = columns_(t).map(function (c) { return c[0]; });
    var have = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String).filter(String) : [];
    var missing = want.filter(function (c) { return have.indexOf(c) === -1; });
    if (missing.length) {
      var need = have.length + missing.length;
      if (sh.getMaxColumns() < need) sh.insertColumnsAfter(sh.getMaxColumns(), need - sh.getMaxColumns());
      sh.getRange(1, have.length + 1, 1, missing.length).setValues([missing]);
    }
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold').setBackground('#ecebe8');
    sh.setFrozenRows(1);
    _sheets[t] = sh;
  });
  ['Sheet1', 'Feuille 1', 'Hoja 1', 'Blad1'].forEach(function (n) {
    var sh = ss.getSheetByName(n);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
  props_().setProperty('SCHEMA_VERSION', String(SCHEMA_VERSION));
}

/** Every night between 04:00 and 05:00 London time. */
function nightly() {
  backup_('nightly');
  withLock_(function () {
    var cutoff = Date.now() - 90 * 86400000;
    syncTables_().forEach(function (t) { deleteRowsWhere_(t, function (r) { return r.deleted_at && Date.parse(r.deleted_at) < cutoff; }); });
    deleteRowsWhere_('LoginCodes', function (c) { return Date.parse(c.expires_at) < Date.now() - 86400000; });
    deleteRowsWhere_('Sessions', function (s) { return (s.revoked_at && Date.parse(s.revoked_at) < cutoff) || Date.parse(s.expires_at) < Date.now(); });
  });
  props_().setProperty('LAST_NIGHTLY_AT', nowIso_());
}

function backup_(reason) {
  var pr = props_();
  var folder = null, id = pr.getProperty('BACKUP_FOLDER_ID');
  if (id) { try { folder = DriveApp.getFolderById(id); if (folder.isTrashed()) folder = null; } catch (e) { folder = null; } }
  if (!folder) { folder = DriveApp.createFolder('Viewing Journal Backups'); pr.setProperty('BACKUP_FOLDER_ID', folder.getId()); }
  var stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
  DriveApp.getFileById(pr.getProperty('SHEET_ID')).makeCopy('Viewing Journal backup ' + stamp + (reason === 'nightly' ? '' : ' (' + reason + ')'), folder);
  pr.setProperty('LAST_BACKUP_AT', nowIso_());
  // Keep 30 recent copies plus one a month for a year.
  var files = [], it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next(), m = /^Viewing Journal backup (\d{4}-\d{2})/.exec(f.getName());
    if (m) files.push({ f: f, month: m[1], t: f.getDateCreated().getTime() });
  }
  files.sort(function (a, b) { return b.t - a.t; });
  var kept = {};
  files.forEach(function (x, i) {
    if (i < 30) return;
    if (Date.now() - x.t < 366 * 86400000 && !kept[x.month]) { kept[x.month] = true; return; }
    x.f.setTrashed(true);
  });
}

/** Run from the editor for a backup right now. */
function backupNow() { backup_('manual'); Logger.log('Saved to the "Viewing Journal Backups" folder in Drive.'); }
