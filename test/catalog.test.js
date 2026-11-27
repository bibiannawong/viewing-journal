// Checks each catalogue adapter against responses in the providers' documented formats.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmdbProvider } from '../server/catalog/tmdb.js';
import { tvmazeProvider } from '../server/catalog/tvmaze.js';
import { wikidataProvider } from '../server/catalog/wikidata.js';
import { createCatalog } from '../server/catalog/index.js';

function stub(routes) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, headers: init.headers });
    const u = new URL(url);
    const hit = routes.find(([re]) => re.test(u.pathname + u.search));
    if (!hit) return new Response('{}', { status: 404 });
    const body = typeof hit[1] === 'function' ? hit[1](u) : hit[1];
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, seen };
}

test('TMDB: search, movie credits split by role and gender, TV seasons, filmography', async () => {
  const { fetchImpl, seen } = stub([
    [/\/search\/multi/, { results: [
      { media_type: 'movie', id: 693134, title: 'Dune: Part Two', release_date: '2024-02-27', poster_path: '/p.jpg', popularity: 300 },
      { media_type: 'tv', id: 95396, name: 'Severance', first_air_date: '2022-02-17', poster_path: null },
      { media_type: 'person', id: 933238, name: 'Rebecca Ferguson', profile_path: '/rf.jpg', known_for_department: 'Acting', known_for: [{ title: 'Dune' }] },
    ] }],
    [/\/movie\/693134/, { id: 693134, title: 'Dune: Part Two', release_date: '2024-02-27', runtime: 167, poster_path: '/p.jpg', backdrop_path: '/b.jpg', genres: [{ name: 'Science Fiction' }],
      credits: { cast: [{ id: 1190668, name: 'Timothée Chalamet', character: 'Paul', gender: 2, order: 0, profile_path: '/tc.jpg' }, { id: 505710, name: 'Zendaya', character: 'Chani', gender: 1, order: 1, profile_path: null }],
        crew: [{ id: 137427, name: 'Denis Villeneuve', job: 'Director', department: 'Directing' }, { id: 137427, name: 'Denis Villeneuve', job: 'Screenplay', department: 'Writing' }, { id: 5, name: 'Grip', job: 'Grip', department: 'Crew' }] } }],
    [/\/tv\/95396\/season\/1/, { episodes: [{ season_number: 1, episode_number: 1, name: 'Good News About Hell', air_date: '2022-02-18', runtime: 57, still_path: '/s.jpg', overview: 'Mark is promoted.' }] }],
    [/\/tv\/95396/, { id: 95396, name: 'Severance', first_air_date: '2022-02-17', episode_run_time: [], last_episode_to_air: { runtime: 50 }, genres: [{ name: 'Drama' }],
      created_by: [{ id: 77777, name: 'Dan Erickson', profile_path: null }],
      seasons: [{ season_number: 0, episode_count: 0 }, { season_number: 1, name: 'Season 1', episode_count: 9 }], networks: [{ name: 'Apple TV+' }],
      credits: { cast: [], crew: [] }, aggregate_credits: { cast: [{ id: 1, name: 'Adam Scott', roles: [{ character: 'Mark S.' }], gender: 2, order: 0 }], crew: [] } }],
    [/\/person\/933238/, { id: 933238, name: 'Rebecca Ferguson', profile_path: '/rf.jpg', biography: 'Swedish actress.', known_for_department: 'Acting',
      combined_credits: { cast: [{ media_type: 'movie', id: 438631, title: 'Dune', release_date: '2021-09-15', character: 'Jessica' }, { media_type: 'tv', id: 1, name: 'Late Show', character: 'Self' }, { media_type: 'tv', id: 2, name: 'Silo', first_air_date: '2023-05-04', character: 'Juliette' }], crew: [] } }],
  ]);
  const t = tmdbProvider('0123456789abcdef0123456789abcdef', { fetchImpl });
  const s = await t.search('dune');
  assert.deepEqual(s.titles.map((x) => [x.ref, x.year]), [['tmdb:movie:693134', 2024], ['tmdb:tv:95396', 2022]]);
  assert.equal(s.titles[0].poster, 'https://image.tmdb.org/t/p/w342/p.jpg');
  assert.equal(s.titles[1].poster, null);
  assert.equal(s.people[0].key, 'tmdb:933238');
  assert.match(seen[0].url, /api_key=0123/, 'v3 key goes in the query string');

  const m = await t.title('movie', 693134);
  assert.equal(m.runtime, 167);
  assert.deepEqual(m.credits.map((c) => [c.name, c.role, c.gender ?? null]), [
    ['Timothée Chalamet', 'cast', 'male'], ['Zendaya', 'cast', 'female'], ['Denis Villeneuve', 'director', null], ['Denis Villeneuve', 'writer', null]]);
  assert.equal(m.credits[1].photo, null, 'missing photo stays empty');

  const tv = await t.title('tv', 95396);
  assert.equal(tv.runtime, 50);
  assert.deepEqual(tv.seasons, [{ number: 1, name: 'Season 1', episode_count: 9 }]);
  assert.equal(tv.credits.find((c) => c.role === 'creator').name, 'Dan Erickson');
  assert.equal(tv.credits[0].character, 'Mark S.');
  const season = await t.season(95396, 1);
  assert.equal(season.episodes[0].name, 'Good News About Hell');
  assert.equal(season.episodes[0].overview, 'Mark is promoted.');

  const all = await t.episodes(95396);
  assert.deepEqual(all.episodes.map((e) => [e.season, e.episode, e.airdate]), [[1, 1, '2022-02-18']]);
  const p = await t.person(933238);
  assert.deepEqual(p.credits.map((c) => c.name), ['Dune', 'Silo'], 'talk-show "Self" appearances skipped');

  const v4 = stub([[/\/search\/multi/, { results: [] }]]);
  await tmdbProvider('eyJ' + 'x'.repeat(100), { fetchImpl: v4.fetchImpl }).search('dune2');
  assert.match(v4.seen[0].headers.Authorization, /^Bearer eyJ/, 'v4 token sent as a bearer header');
  assert.doesNotMatch(v4.seen[0].url, /api_key/);
});

test('TVmaze: show search, cast/crew, episodes and person credits', async () => {
  const show = { id: 44933, name: 'Severance', premiered: '2022-02-18', image: { medium: 'https://static.tvmaze.com/m.jpg', original: 'https://static.tvmaze.com/o.jpg' }, summary: '<p>Mark leads a team.</p>', genres: ['Drama'], averageRuntime: 52, weight: 98 };
  const { fetchImpl } = stub([
    [/\/search\/shows/, [{ score: 0.9, show }]],
    [/\/search\/people/, [{ score: 0.5, person: { id: 1, name: 'Adam Scott', image: null } }]],
    [/\/shows\/44933\/episodes/, [{ season: 1, number: 1, name: 'Good News About Hell', airdate: '2022-02-18', runtime: 57, image: null }, { season: 2, number: 1, name: 'Hello, Ms. Cobel', runtime: 54, summary: '<p>Mark returns.</p>' }]],
    [/\/shows\/44933/, { ...show, _embedded: {
      cast: [{ person: { id: 1, name: 'Adam Scott', gender: 'Male', image: { medium: 'https://static.tvmaze.com/as.jpg' } }, character: { name: 'Mark Scout' } }],
      crew: [{ type: 'Creator', person: { id: 9, name: 'Dan Erickson', gender: 'Male', image: null } }, { type: 'Executive Producer', person: { id: 10, name: 'Ben Stiller' } }],
      seasons: [{ id: 1, number: 1, episodeOrder: 9, name: '' }, { id: 2, number: 2, episodeOrder: 10 }] } }],
    [/\/people\/1\/castcredits/, [{ _embedded: { show } }]],
    [/\/people\/1\/crewcredits/, []],
    [/\/people\/1$/, { id: 1, name: 'Adam Scott', image: null, birthday: '1973-04-03' }],
  ]);
  const tv = tvmazeProvider({ fetchImpl });
  const s = await tv.search('severance');
  assert.equal(s.titles[0].ref, 'tvmaze:tv:44933');
  assert.equal(s.titles[0].overview, 'Mark leads a team.');
  const d = await tv.title('tv', 44933);
  assert.deepEqual(d.credits.map((c) => [c.name, c.role]), [['Adam Scott', 'cast'], ['Dan Erickson', 'creator']]);
  assert.equal(d.seasons[0].name, 'Season 1');
  const se = await tv.season(44933, 2);
  assert.deepEqual(se.episodes.map((e) => [e.name, e.overview]), [['Hello, Ms. Cobel', 'Mark returns.']]);
  const all = await tv.episodes(44933);
  assert.deepEqual(all.episodes.map((e) => [e.season, e.episode]), [[1, 1], [2, 1]]);
  const p = await tv.person(1);
  assert.equal(p.credits[0].ref, 'tvmaze:tv:44933');
});

test('Wikidata: film search, credits with characters and genders, filmography', async () => {
  const claim = (id) => ({ mainsnak: { datavalue: { value: { id } } } });
  const film = {
    id: 'Q61066952', labels: { en: { value: 'Dune' } }, descriptions: { en: { value: '2021 film by Denis Villeneuve' } },
    claims: {
      P31: [claim('Q11424')],
      P577: [{ mainsnak: { datavalue: { value: { time: '+2021-09-03T00:00:00Z' } } } }, { mainsnak: { datavalue: { value: { time: '+2021-10-22T00:00:00Z' } } } }],
      P2047: [{ mainsnak: { datavalue: { value: { amount: '+155', unit: 'http://www.wikidata.org/entity/Q7727' } } } }],
      P161: [{ ...claim('Q1'), qualifiers: { P453: [{ datavalue: { value: { id: 'QC' } } }] } }, claim('Q2')],
      P57: [claim('Q3')], P136: [claim('QG')],
    },
  };
  const people = {
    Q1: { id: 'Q1', labels: { en: { value: 'Timothée Chalamet' } }, claims: { P21: [claim('Q6581097')], P18: [{ mainsnak: { datavalue: { value: 'Timothée Chalamet 2019.jpg' } } }] } },
    Q2: { id: 'Q2', labels: { en: { value: 'Rebecca Ferguson' } }, claims: { P21: [claim('Q6581072')] } },
    Q3: { id: 'Q3', labels: { en: { value: 'Denis Villeneuve' } }, claims: {} },
    QG: { id: 'QG', labels: { en: { value: 'science fiction film' } }, claims: {} },
    QC: { id: 'QC', labels: { en: { value: 'Paul Atreides' } } },
  };
  const { fetchImpl } = stub([
    [/list=search.*P161%3DQ2|list=search.*P161=Q2/, { query: { search: [{ title: 'Q61066952' }] } }],
    [/list=search.*P57|list=search.*P58/, { query: { search: [] } }],
    [/list=search.*P106/, { query: { search: [] } }],
    [/list=search/, { query: { search: [{ title: 'Q61066952' }, { title: 'Property:P1' }] } }],
    [/wbgetentities/, (u) => ({ entities: Object.fromEntries(u.searchParams.get('ids').split('|').map((id) => [id, id === 'Q61066952' ? film : people[id]])) })],
  ]);
  const wd = wikidataProvider({ fetchImpl });
  const s = await wd.search('dune', 'movie');
  assert.deepEqual(s.titles.map((t) => [t.ref, t.name, t.year]), [['wikidata:movie:Q61066952', 'Dune', 2021]]);
  const d = await wd.title('movie', 'Q61066952');
  assert.equal(d.runtime, 155);
  assert.deepEqual(d.genres, ['science fiction']);
  assert.deepEqual(d.credits.map((c) => [c.name, c.role, c.gender, c.character]), [
    ['Timothée Chalamet', 'cast', 'male', 'Paul Atreides'], ['Rebecca Ferguson', 'cast', 'female', ''], ['Denis Villeneuve', 'director', null, '']]);
  assert.match(d.credits[0].photo, /^https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/Timoth/);
  assert.equal(d.poster, null, 'no poster → placeholder in the UI');
  const p = await wd.person('Q2');
  assert.deepEqual(p.credits.map((c) => [c.name, c.roles]), [['Dune', ['cast']]]);
});

test('catalogue facade merges TVmaze and Wikidata when there is no TMDB key, and tolerates one failing', async () => {
  const ok = { search: async () => ({ titles: [{ ref: 'tvmaze:tv:1', name: 'Dune: Prophecy', year: 2024, popularity: 80 }], people: [] }) };
  const down = { search: async () => { throw new Error('down'); } };
  const c = createCatalog({ providers: { tvmaze: ok, wikidata: down } });
  assert.equal(c.status().primary, 'tvmaze+wikidata');
  const r = await c.search('dune');
  assert.equal(r.titles[0].ref, 'tvmaze:tv:1');
  await assert.rejects(createCatalog({ providers: { tvmaze: down, wikidata: down } }).search('dune'));
  assert.deepEqual(await c.search('d'), { titles: [], people: [] }, 'one letter does nothing');
});
