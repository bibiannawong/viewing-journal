// Sends TMDB requests through the Apps Script back end, which adds your key.
// Requests made within a few milliseconds of each other go together in one call.
import { remote } from '../remote.js';

let queue = [];
let timer = null;

function flush() {
  timer = null;
  const batch = queue.splice(0, 40);
  if (queue.length) timer = setTimeout(flush, 0);
  remote('tmdb.batch', { requests: batch.map((b) => ({ path: b.path, params: b.params })) })
    .then(({ responses }) => batch.forEach((b, i) => b.resolve(responses[i] || { status: 502, body: null })))
    .catch((e) => batch.forEach((b) => b.reject(e)));
}

/** A fetch() stand-in for the TMDB adapter: same URL in, Response-like object out. */
export function tmdbProxyFetch(url) {
  const u = new URL(url);
  const params = {};
  u.searchParams.forEach((v, k) => { if (k !== 'api_key') params[k] = v; });
  const path = u.pathname.replace(/^\/3/, '');
  return new Promise((resolve, reject) => {
    queue.push({ path, params, resolve, reject });
    if (!timer) timer = setTimeout(flush, 12);
  }).then((r) => ({ status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.body }));
}
