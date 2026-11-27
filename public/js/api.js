// Thin JSON client. All catalogue calls go through our server, which holds the credentials.
export class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const listeners = new Set();
export const onUnauthorized = (fn) => listeners.add(fn);

async function call(method, path, body) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (res.status === 401 && !path.startsWith('/api/auth')) listeners.forEach((f) => f());
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`);
  return data;
}
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();

export const api = {
  me: () => call('GET', '/api/me'),
  signupOpen: () => call('GET', '/api/auth/signup-open'),
  signup: (b) => call('POST', '/api/auth/signup', b),
  login: (b) => call('POST', '/api/auth/login', b),
  logout: () => call('POST', '/api/auth/logout'),
  changePassword: (password) => call('POST', '/api/auth/password', { password }),
  home: () => call('GET', `/api/home?${qs({ today: localToday() })}`),
  tracking: () => call('GET', `/api/tracking?${qs({ today: localToday() })}`),
  search: (q, type) => call('GET', `/api/catalog/search?${qs({ q, type })}`),
  catalogTitle: (ref) => call('GET', `/api/catalog/title?${qs({ ref })}`),
  season: (ref, season) => call('GET', `/api/catalog/season?${qs({ ref, season })}`),
  providers: (ref) => call('GET', `/api/catalog/providers?${qs({ ref })}`),
  fillOriginal: (limit = 150) => call('POST', '/api/titles/fill-original', { limit }),
  person: (key) => call('GET', `/api/catalog/person?${qs({ key })}`),
  saveTitle: (b) => call('POST', '/api/titles', b),
  savedTitle: (id) => call('GET', `/api/titles/${id}`),
  patchTitle: (id, b) => call('PATCH', `/api/titles/${id}`, b),
  watches: (p) => call('GET', `/api/watches?${qs(p)}`),
  watch: (id) => call('GET', `/api/watches/${id}`),
  addWatch: (b) => call('POST', '/api/watches', b),
  patchWatch: (id, b) => call('PATCH', `/api/watches/${id}`, b),
  delWatch: (id) => call('DELETE', `/api/watches/${id}`),
  lists: () => call('GET', '/api/lists'),
  list: (id) => call('GET', `/api/lists/${id}`),
  addList: (name) => call('POST', '/api/lists', { name }),
  renameList: (id, name) => call('PATCH', `/api/lists/${id}`, { name }),
  delList: (id) => call('DELETE', `/api/lists/${id}`),
  addToList: (id, b) => call('POST', `/api/lists/${id}/items`, b),
  removeFromList: (id, titleId) => call('DELETE', `/api/lists/${id}/items/${titleId}`),
  recap: (p) => call('GET', `/api/recap?${qs(p)}`),
  exportData: () => call('GET', '/api/export'),
  importJsonPreview: (data) => call('POST', '/api/import/json/preview', { data }),
  importJsonCommit: (data) => call('POST', '/api/import/json/commit', { data }),
  importTextPreview: (text, order) => call('POST', '/api/import/text/preview', { text, order }),
  importTextCommit: (rows, skipDuplicates = false) => call('POST', '/api/import/text/commit', { rows, skipDuplicates }),
  importWatchlist: (items) => call('POST', '/api/import/watchlist', { items }),
};
