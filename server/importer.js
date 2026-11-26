// Parses watch logs pasted from Google Docs (tables arrive tab-separated; prose arrives as lines).
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WD = '(?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*,?\\s+)?';
const pad = (n) => String(n).padStart(2, '0');

const valid = (y, m, d) => {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const fullYear = (y) => (y < 100 ? (y > 50 ? 1900 + y : 2000 + y) : y);
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

/** Finds the first date in a string. Returns { match, date, alt, flags } or null. */
export function findDate(s, { order = 'dmy', today, contextYear } = {}) {
  const flags = [];
  const yearFor = (m, d) => {
    flags.push('missing_year');
    let y = contextYear || +today.slice(0, 4);
    if (!contextYear && iso(y, m, d) > today) y -= 1;
    return y;
  };
  let m;
  if ((m = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(s))) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    return valid(y, mo, d) ? { match: m[0], date: iso(y, mo, d), flags } : { match: m[0], date: null, flags: ['invalid_date'] };
  }
  if ((m = /\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b/.exec(s)) && !/^\d{1,2}[.]\d$/.test(m[0])) {
    const a = +m[1], b = +m[2];
    const hasYear = m[3] != null;
    if (!hasYear && !/[/]/.test(m[0])) {
      // "8.5" or "3-4" without a year is more likely a rating or range than a date.
    } else {
      let [d, mo] = order === 'mdy' ? [b, a] : [a, b];
      let alt = null;
      if (a <= 12 && b <= 12 && a !== b) flags.push('ambiguous_date');
      if (!valid(2000, mo, d) && valid(2000, d, mo)) [d, mo] = [mo, d];
      const y = hasYear ? fullYear(+m[3]) : yearFor(mo, d);
      if (!valid(y, mo, d)) return { match: m[0], date: null, flags: ['invalid_date'] };
      if (flags.includes('ambiguous_date') && valid(y, d, mo)) alt = iso(y, d, mo);
      return { match: m[0], date: iso(y, mo, d), alt, flags };
    }
  }
  const dmy = new RegExp(`\\b${WD}(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MONTH_RE}\\.?,?(?:\\s+(\\d{4}|'\\d{2}))?\\b`, 'i').exec(s);
  const mdy = new RegExp(`\\b${WD}${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?(?:\\s+(\\d{4}))?\\b`, 'i').exec(s);
  const hit = dmy && (!mdy || dmy.index <= mdy.index) ? { m: dmy, d: +dmy[1], mo: MONTHS[dmy[2].slice(0, 4).toLowerCase()] ?? MONTHS[dmy[2].slice(0, 3).toLowerCase()], y: dmy[3] }
    : mdy ? { m: mdy, d: +mdy[2], mo: MONTHS[mdy[1].slice(0, 4).toLowerCase()] ?? MONTHS[mdy[1].slice(0, 3).toLowerCase()], y: mdy[3] } : null;
  if (hit) {
    const y = hit.y ? fullYear(+String(hit.y).replace("'", '')) : yearFor(hit.mo, hit.d);
    if (!valid(y, hit.mo, hit.d)) return { match: hit.m[0], date: null, flags: ['invalid_date'] };
    return { match: hit.m[0], date: iso(y, hit.mo, hit.d), flags };
  }
  return null;
}

export function findRating(s) {
  let m;
  if ((m = /(?<![\d/.-])(\d{1,3}(?:\.\d+)?)\s*\/\s*(10|5|100)\b(?![/.-]\d)/.exec(s))) {
    const n = +m[1], of = +m[2];
    return scale(n, of, m[0]);
  }
  if ((m = /(★+)(½)?/.exec(s))) return scale(m[1].length + (m[2] ? 0.5 : 0), 5, m[0]);
  if ((m = /\b(\d(?:\.\d)?)\s*stars?\b/i.exec(s))) return scale(+m[1], 5, m[0]);
  if ((m = /\b(?:rating|rated|score)\s*[:=]?\s*(\d{1,2}(?:\.\d)?)\b/i.exec(s))) return scale(+m[1], 10, m[0]);
  return null;
}
function scale(n, of, match) {
  const flags = [];
  let v = n;
  if (of !== 10) { v = (n / of) * 10; flags.push('rating_scaled'); }
  if (!Number.isInteger(v)) { v = Math.round(v); flags.push('rating_rounded'); }
  v = Math.min(10, Math.max(1, v));
  return n > of ? null : { match, rating: v, flags };
}

export function findEpisode(s) {
  const m = /\bS(\d{1,2})\s*[ .]?\s*E(\d{1,3})\b/i.exec(s) || /\b(\d{1,2})x(\d{1,3})\b/.exec(s) ||
    /\bseason\s*(\d{1,2})[,\s]*(?:episode|ep\.?)\s*(\d{1,3})\b/i.exec(s);
  return m ? { match: m[0], season: +m[1], episode: +m[2] } : null;
}

export function findTime(s) {
  let m = /\b([01]?\d|2[0-3]):([0-5]\d)\s*(am|pm)?\b/i.exec(s);
  let h, min = 0;
  if (m) { h = +m[1]; min = +m[2]; if (m[3]) h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0); }
  else if ((m = /\b(1[0-2]|0?[1-9])(?:[.](\d{2}))?\s*(am|pm)\b/i.exec(s))) { h = (+m[1] % 12) + (/pm/i.test(m[3]) ? 12 : 0); min = +(m[2] || 0); }
  return m ? { match: m[0], time: `${pad(h)}:${pad(min)}` } : null;
}

export function findRuntime(s) {
  let m = /\b(\d)\s*h(?:rs?|ours?)?\s*(\d{1,2})?\s*m?(?:ins?|inutes?)?\b/i.exec(s);
  if (m) return { match: m[0], runtime: +m[1] * 60 + +(m[2] || 0) };
  m = /\b(\d{2,3})\s*(?:min|mins|minutes)\b/i.exec(s);
  return m ? { match: m[0], runtime: +m[1] } : null;
}

const HEADERS = {
  date: /^(date|watched|watched on|day|when|date watched)$/i,
  title: /^(title|film|movie|show|series|name|what|programme|program)$/i,
  rating: /^(rating|score|stars|rated|my rating|out of 10)$/i,
  season: /^(season|series no|s)$/i,
  episode: /^(episode|ep|eps|e|episode no)$/i,
  notes: /^(notes?|comments?|thoughts|review|remarks)$/i,
  time: /^(time|watched at)$/i,
  runtime: /^(runtime|length|duration|mins|minutes)$/i,
  type: /^(type|kind|format|medium)$/i,
  rewatch: /^(rewatch|re-watch|rewatched)$/i,
  year: /^(year|release year|released)$/i,
};

function cleanTitle(t) {
  return String(t || '')
    .replace(/^\s*(?:[-•*·▪◦]|\d+[.)])\s+/, '')
    .replace(/^["'“‘]+|["'”’]+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s,;:–—-]+$/, '')
    .replace(/^[\s,;:–—-]+/, '')
    .trim();
}
function pullYear(title) {
  const m = /\s*[([](\d{4})[)\]]\s*/.exec(title);
  return m ? { title: cleanTitle(title.replace(m[0], ' ')), year: +m[1] } : { title, year: null };
}
const remove = (s, match) => (match ? s.replace(match, ' ') : s);

function splitRow(line, fmt) {
  if (fmt === 'tab') return line.split('\t').map((c) => c.trim());
  if (fmt === 'pipe') return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
  // CSV with quotes
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export function parseImportText(text, { order = 'dmy', today = new Date().toISOString().slice(0, 10) } = {}) {
  const lines = String(text || '').replace(/\r/g, '').replace(/ /g, ' ').split('\n');
  const nonEmpty = lines.filter((l) => l.trim());
  let fmt = 'text';
  if (nonEmpty.filter((l) => l.includes('\t')).length >= Math.max(1, nonEmpty.length / 2)) fmt = 'tab';
  else if (nonEmpty.filter((l) => /\|.*\|/.test(l)).length >= Math.max(1, nonEmpty.length / 2)) fmt = 'pipe';
  else if (nonEmpty.length && splitRow(nonEmpty[0], 'csv').filter((c) => Object.values(HEADERS).some((re) => re.test(c))).length >= 2) fmt = 'csv';

  const rows = [];
  let header = null, contextYear = null, contextDate = null;
  const opts = () => ({ order, today, contextYear });

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) return;
    if (fmt !== 'text') {
      if (/^\|?\s*:?-{3,}/.test(line)) return; // markdown separator row
      const cells = splitRow(rawLine.replace(/[\s]+$/, (m) => (fmt === 'tab' ? m.replace(/[^\t]/g, '') : '')), fmt);
      if (!header && rows.length === 0) {
        const map = cells.map((c) => Object.keys(HEADERS).find((k) => HEADERS[k].test(c.replace(/[*_:]/g, '').trim())) || null);
        if (map.filter(Boolean).length >= 2 && map.includes('title')) { header = map; return; }
      }
      rows.push(header ? fromCells(cells, header, idx + 1, rawLine, opts()) : fromText(cells.join(' — '), idx + 1, rawLine, opts(), null));
      return;
    }
    // Headings such as "March 2024" or "2023" set the year for following lines.
    const heading = new RegExp(`^#*\\s*(?:(?:${MONTH_RE}|films?|movies?|tv|shows?|series|watched|watching|watch|log|diary|journal|list|in|of|my|the|and|&)\\s+)*((?:19|20)\\d{2})\\s*:?$`, 'i').exec(line);
    if (heading) { contextYear = +heading[heading.length - 1]; return; }
    const onlyDate = findDate(line, opts());
    if (onlyDate?.date && cleanTitle(line.replace(onlyDate.match, '')).length === 0) { contextDate = onlyDate; return; }
    const row = fromText(line, idx + 1, rawLine, opts(), contextDate);
    if (row) rows.push(row);
  });
  return { format: fmt === 'text' ? 'text' : `table-${fmt}`, rows: rows.filter(Boolean) };
}

function finish(row, today) {
  if (!row.title) row.flags.push('no_title');
  if (!row.date && !row.flags.includes('invalid_date')) row.flags.push('no_date');
  if (row.date && row.date > today) row.flags.push('future_date');
  row.flags = [...new Set(row.flags)];
  return row;
}

function fromText(line, lineNo, raw, opts, contextDate) {
  const flags = [];
  let rest = line.replace(/^\s*(?:[-•*·▪◦]\s*|\d+[.)]\s+)/, '');
  const ep = findEpisode(rest); rest = remove(rest, ep?.match);
  const rating = findRating(rest); rest = remove(rest, rating?.match);
  const date = findDate(rest, opts); rest = remove(rest, date?.match);
  const time = findTime(rest); rest = remove(rest, time?.match);
  const rt = findRuntime(rest); rest = remove(rest, rt?.match);
  const rewatch = /\b(re-?watch(?:ed)?|again)\b/i.test(rest);
  if (rewatch) rest = rest.replace(/\(?\b(re-?watch(?:ed)?)\b\)?/i, ' ');
  const parts = rest.split(/\s[–—-]\s|\s\|\s|\t|;\s|\s{3,}/).map(cleanTitle).filter((x) => /[\p{L}\p{N}]/u.test(x));
  let { title, year } = pullYear(parts.shift() || '');
  let d = date?.date || null, alt = date?.alt || null;
  if (date) flags.push(...date.flags);
  else if (contextDate) { d = contextDate.date; alt = contextDate.alt || null; flags.push(...contextDate.flags, 'date_from_heading'); }
  if (rating) flags.push(...rating.flags);
  return finish({
    line: lineNo, raw, title, year, media_hint: ep ? 'tv' : null, season: ep?.season ?? null, episode: ep?.episode ?? null,
    date: d, alt_date: alt, time: time?.time || null, rating: rating?.rating ?? null, runtime: rt?.runtime ?? null,
    notes: parts.join(' — ') || null, is_rewatch: rewatch, flags,
  }, opts.today);
}

function fromCells(cells, header, lineNo, raw, opts) {
  const get = (k) => { const i = header.indexOf(k); return i >= 0 ? cells[i] || '' : ''; };
  const flags = [];
  let { title, year } = pullYear(cleanTitle(get('title')));
  if (!year && /^\d{4}$/.test(get('year'))) year = +get('year');
  const ep = findEpisode(title) || findEpisode(`${get('season') && get('episode') ? `S${get('season')}E${get('episode')}` : get('episode')}`);
  if (ep && title.includes(ep.match)) title = cleanTitle(title.replace(ep.match, ' '));
  const dateCell = get('date');
  const date = dateCell ? findDate(dateCell, opts) : null;
  if (date) flags.push(...date.flags); else if (dateCell) flags.push('invalid_date');
  const rcell = get('rating');
  let rating = null;
  if (rcell) {
    rating = findRating(rcell) || (/^\d{1,2}(\.\d)?$/.test(rcell) && +rcell <= 10 ? scale(+rcell, 10, rcell) : null);
    if (rating) flags.push(...rating.flags);
  }
  const time = get('time') ? findTime(get('time')) : null;
  const rt = get('runtime') ? (findRuntime(get('runtime')) || (/^\d{2,3}$/.test(get('runtime')) ? { runtime: +get('runtime') } : null)) : null;
  const type = get('type').toLowerCase();
  return finish({
    line: lineNo, raw, title, year,
    media_hint: /tv|series|show|episode/.test(type) || ep ? 'tv' : /film|movie/.test(type) ? 'movie' : null,
    season: ep?.season ?? null, episode: ep?.episode ?? null,
    date: date?.date || null, alt_date: date?.alt || null, time: time?.time || null,
    rating: rating?.rating ?? null, runtime: rt?.runtime ?? null, notes: get('notes') || null,
    is_rewatch: /^(y|yes|true|x|✓|✔)$/i.test(get('rewatch')), flags,
  }, opts.today);
}
