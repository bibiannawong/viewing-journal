export class CatalogError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

/** GET JSON with a timeout. Raw responses are not cached (they can be large); see memo(). */
export async function getJson(url, { headers = {}, fetchImpl = globalThis.fetch } = {}) {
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
  return res.json();
}

/** Small LRU cache of *normalised* catalogue results, with in-flight de-duplication. */
const memoStore = new Map();
const MEMO_MAX = 400;
export function memo(key, ttl, fn) {
  const hit = memoStore.get(key);
  if (hit && hit.exp > Date.now()) { memoStore.delete(key); memoStore.set(key, hit); return hit.value; }
  const value = Promise.resolve().then(fn);
  memoStore.set(key, { value, exp: Date.now() + ttl });
  value.catch(() => memoStore.delete(key));
  while (memoStore.size > MEMO_MAX) memoStore.delete(memoStore.keys().next().value);
  return value;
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
