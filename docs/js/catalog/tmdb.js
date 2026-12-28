import { getJson, yearOf } from './util.js';

const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';
const img = (p, size) => (p ? `${IMG}${size}${p}` : null);
const gender = (g) => (g === 1 ? 'female' : g === 2 ? 'male' : null);
/** The original-language title, only when it differs from the (English) one shown. */
/** Country codes (ISO 3166-1 alpha-2), main one first, and the original language. */
const originOf = (d) => {
  const c = [...(d.origin_country || []), ...(d.production_countries || []).map((x) => x.iso_3166_1)]
    .filter((x) => /^[A-Z]{2}$/.test(x || ''));
  return { countries: [...new Set(c)].slice(0, 6), language: /^[a-z]{2,3}$/.test(d.original_language || '') ? d.original_language : null };
};
/** TMDB's community score out of 10 (one decimal), only once enough people have voted for it to mean something. */
const score = (r) => (r && r.vote_count >= 5 && r.vote_average > 0
  ? { tmdb_rating: Math.round(r.vote_average * 10) / 10, tmdb_votes: r.vote_count } : { tmdb_rating: null, tmdb_votes: r?.vote_count || 0 });
const original = (r) => {
  const o = r.original_title || r.original_name;
  const n = r.title || r.name;
  return o && n && o.trim().toLowerCase() !== n.trim().toLowerCase() ? o : null;
};

export function tmdbProvider(credential, opts = {}) {
  // v4 read-access tokens are long JWTs; v3 keys are 32 hex characters.
  const bearer = credential.length > 40;
  const get = (path, params = {}) => {
    const u = new URL(API + path);
    for (const [k, v] of Object.entries({ language: 'en-GB', ...params })) u.searchParams.set(k, v);
    if (!bearer) u.searchParams.set('api_key', credential);
    return getJson(u.toString(), { headers: bearer ? { Authorization: `Bearer ${credential}` } : {}, ...opts });
  };

  return {
    name: 'tmdb',
    async search(q, type) {
      const path = type === 'movie' ? '/search/movie' : type === 'tv' ? '/search/tv' : '/search/multi';
      const data = await get(path, { query: q, include_adult: 'false' });
      const titles = [];
      const people = [];
      for (const r of data.results || []) {
        const mt = r.media_type || type;
        if (mt === 'person') {
          people.push({
            key: `tmdb:${r.id}`, name: r.name, photo: img(r.profile_path, 'w185'), popularity: r.popularity || 0,
            known_for: r.known_for_department || '',
            subtitle: (r.known_for || []).map((k) => k.title || k.name).slice(0, 2).join(', '),
          });
        } else if (mt === 'movie' || mt === 'tv') {
          titles.push({
            ref: `tmdb:${mt}:${r.id}`, source: 'tmdb', media_type: mt,
            name: r.title || r.name, original_name: original(r), year: yearOf(r.release_date || r.first_air_date),
            poster: img(r.poster_path, 'w342'), overview: r.overview || '',
            popularity: r.popularity || 0, ...score(r),
          });
        }
      }
      people.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
      return { titles, people };
    },

    async title(mediaType, id) {
      if (mediaType === 'movie') {
        const d = await get(`/movie/${id}`, { append_to_response: 'credits' });
        return {
          ref: `tmdb:movie:${d.id}`, source: 'tmdb', source_id: String(d.id), media_type: 'movie',
          name: d.title, original_name: original(d), year: yearOf(d.release_date), poster: img(d.poster_path, 'w500'),
          backdrop: img(d.backdrop_path, 'w1280'), overview: d.overview || '',
          runtime: d.runtime || null, genres: (d.genres || []).map((g) => g.name),
          credits: credits(d.credits), seasons: [], ...originOf(d), ...score(d),
        };
      }
      const d = await get(`/tv/${id}`, { append_to_response: 'credits,aggregate_credits' });
      const c = credits(d.credits, d.aggregate_credits);
      for (const p of d.created_by || []) {
        c.push({ key: `tmdb:${p.id}`, name: p.name, role: 'creator', job: 'Creator', photo: img(p.profile_path, 'w185'), gender: gender(p.gender) });
      }
      return {
        ref: `tmdb:tv:${d.id}`, source: 'tmdb', source_id: String(d.id), media_type: 'tv',
        name: d.name, original_name: original(d), year: yearOf(d.first_air_date), poster: img(d.poster_path, 'w500'), network: d.networks?.[0]?.name || null,
        backdrop: img(d.backdrop_path, 'w1280'), overview: d.overview || '',
        runtime: (d.episode_run_time || [])[0] || d.last_episode_to_air?.runtime || null,
        genres: (d.genres || []).map((g) => g.name),
        credits: c, ...originOf(d), ...score(d),
        seasons: (d.seasons || [])
          .filter((s) => s.episode_count > 0)
          .map((s) => ({ number: s.season_number, name: s.name, episode_count: s.episode_count })),
      };
    },

    /** Just country and language (a light request, for filling in older titles). */
    async origin(mediaType, id) {
      const d = await get(`/${mediaType === 'tv' ? 'tv' : 'movie'}/${id}`);
      return originOf(d);
    },

    async season(id, n) {
      const d = await get(`/tv/${id}/season/${n}`);
      return {
        season: Number(n),
        episodes: (d.episodes || []).map((e) => ({
          season: e.season_number, episode: e.episode_number, name: e.name,
          airdate: e.air_date, runtime: e.runtime || null, still: img(e.still_path, 'w300'), overview: e.overview || '',
        })),
      };
    },

    /** UK streaming / rent / buy options (data from JustWatch via TMDB). */
    async providers(mediaType, id) {
      const d = await get(`/${mediaType}/${id}/watch/providers`);
      const gb = d.results?.GB;
      if (!gb) return null;
      const list = (xs) => (xs || []).sort((a, b) => (a.display_priority ?? 99) - (b.display_priority ?? 99))
        .map((p) => ({ name: p.provider_name, logo: img(p.logo_path, 'w92') }));
      return { link: gb.link || null, stream: list(gb.flatrate), free: list([...(gb.free || []), ...(gb.ads || [])]), rent: list(gb.rent), buy: list(gb.buy) };
    },

    async episodes(id, { fromSeason = 1, title } = {}) {
      const d = title ? await title() : await this.title('tv', id);
      const seasons = (d.seasons || []).filter((x) => x.number > 0 && x.episode_count > 0);
      const later = seasons.filter((x) => x.number >= fromSeason);
      const loaded = await Promise.all(later.map((x) => this.season(id, x.number).catch(() => ({ episodes: [] }))));
      return {
        network: d.network || null,
        earlierAired: seasons.filter((x) => x.number < fromSeason).reduce((n, x) => n + x.episode_count, 0),
        episodes: loaded.flatMap((x) => x.episodes).map(({ still, ...e }) => ({ ...e, airstamp: null })),
      };
    },

    async person(id) {
      const d = await get(`/person/${id}`, { append_to_response: 'combined_credits' });
      const byRef = new Map();
      const add = (c, role, extra) => {
        if (c.media_type !== 'movie' && c.media_type !== 'tv') return;
        const ref = `tmdb:${c.media_type}:${c.id}`;
        const cur = byRef.get(ref) || {
          ref, media_type: c.media_type, name: c.title || c.name, original_name: original(c),
          year: yearOf(c.release_date || c.first_air_date), poster: img(c.poster_path, 'w342'),
          roles: [], character: '', job: '', popularity: c.popularity || 0, episode_count: c.episode_count || null,
        };
        if (!cur.roles.includes(role)) cur.roles.push(role);
        if (extra.character && !cur.character) cur.character = extra.character;
        if (extra.job) cur.job = cur.job ? `${cur.job}, ${extra.job}` : extra.job;
        byRef.set(ref, cur);
      };
      for (const c of d.combined_credits?.cast || []) {
        // Skip talk-show/self appearances that clutter filmographies.
        if (/^(self|himself|herself|themselves)\b/i.test(c.character || '')) continue;
        add(c, 'cast', { character: c.character });
      }
      for (const c of d.combined_credits?.crew || []) {
        const role = c.department === 'Directing' ? 'director' : c.department === 'Writing' ? 'writer' : c.job === 'Creator' ? 'creator' : null;
        if (role) add(c, role, { job: c.job });
      }
      return {
        key: `tmdb:${d.id}`, name: d.name, photo: img(d.profile_path, 'h632'), bio: d.biography || '',
        known_for: d.known_for_department || '', birthday: d.birthday || null,
        credits: [...byRef.values()],
      };
    },
  };

  function credits(c = {}, agg) {
    const out = [];
    const cast = agg?.cast?.length ? agg.cast : c.cast || [];
    cast.slice(0, 30).forEach((p, i) => out.push({
      key: `tmdb:${p.id}`, name: p.name, role: 'cast',
      character: p.character || p.roles?.[0]?.character || '', photo: img(p.profile_path, 'w185'),
      gender: gender(p.gender), order: p.order ?? i,
    }));
    const crew = agg?.crew?.length ? [...(c.crew || []), ...agg.crew] : c.crew || [];
    const seen = new Set();
    for (const p of crew) {
      const job = p.job || p.jobs?.[0]?.job || '';
      const role = job === 'Director' ? 'director' : p.department === 'Writing' ? 'writer' : null;
      if (!role || seen.has(role + p.id)) continue;
      seen.add(role + p.id);
      if (out.filter((x) => x.role === role).length >= 8) continue;
      out.push({ key: `tmdb:${p.id}`, name: p.name, role, job, photo: img(p.profile_path, 'w185'), gender: gender(p.gender) });
    }
    return out;
  }
}
