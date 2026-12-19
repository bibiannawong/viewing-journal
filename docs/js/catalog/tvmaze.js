import { getJson, yearOf, stripHtml } from './util.js';

const API = 'https://api.tvmaze.com';
const pic = (image) => image?.original || image?.medium || null;
const small = (image) => image?.medium || image?.original || null;
const gender = (g) => (g === 'Female' ? 'female' : g === 'Male' ? 'male' : null);

/** TVmaze: free, keyless, TV only. */
const LANGS = { English: 'en', Japanese: 'ja', Korean: 'ko', Chinese: 'zh', Cantonese: 'cn', Mandarin: 'zh', French: 'fr', German: 'de', Spanish: 'es', Italian: 'it', Swedish: 'sv', Danish: 'da', Norwegian: 'no', Dutch: 'nl', Portuguese: 'pt', Thai: 'th', Hindi: 'hi', Turkish: 'tr', Russian: 'ru', Polish: 'pl', Finnish: 'fi', Icelandic: 'is', Hebrew: 'he', Arabic: 'ar' };
const originOf = (s) => {
  const c = s.network?.country?.code || s.webChannel?.country?.code || null;
  return { countries: c && /^[A-Z]{2}$/.test(c) ? [c] : [], language: LANGS[s.language] || null };
};

export function tvmazeProvider(opts = {}) {
  const get = (p) => getJson(API + p, opts);

  const showSummary = (s) => ({
    ref: `tvmaze:tv:${s.id}`, source: 'tvmaze', media_type: 'tv', name: s.name,
    year: yearOf(s.premiered), poster: small(s.image), overview: stripHtml(s.summary),
    popularity: s.weight || 0,
  });

  return {
    name: 'tvmaze',
    async search(q) {
      const [shows, people] = await Promise.all([
        get(`/search/shows?q=${encodeURIComponent(q)}`),
        get(`/search/people?q=${encodeURIComponent(q)}`).catch(() => []),
      ]);
      return {
        titles: shows.map((r) => showSummary(r.show)),
        people: people.slice(0, 5).map((r) => ({ key: `tvmaze:${r.person.id}`, name: r.person.name, photo: small(r.person.image), known_for: 'TV', subtitle: '' })),
      };
    },

    async title(_mt, id) {
      const s = await get(`/shows/${id}?embed[]=cast&embed[]=crew&embed[]=seasons`);
      const credits = [];
      (s._embedded?.cast || []).slice(0, 30).forEach((c, i) => credits.push({
        key: `tvmaze:${c.person.id}`, name: c.person.name, role: 'cast', character: c.character?.name || '',
        photo: small(c.person.image), gender: gender(c.person.gender), order: i,
      }));
      const seen = new Set();
      for (const c of s._embedded?.crew || []) {
        const role = c.type === 'Creator' || c.type === 'Developer' ? 'creator' : /Writer|Story/.test(c.type) ? 'writer' : /Director/.test(c.type) ? 'director' : null;
        if (!role || seen.has(role + c.person.id)) continue;
        seen.add(role + c.person.id);
        credits.push({ key: `tvmaze:${c.person.id}`, name: c.person.name, role, job: c.type, photo: small(c.person.image), gender: gender(c.person.gender) });
      }
      return {
        ref: `tvmaze:tv:${s.id}`, source: 'tvmaze', source_id: String(s.id), media_type: 'tv',
        name: s.name, year: yearOf(s.premiered), poster: pic(s.image), backdrop: null,
        overview: stripHtml(s.summary), runtime: s.averageRuntime || s.runtime || null,
        genres: s.genres || [], credits, ...originOf(s),
        seasons: (s._embedded?.seasons || [])
          .filter((x) => x.number != null)
          .map((x) => ({ number: x.number, name: x.name || `Season ${x.number}`, episode_count: x.episodeOrder || null })),
      };
    },

    async origin(_mediaType, id) {
      return originOf(await get(`/shows/${id}`));
    },

    async season(id, n) {
      const eps = await get(`/shows/${id}/episodes?specials=0`);
      return {
        season: Number(n),
        episodes: eps.filter((e) => e.season === Number(n)).map((e) => ({
          season: e.season, episode: e.number, name: e.name, airdate: e.airdate,
          runtime: e.runtime || null, still: small(e.image), overview: stripHtml(e.summary),
        })),
      };
    },

    async episodes(id, { fromSeason = 1 } = {}) {
      const [s, eps] = await Promise.all([
        get(`/shows/${id}?embed[]=cast&embed[]=crew&embed[]=seasons`),
        get(`/shows/${id}/episodes?specials=0`),
      ]);
      return {
        network: s.network?.name || s.webChannel?.name || null,
        earlierAired: eps.filter((e) => e.season < fromSeason && e.airdate).length,
        episodes: eps.filter((e) => e.season >= fromSeason).map((e) => ({ season: e.season, episode: e.number, name: e.name, airdate: e.airdate || null, airstamp: e.airstamp || null, runtime: e.runtime || null, overview: stripHtml(e.summary) })),
      };
    },

    async person(id) {
      const [p, cast, crew] = await Promise.all([
        get(`/people/${id}`),
        get(`/people/${id}/castcredits?embed=show`).catch(() => []),
        get(`/people/${id}/crewcredits?embed=show`).catch(() => []),
      ]);
      const byRef = new Map();
      const add = (show, role, extra = {}) => {
        if (!show) return;
        const base = showSummary(show);
        const cur = byRef.get(base.ref) || { ...base, roles: [], character: '', job: '' };
        if (!cur.roles.includes(role)) cur.roles.push(role);
        if (extra.job) cur.job = cur.job ? `${cur.job}, ${extra.job}` : extra.job;
        byRef.set(base.ref, cur);
      };
      for (const c of cast) add(c._embedded?.show, 'cast');
      for (const c of crew) {
        const role = c.type === 'Creator' ? 'creator' : /Writer/.test(c.type) ? 'writer' : /Director/.test(c.type) ? 'director' : null;
        if (role) add(c._embedded?.show, role, { job: c.type });
      }
      return {
        key: `tvmaze:${p.id}`, name: p.name, photo: pic(p.image), bio: '',
        known_for: 'TV', birthday: p.birthday || null, credits: [...byRef.values()],
      };
    },
  };
}
