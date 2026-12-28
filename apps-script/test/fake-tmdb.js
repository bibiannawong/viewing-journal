// A tiny imitation of the TMDB v3 API, in TMDB's own response format.
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

const PEOPLE = {
  137427: { name: 'Denis Villeneuve', gender: 2, dept: 'Directing' },
  1190668: { name: 'Timothée Chalamet', gender: 2, dept: 'Acting' },
  505710: { name: 'Zendaya', gender: 1, dept: 'Acting' },
  6542: { name: 'Adam Scott', gender: 2, dept: 'Acting' },
  1100: { name: 'Tony Leung Chiu-wai', gender: 2, dept: 'Acting' },
  77777: { name: 'Dan Erickson', gender: 2, dept: 'Writing' },
};
const cast = (id, character, order) => ({ id: +id, name: PEOPLE[id].name, gender: PEOPLE[id].gender, profile_path: `/p${id}.jpg`, character, order });

const MOVIES = {
  693: { title: 'Meet the Fockers', release_date: '2004-12-22', runtime: 115, genres: ['Comedy'], cast: [], crew: [] },
  693134: { title: 'Dune: Part Two', release_date: '2024-02-27', runtime: 167, genres: ['Science Fiction', 'Adventure'],
    cast: [cast(1190668, 'Paul Atreides', 0), cast(505710, 'Chani', 1)], crew: [{ id: 137427, name: 'Denis Villeneuve', job: 'Director', department: 'Directing', gender: 2 }] },
  438631: { title: 'Dune', release_date: '2021-09-15', runtime: 155, genres: ['Science Fiction'],
    cast: [cast(1190668, 'Paul Atreides', 0)], crew: [{ id: 137427, name: 'Denis Villeneuve', job: 'Director', department: 'Directing', gender: 2 }] },
  329865: { title: 'Arrival', release_date: '2016-11-10', runtime: 116, genres: ['Drama', 'Science Fiction'], cast: [], crew: [{ id: 137427, name: 'Denis Villeneuve', job: 'Director', department: 'Directing', gender: 2 }] },
  11647: { title: 'Infernal Affairs', original_title: '無間道', country: 'HK', lang: 'cn', release_date: '2002-12-12', runtime: 101, genres: ['Crime', 'Thriller'], cast: [cast(1100, 'Chan Wing-yan', 0)], crew: [] },
};
// Severance: season 2 has aired, season 3 is airing now (weekly, around today).
const TV = {
  2288: { name: 'Prison Break', first_air_date: '2005-08-29', runtime: 45, genres: ['Drama'], network: 'FOX', cast: [], creators: [], seasons: { 1: Array.from({ length: 22 }, (_, i) => day(-7000 + i * 7)) } },
  95396: { name: 'Severance', first_air_date: '2022-02-17', runtime: 50, genres: ['Drama', 'Mystery'], network: 'Apple TV+',
    cast: [cast(6542, 'Mark Scout', 0)], creators: [{ id: 77777, name: 'Dan Erickson', gender: 2, profile_path: null }],
    seasons: { 1: Array.from({ length: 9 }, (_, i) => day(-1000 + i * 7)), 2: Array.from({ length: 10 }, (_, i) => day(-300 + i * 7)), 3: Array.from({ length: 8 }, (_, i) => day(-14 + i * 7)) } },
};

const img = (p) => p;
// TMDB community scores [vote_average, vote_count]; Meet the Fockers has too few votes to show.
const VOTES = { 693134: [8.153, 6543], 438631: [7.8, 13210], 11647: [7.9, 2890], 693: [6.3, 3], 95396: [8.4, 2100], 2288: [8.05, 5600] };
const votes = (id) => (VOTES[id] ? { vote_average: VOTES[id][0], vote_count: VOTES[id][1] } : { vote_average: 0, vote_count: 0 });
export function fakeTmdb() {
  return (url) => {
    const u = new URL(url);
    if (!u.searchParams.get('api_key') && !u.searchParams.get('language')) return { status: 401, body: { status_message: 'no key' } };
    const p = u.pathname.replace(/^\/3/, '');
    let m;
    if ((m = /^\/search\/(multi|movie|tv)$/.exec(p))) {
      const q = (u.searchParams.get('query') || '').toLowerCase();
      const results = [];
      if (m[1] !== 'tv') for (const [id, x] of Object.entries(MOVIES)) if (x.title.toLowerCase().includes(q) || (x.original_title || '').includes(q)) results.push({ media_type: 'movie', id: +id, title: x.title, original_title: x.original_title || x.title, release_date: x.release_date, poster_path: `/m${id}.jpg`, overview: `${x.title} overview`, popularity: 50, ...votes(id) });
      if (m[1] !== 'movie') for (const [id, x] of Object.entries(TV)) if (x.name.toLowerCase().includes(q)) results.push({ media_type: 'tv', id: +id, name: x.name, original_name: x.name, first_air_date: x.first_air_date, poster_path: `/t${id}.jpg`, overview: `${x.name} overview`, popularity: 80, ...votes(id) });
      if (m[1] === 'multi') for (const [id, x] of Object.entries(PEOPLE)) if (x.name.toLowerCase().includes(q)) results.push({ media_type: 'person', id: +id, name: x.name, profile_path: `/p${id}.jpg`, popularity: 10, known_for_department: x.dept, known_for: [] });
      return { status: 200, body: { results } };
    }
    if ((m = /^\/movie\/(\d+)$/.exec(p))) {
      const x = MOVIES[m[1]];
      if (!x) return { status: 404, body: { status_message: 'not found' } };
      return { status: 200, body: { id: +m[1], title: x.title, original_title: x.original_title || x.title, release_date: x.release_date, poster_path: `/m${m[1]}.jpg`, backdrop_path: `/b${m[1]}.jpg`, overview: `${x.title} overview`, ...votes(m[1]), runtime: x.runtime, genres: x.genres.map((name, i) => ({ id: i, name })), credits: { cast: x.cast, crew: x.crew },
        origin_country: [x.country || 'US'], production_countries: [{ iso_3166_1: x.country || 'US' }], original_language: x.lang || 'en' } };
    }
    if ((m = /^\/tv\/(\d+)$/.exec(p))) {
      const x = TV[m[1]];
      if (!x) return { status: 404, body: {} };
      return { status: 200, body: { id: +m[1], name: x.name, original_name: x.name, first_air_date: x.first_air_date, poster_path: `/t${m[1]}.jpg`, backdrop_path: null, overview: `${x.name} overview`, ...votes(m[1]),
        episode_run_time: [x.runtime], origin_country: ['US'], original_language: 'en', genres: x.genres.map((name, i) => ({ id: i, name })), networks: [{ name: x.network }], created_by: x.creators,
        credits: { cast: x.cast, crew: [] }, aggregate_credits: { cast: x.cast.map((c) => ({ ...c, roles: [{ character: c.character }] })), crew: [] },
        seasons: Object.entries(x.seasons).map(([n, eps]) => ({ season_number: +n, name: `Season ${n}`, episode_count: eps.length })) } };
    }
    if ((m = /^\/tv\/(\d+)\/season\/(\d+)$/.exec(p))) {
      const eps = TV[m[1]]?.seasons[m[2]];
      if (!eps) return { status: 404, body: {} };
      return { status: 200, body: { episodes: eps.map((d, i) => ({ season_number: +m[2], episode_number: i + 1, name: `Chapter ${i + 1}`, air_date: d, runtime: 50, still_path: null, overview: '' })) } };
    }
    if ((m = /^\/(movie|tv)\/(\d+)\/watch\/providers$/.exec(p))) {
      return { status: 200, body: { results: m[2] === '95396' ? { GB: { link: 'https://www.themoviedb.org/tv/95396/watch', flatrate: [{ provider_name: 'Apple TV+', logo_path: null, display_priority: 1 }] } } : {} } };
    }
    if ((m = /^\/person\/(\d+)$/.exec(p))) {
      const x = PEOPLE[m[1]];
      if (!x) return { status: 404, body: {} };
      const castCredits = [];
      for (const [id, mv] of Object.entries(MOVIES)) {
        if (mv.cast.some((c) => c.id === +m[1])) castCredits.push({ media_type: 'movie', id: +id, title: mv.title, release_date: mv.release_date, poster_path: `/m${id}.jpg`, character: 'Role', popularity: 5 });
      }
      const crew = [];
      for (const [id, mv] of Object.entries(MOVIES)) for (const c of mv.crew) if (c.id === +m[1]) crew.push({ media_type: 'movie', id: +id, title: mv.title, release_date: mv.release_date, poster_path: `/m${id}.jpg`, job: c.job, department: c.department, popularity: 5 });
      return { status: 200, body: { id: +m[1], name: x.name, profile_path: `/p${m[1]}.jpg`, biography: `${x.name} biography`, known_for_department: x.dept, birthday: '1980-01-01', combined_credits: { cast: castCredits, crew } } };
    }
    return { status: 404, body: { status_message: 'unknown path ' + p } };
  };
}
