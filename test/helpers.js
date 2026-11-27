import http from 'node:http';
import { createDb } from '../server/db.js';
import { createCatalog } from '../server/catalog/index.js';
import { createApp } from '../server/app.js';

// A small fake catalogue in the normalised provider format.
const P = (id, name, gender, extra = {}) => ({ key: `tmdb:${id}`, name, gender, photo: `https://img.example/${id}.jpg`, ...extra });
export const PEOPLE = {
  villeneuve: P(137427, 'Denis Villeneuve', 'male'),
  ferguson: P(933238, 'Rebecca Ferguson', 'female'),
  chalamet: P(1190668, 'Timothée Chalamet', 'male'),
  zendaya: P(505710, 'Zendaya', 'female'),
  adams: P(9273, 'Amy Adams', 'female'),
  scott: P(6542, 'Adam Scott', 'male'),
  erickson: P(77777, 'Dan Erickson', 'male'),
};
const credit = (p, role, order, character = '') => ({ ...p, role, order, character, job: role === 'director' ? 'Director' : role === 'writer' ? 'Screenplay' : '' });

export const TITLES = {
  'tmdb:movie:693134': { name: 'Dune: Part Two', year: 2024, runtime: 167, genres: ['Science Fiction', 'Adventure'],
    credits: [credit(PEOPLE.chalamet, 'cast', 0, 'Paul'), credit(PEOPLE.zendaya, 'cast', 1, 'Chani'), credit(PEOPLE.ferguson, 'cast', 2, 'Jessica'), credit(PEOPLE.villeneuve, 'director'), credit(PEOPLE.villeneuve, 'writer')] },
  'tmdb:movie:438631': { name: 'Dune', year: 2021, runtime: 155, genres: ['Science Fiction', 'Adventure'],
    credits: [credit(PEOPLE.chalamet, 'cast', 0, 'Paul'), credit(PEOPLE.ferguson, 'cast', 1, 'Jessica'), credit(PEOPLE.villeneuve, 'director')] },
  'tmdb:movie:841': { name: 'Dune', year: 1984, runtime: 137, genres: ['Science Fiction'], credits: [] },
  'tmdb:movie:329865': { name: 'Arrival', year: 2016, runtime: 116, genres: ['Drama', 'Science Fiction'],
    credits: [credit(PEOPLE.adams, 'cast', 0, 'Louise'), credit(PEOPLE.villeneuve, 'director')] },
  'tmdb:tv:95396': { name: 'Severance', year: 2022, runtime: 50, genres: ['Drama', 'Mystery'],
    credits: [credit(PEOPLE.scott, 'cast', 0, 'Mark'), credit(PEOPLE.erickson, 'creator')], seasons: [{ number: 1, name: 'Season 1', episode_count: 9 }, { number: 2, name: 'Season 2', episode_count: 10 }] },
  'tmdb:movie:999': { name: 'Unknown Indie', year: 2019, runtime: null, genres: [], credits: [] },
  'tmdb:movie:11647': { name: 'Infernal Affairs', original_name: '無間道', year: 2002, runtime: 101, genres: ['Crime'], credits: [] },
};

export function fakeProvider() {
  const calls = { title: 0 };
  const details = (ref) => {
    const t = TITLES[ref];
    if (!t) throw Object.assign(new Error('Not found in catalogue'), { status: 404 });
    const [, mt, id] = ref.split(':');
    return { ref, source: 'tmdb', source_id: id, media_type: mt, poster: `https://img.example/p${id}.jpg`, backdrop: null, overview: `${t.name} overview`, seasons: [], ...t };
  };
  return {
    calls,
    name: 'tmdb',
    async search(q) {
      const nq = q.toLowerCase();
      const titles = Object.keys(TITLES).filter((r) => TITLES[r].name.toLowerCase().includes(nq)).map((r) => {
        const d = details(r);
        return { ref: r, source: 'tmdb', media_type: d.media_type, name: d.name, year: d.year, poster: d.poster, overview: d.overview, popularity: d.year };
      }).sort((a, b) => b.popularity - a.popularity);
      const people = Object.values(PEOPLE).filter((p) => p.name.toLowerCase().includes(nq)).map((p) => ({ key: p.key, name: p.name, photo: p.photo, known_for: 'Acting' }));
      return { titles, people };
    },
    async title(mt, id) { calls.title++; return details(`tmdb:${mt}:${id}`); },
    async season(id, n) {
      return { season: +n, episodes: Array.from({ length: 9 }, (_, i) => ({ season: +n, episode: i + 1, name: `Episode ${i + 1}`, runtime: 50 + i, airdate: '2022-02-18', overview: `What happens in episode ${i + 1}.` })) };
    },
    async providers(mt, id) {
      return id === '693134' ? { link: 'https://www.themoviedb.org/movie/693134/watch?locale=GB', stream: [{ name: 'Netflix', logo: null }], free: [], rent: [{ name: 'Apple TV', logo: null }], buy: [] } : null;
    },
    async episodes(id) {
      if (String(id) !== '95396') return { network: null, episodes: [] };
      const day = (base, add) => { const d = new Date(base + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + add); return d.toISOString().slice(0, 10); };
      const s1 = Array.from({ length: 9 }, (_, i) => ({ season: 1, episode: i + 1, name: `S1 E${i + 1}`, airdate: day('2022-02-18', i * 7), airstamp: null, runtime: 50 }));
      const s2 = Array.from({ length: 10 }, (_, i) => ({ season: 2, episode: i + 1, name: `S2 E${i + 1}`, airdate: day('2026-10-10', i * 7), airstamp: `${day('2026-10-10', i * 7)}T02:00:00+00:00`, runtime: 55 }));
      return { network: 'Apple TV+', episodes: [...s1, ...s2] };
    },
    async person(id) {
      const p = Object.values(PEOPLE).find((x) => x.key === `tmdb:${id}`);
      const credits = Object.entries(TITLES).filter(([, t]) => t.credits.some((c) => c.key === p.key)).map(([ref, t]) => ({
        ref, media_type: ref.split(':')[1], name: t.name, year: t.year, poster: null,
        roles: [...new Set(t.credits.filter((c) => c.key === p.key).map((c) => c.role))], character: '', job: '',
      }));
      return { key: p.key, name: p.name, photo: p.photo, bio: '', known_for: 'Acting', credits };
    },
  };
}

/** Starts the real app on a random port backed by in-process PostgreSQL. */
export async function startServer({ allowedEmails = 'me@example.com,other@example.com' } = {}) {
  const db = await createDb({ pglite: true });
  const provider = fakeProvider();
  const catalog = createCatalog({ providers: { tmdb: provider } });
  const server = http.createServer(createApp({ db, catalog, config: { allowedEmails, rateLimit: false } }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, db, provider, close: async () => { server.close(); await db.close(); } };
}

/** A client with its own cookie jar — i.e. a separate device/browser session. */
export function client(base) {
  let cookie = '';
  async function call(method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  }
  return {
    get: (p) => call('GET', p),
    post: (p, b = {}) => call('POST', p, b),
    patch: (p, b = {}) => call('PATCH', p, b),
    del: (p) => call('DELETE', p, {}),
    get cookie() { return cookie; },
  };
}
