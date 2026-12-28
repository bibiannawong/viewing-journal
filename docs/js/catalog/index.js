import { tmdbProvider } from './tmdb.js';
import { tvmazeProvider } from './tvmaze.js';
import { wikidataProvider } from './wikidata.js';
import { CatalogError, norm, parseRef, parsePersonKey, memo } from './util.js';

export { CatalogError, norm, parseRef };

/**
 * Catalogue facade. With a TMDB credential, TMDB answers everything; otherwise
 * TVmaze covers TV and Wikidata covers films. TMDB calls go through the Apps
 * Script back end (catalog/proxy.js), so your key never reaches the browser.
 */
export function createCatalog({ tmdbKey, tmdbOpts, providers } = {}) {
  const p = providers || {
    ...(tmdbKey ? { tmdb: tmdbProvider(tmdbKey, tmdbOpts) } : {}),
    tvmaze: tvmazeProvider(),
    wikidata: wikidataProvider(),
  };
  const primary = p.tmdb ? 'tmdb' : null;

  const pick = (source) => {
    const prov = p[source];
    if (!prov) throw new CatalogError(`The ${source} catalogue is not configured`, 400);
    return prov;
  };

  function rank(q, titles) {
    const nq = norm(q);
    return titles
      .map((t, i) => ({ t, s: (norm(t.name) === nq ? 100 : norm(t.name).startsWith(nq) ? 40 : 0) + Math.min(30, Math.log10((t.popularity || 0) + 1) * 10) - i * 0.5 + (t.poster ? 3 : 0) }))
      .sort((a, b) => b.s - a.s)
      .map((x) => x.t);
  }

  return {
    status: () => ({ primary: primary || 'tvmaze+wikidata', sources: Object.keys(p) }),

    async search(q, type) {
      q = String(q || '').trim();
      if (q.length < 2) return { titles: [], people: [] };
      if (primary) return memo(`s2|${type || ''}|${q.toLowerCase()}`, 3600e3, () => pick(primary).search(q, type));
      const jobs = [];
      if (type !== 'movie' && p.tvmaze) jobs.push(p.tvmaze.search(q, 'tv'));
      if (type !== 'tv' && p.wikidata) jobs.push(p.wikidata.search(q, type === 'movie' ? 'movie' : undefined));
      const settled = await Promise.allSettled(jobs);
      const ok = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);
      if (!ok.length) throw settled[0]?.reason || new CatalogError('Catalogue unreachable');
      return {
        titles: rank(q, ok.flatMap((r) => r.titles)).slice(0, 20),
        people: ok.flatMap((r) => r.people).slice(0, 6),
      };
    },

    async title(ref) {
      const { source, media_type, id } = parseRef(ref);
      if (source === 'manual') throw new CatalogError('Manual titles have no catalogue entry', 404);
      return memo(`t2|${ref}`, 6 * 3600e3, () => pick(source).title(media_type, id));
    },

    async season(ref, n) {
      const { source, id } = parseRef(ref);
      if (source === 'manual') return { season: Number(n), episodes: [] };
      return memo(`se|${ref}|${n}`, 6 * 3600e3, () => pick(source).season(id, n));
    },

    /** All episodes with air dates; with fromSeason, only that season onwards (plus counts for earlier ones). */
    async episodes(ref, { fromSeason = 1 } = {}) {
      const { source, id } = parseRef(ref);
      if (source === 'manual') return { network: null, episodes: [], earlierAired: 0 };
      return memo(`ep|${ref}|${fromSeason}`, 3 * 3600e3, () => pick(source).episodes(id, { fromSeason, title: () => this.title(ref) }));
    },

    /** {countries, language} for a title, or null when the catalogue can't say. */
    async origin(ref) {
      const { source, media_type, id } = parseRef(ref);
      const prov = p[source];
      if (!prov?.origin) return null;
      return memo(`or|${ref}`, 24 * 3600e3, () => prov.origin(media_type, id));
    },

    async providers(ref) {
      const { source, media_type, id } = parseRef(ref);
      const prov = p[source];
      if (!prov?.providers) return null;
      return memo(`pr|${ref}`, 12 * 3600e3, () => prov.providers(media_type, id));
    },

    async person(key) {
      const { source, id } = parsePersonKey(key);
      return memo(`p|${key}`, 6 * 3600e3, () => pick(source).person(id));
    },
  };
}
