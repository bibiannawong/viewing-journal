const cache = new Map();
const MAX = 800;

export class CatalogError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

/** GET JSON with a timeout and a small in-memory TTL cache. */
export async function getJson(url, { headers = {}, ttl = 6 * 3600e3, fetchImpl = globalThis.fetch } = {}) {
  const hit = cache.get(url);
  if (hit && hit.exp > Date.now()) return hit.data;
  let res;
  try {
    res = await fetchImpl(url, {
      headers: { 'User-Agent': 'ViewingJournal/1.0 (personal viewing log)', Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(9000),
    });
  } catch (e) {
    throw new CatalogError(`Catalogue unreachable (${new URL(url).host})`);
  }
  if (res.status === 404) throw new CatalogError('Not found in catalogue', 404);
  if (!res.ok) throw new CatalogError(`Catalogue error ${res.status} from ${new URL(url).host}`);
  const data = await res.json();
  if (cache.size > MAX) cache.delete(cache.keys().next().value);
  cache.set(url, { data, exp: Date.now() + ttl });
  return data;
}

export const yearOf = (d) => (d && /^\d{4}/.test(d) ? Number(String(d).slice(0, 4)) : null);
export const stripHtml = (s) => (s ? String(s).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() : '');
export const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and')
    .replace(/^(the|a|an)\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export function parseRef(ref) {
  const m = /^(tmdb|tvmaze|wikidata|manual):(movie|tv):([A-Za-z0-9_-]+)$/.exec(String(ref || ''));
  if (!m) throw new CatalogError('Bad title reference', 400);
  return { source: m[1], media_type: m[2], id: m[3] };
}

export function parsePersonKey(key) {
  const m = /^(tmdb|tvmaze|wikidata):([A-Za-z0-9_-]+)$/.exec(String(key || ''));
  if (!m) throw new CatalogError('Bad person reference', 400);
  return { source: m[1], id: m[2] };
}

/** Limit concurrency for fan-out requests. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}
