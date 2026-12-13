import { getJson, mapLimit } from './util.js';

const API = 'https://www.wikidata.org/w/api.php';
const FILM = ['Q11424', 'Q506240', 'Q24869', 'Q202866', 'Q93204'];   // film, TV film, feature, animated, documentary
const SERIES = ['Q5398426', 'Q581714', 'Q1259759', 'Q526877'];        // TV series, animated series, miniseries, web series
const commons = (file, w = 400) =>
  file ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=${w}` : null;

const vals = (e, p) => (e?.claims?.[p] || []).map((c) => c.mainsnak?.datavalue?.value).filter((v) => v != null);
const ids = (e, p) => vals(e, p).map((v) => v.id).filter(Boolean);
const label = (e) => e?.labels?.en?.value || e?.labels?.['en-gb']?.value || Object.values(e?.labels || {})[0]?.value || '';
const yearOfEntity = (e) => {
  const years = vals(e, 'P577').map((v) => Number(String(v.time).slice(1, 5))).filter(Boolean);
  return years.length ? Math.min(...years) : null;
};
const minutes = (e) => {
  const d = vals(e, 'P2047')[0];
  if (!d) return null;
  const n = Math.abs(Number(d.amount));
  if (/Q11574$/.test(d.unit)) return Math.round(n / 60);
  if (/Q25235$/.test(d.unit)) return Math.round(n * 60);
  return Math.round(n);
};
const mediaTypeOf = (e) => (ids(e, 'P31').some((q) => SERIES.includes(q)) ? 'tv' : 'movie');

/** Wikidata: keyless; used for films (and people) when no TMDB credential is set. */
export function wikidataProvider(opts = {}) {
  const api = (params) => {
    const u = new URL(API);
    for (const [k, v] of Object.entries({ format: 'json', origin: '*', ...params })) u.searchParams.set(k, v);
    return getJson(u.toString(), opts);
  };
  async function entities(qids, props = 'labels|claims') {
    const out = {};
    const chunks = [];
    for (let i = 0; i < qids.length; i += 50) chunks.push(qids.slice(i, i + 50));
    await mapLimit(chunks, 3, async (chunk) => {
      const d = await api({ action: 'wbgetentities', ids: chunk.join('|'), props, languages: 'en|en-gb' });
      Object.assign(out, d.entities || {});
    });
    return out;
  }
  async function searchIds(srsearch, limit = 12) {
    const d = await api({ action: 'query', list: 'search', srsearch, srlimit: String(limit), srnamespace: '0' });
    return (d.query?.search || []).map((s) => s.title).filter((t) => /^Q\d+$/.test(t));
  }

  return {
    name: 'wikidata',
    async search(q, type) {
      const filter = type === 'tv' ? 'haswbstatement:P31=Q5398426' : 'haswbstatement:P31=Q11424';
      const [titleIds, personIds] = await Promise.all([
        searchIds(`${q} ${filter}`),
        type ? Promise.resolve([]) : searchIds(`${q} haswbstatement:P106=Q33999`, 4).catch(() => []), // actors
      ]);
      const ents = await entities([...titleIds, ...personIds]);
      return {
        titles: titleIds.map((id) => ents[id]).filter(Boolean).map((e) => ({
          ref: `wikidata:${mediaTypeOf(e)}:${e.id}`, source: 'wikidata', media_type: mediaTypeOf(e),
          name: label(e), year: yearOfEntity(e), poster: commons(vals(e, 'P3383')[0], 342), overview: '', popularity: 0,
        })),
        people: personIds.map((id) => ents[id]).filter(Boolean).map((e) => ({
          key: `wikidata:${e.id}`, name: label(e), photo: commons(vals(e, 'P18')[0], 185), known_for: 'Acting', subtitle: '',
        })),
      };
    },

    async title(_mt, qid) {
      const film = (await entities([qid], 'labels|claims|descriptions'))[qid];
      if (!film) throw Object.assign(new Error('Not found'), { status: 404 });
      const cast = ids(film, 'P161').slice(0, 24);
      const dirs = ids(film, 'P57').slice(0, 6);
      const writers = ids(film, 'P58').slice(0, 8);
      const genres = ids(film, 'P136').slice(0, 6);
      const people = await entities([...new Set([...cast, ...dirs, ...writers, ...genres])]);
      // Character names live in P453 qualifiers on each cast statement.
      const charIds = (film.claims?.P161 || []).flatMap((c) => (c.qualifiers?.P453 || []).map((q) => q.datavalue?.value?.id)).filter(Boolean);
      const chars = charIds.length ? await entities([...new Set(charIds)].slice(0, 50), 'labels') : {};
      const charFor = (pid) => {
        const st = (film.claims?.P161 || []).find((c) => c.mainsnak?.datavalue?.value?.id === pid);
        const cid = st?.qualifiers?.P453?.[0]?.datavalue?.value?.id;
        return cid ? label(chars[cid]) : '';
      };
      const person = (pid, role, i) => {
        const e = people[pid];
        const sex = ids(e, 'P21')[0];
        return {
          key: `wikidata:${pid}`, name: label(e) || pid, role, character: role === 'cast' ? charFor(pid) : '',
          job: role === 'director' ? 'Director' : role === 'writer' ? 'Screenplay' : '',
          photo: commons(vals(e, 'P18')[0], 185),
          gender: sex === 'Q6581072' ? 'female' : sex === 'Q6581097' ? 'male' : null, order: i,
        };
      };
      return {
        ref: `wikidata:${mediaTypeOf(film)}:${qid}`, source: 'wikidata', source_id: qid, media_type: mediaTypeOf(film),
        name: label(film), year: yearOfEntity(film), poster: commons(vals(film, 'P3383')[0], 500), backdrop: null,
        overview: film.descriptions?.en?.value || '', runtime: minutes(film),
        genres: genres.map((g) => label(people[g]).replace(/ film$/, '')).filter(Boolean),
        credits: [...cast.map((p, i) => person(p, 'cast', i)), ...dirs.map((p) => person(p, 'director')), ...writers.map((p) => person(p, 'writer'))],
        seasons: [],
      };
    },

    async season() {
      return { season: 1, episodes: [] };
    },

    async episodes() {
      return { network: null, episodes: [], earlierAired: 0 };
    },

    async person(qid) {
      const [me, castIds, dirIds, writerIds] = await Promise.all([
        entities([qid], 'labels|claims|descriptions'),
        searchIds(`haswbstatement:P161=${qid}`, 120),
        searchIds(`haswbstatement:P57=${qid}`, 60),
        searchIds(`haswbstatement:P58=${qid}`, 60),
      ]);
      const p = me[qid];
      const all = [...new Set([...castIds, ...dirIds, ...writerIds])];
      const films = await entities(all);
      const credits = all.map((id) => films[id]).filter(Boolean).map((e) => {
        const mt = mediaTypeOf(e);
        const roles = [castIds.includes(e.id) && 'cast', dirIds.includes(e.id) && 'director', writerIds.includes(e.id) && 'writer'].filter(Boolean);
        return {
          ref: `wikidata:${mt}:${e.id}`, media_type: mt, name: label(e), year: yearOfEntity(e),
          poster: commons(vals(e, 'P3383')[0], 342), roles, character: '',
          job: roles.filter((r) => r !== 'cast').map((r) => (r === 'director' ? 'Director' : 'Writer')).join(', '),
          popularity: 0,
        };
      }).filter((c) => c.name);
      return {
        key: `wikidata:${qid}`, name: label(p), photo: commons(vals(p, 'P18')[0], 500),
        bio: p?.descriptions?.en?.value || '', known_for: '', birthday: vals(p, 'P569')[0]?.time?.slice(1, 11) || null,
        credits,
      };
    },
  };
}

export { FILM };
