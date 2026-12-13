# Viewing Journal

A private journal for what you watch: quick logging with ratings and notes, cast-and-crew filmographies, a watchlist and custom lists, Google Docs and Trakt import, Up next and an airing schedule, and monthly, yearly and all-time recaps.

## Version 2: free, no server to wake up

The app now runs entirely in your browser and is hosted free on GitHub Pages (`docs/`). Your journal lives in a private Google Sheet, written by a small Google Apps Script back end (`apps-script/Code.gs`). Each device keeps a full copy of the journal, so the app opens straight away, works offline, and saves to Google in the background.

| Part | Where | Cost |
|---|---|---|
| The app | `docs/` on GitHub Pages | £0 |
| Your data | Google Sheet *Viewing Journal — Data*, backed up nightly to Drive (*Viewing Journal Backups*) | £0 |
| Sign-in, sync, TMDB | `apps-script/Code.gs`, deployed as a Web app from your Google account | £0 |

### Set it up (about 10 minutes)

1. **Back end.** At script.google.com, create a project called *Viewing Journal*. Replace the contents of `Code.gs` with `apps-script/Code.gs` from this repo and save.
2. **TMDB key.** Project Settings → Script Properties → add `TMDB_API_KEY` with your TMDB key (the same one Render used). Without it the app falls back to TVmaze and Wikidata.
3. **Run setup.** Choose `setup` in the function menu, press Run, and allow the permissions. It creates the Sheet, the nightly backup and sets you (this Google account) as the only person who can sign in. To sign in with a different email, set `OWNER_EMAIL` in Script Properties.
4. **Deploy.** Deploy → New deployment → Web app. Execute as: *Me*. Who has access: *Anyone*. Copy the Web app URL (it ends in `/exec`).
5. **Connect the app.** Paste that URL into `docs/js/config.js`.
6. **Host the app.** Make this repository public (Settings → General → Change visibility) and turn on Pages (Settings → Pages → Deploy from a branch → `main` → `/docs`). The app appears at `https://<your-github-name>.github.io/viewing-journal/`.

### Move your journal across

1. In the old app (Render), go to **Import, export & account → Export backup**.
2. In the new app, sign in with the emailed code, then **Import, export & account → Import backup** and choose that file. Every watch, rating, note, list and credit edit comes across. Watches already in the journal are skipped, so importing twice is safe.
3. Keep the app open until the menu shows **Saved**. Then the old Render service and Neon database can be deleted.

### How sync works

- Every change is saved on the device first and sent to the Sheet in the background. If you're offline it waits ("Offline · N waiting") and sends when you're back.
- Changes from your other devices arrive when you open the app, every minute while it's open, or with **Sync now**.
- If the same item was edited on two devices, the later edit wins.
- Deleting keeps a marker for 90 days so other devices also delete it; then the nightly job removes it.

### Updating

- **App:** change files in `docs/` and bump `VERSION` in `docs/sw.js`. Devices pick it up the next time the app opens and show "Viewing Journal has been updated".
- **Back end:** paste the new `Code.gs`, then Deploy → Manage deployments → Edit → Version: New version → Deploy. The URL stays the same.

### Tests

```bash
node --test apps-script/test/*.test.js          # back end against an imitation of Apps Script
node apps-script/test/dev-server.js 8787 &       # the app + imitation back end, for trying it locally
python3 apps-script/test/e2e.py http://localhost:8787 backup.json shots/   # browser run-through
```

---

## Version 1 (Node + PostgreSQL on Render)

The original server version is kept below (`server/`, `public/`) until your journal has moved across.


## What's inside

```
server/
  index.js            starts the HTTP server
  app.js              REST API, auth, static files, CSP, CSRF checks
  schema.sql          database schema (applied automatically on start)
  db.js               PostgreSQL pool (or in-process PGlite for dev/tests)
  auth.js             scrypt passwords, HttpOnly session cookies, rate limiting
  recap.js            recap maths (totals, streaks, rankings, calendar, comparisons)
  importer.js         Google Docs / text / table parser with ambiguity flags
  catalog/            TMDB, TVmaze and Wikidata adapters (server-side only)
public/               the phone-first web app (no build step)
test/                 API, import, recap and catalogue tests (node --test)
test/browser/e2e.py   optional Playwright run-through of the whole app
render.yaml           one-click deploy to Render
```

**Data scoping.** Every user row has a `user_id`. Watches, list items and titles reference `(id, user_id)` pairs, so the database itself refuses links across accounts. Every query also filters by the signed-in user.

**Catalogue.** If `TMDB_API_KEY` is set, TMDB answers all searches, details, seasons and filmographies. Otherwise TVmaze covers TV and Wikidata covers films and people. The browser never sees a key: all catalogue calls go through `/api/catalog/*`. Titles are saved to your journal when you log them or save them to a list. Credits the catalogue lacks can be filled in by hand, and those edits only affect your journal.

## Run it locally (2 minutes)

Requires Node 20+.

```bash
npm install
DATABASE_URL=pglite npm run dev     # in-memory database, resets when stopped
# open http://localhost:3000 and create your account
```

For a persistent local database, use `DATABASE_URL=postgres://…` (any PostgreSQL 13+).

## Deploy (free tiers are enough)

### Option A: Render (simplest, web service + database together)

1. Push this folder to a private GitHub repository.
2. On render.com, choose **New → Blueprint** and select the repo. It reads `render.yaml` and creates the web service and the Postgres database.
3. In the web service's **Environment**, optionally set `TMDB_API_KEY` and `ALLOWED_EMAILS`.
4. Open the `.onrender.com` URL and create your account. That first account owns the journal.

Note: free Render Postgres databases expire after a limited period. Check Render's current terms, or use Option B for the database and export backups regularly.

### Option B: any Node host + Neon or Supabase Postgres

1. Create a free Postgres database on Neon (neon.tech) or Supabase and copy its connection string.
2. Deploy the app to any Node host (Render web service, Railway, Fly.io, a VPS) with:
   - build: `npm ci --omit=dev`
   - start: `npm start`
   - env: `DATABASE_URL`, optional `TMDB_API_KEY`, optional `ALLOWED_EMAILS`
3. The schema is created automatically on first start.

Serve it over HTTPS (all of the hosts above do). Session cookies are marked `Secure` when the request arrives over HTTPS.

## Credentials you may need

| Variable | Required? | Where to get it |
|---|---|---|
| `DATABASE_URL` | Yes | From your Postgres provider (Render creates it for you) |
| `TMDB_API_KEY` | Recommended | Free at themoviedb.org → Settings → API. Either the v3 "API Key" or the v4 "Read Access Token" works |
| `ALLOWED_EMAILS` | Optional | Your own email(s). If unset, only the first account can sign up |

Without TMDB you still get real data: TVmaze for TV (episodes, cast, crew, photos) and Wikidata for films (cast, directors, writers, runtime, genres). Wikidata rarely has posters, so films show the initials placeholder. TMDB gives posters, backdrops and photos for everything.

## Using it on your phone

Open the site in Safari or Chrome and choose **Add to Home Screen**. It opens full-screen like an app. The red **Log a watch** button is always one tap away. On desktop, press `l` to log a watch or `/` to search.

## Imports and backups

- **Import, export & account → Paste from Google Docs.** Paste a table (Docs copies tables as tab-separated text) or free-form lines. It understands dates like `12/03/2024`, `3 Mar`, `Sat 3rd Feb 2024` and `March 9, 2025`; headings like `March 2024`; ratings like `8/10`, `4/5`, `★★★★` and `8.5/10`; episodes like `S01E02`, `1x02` and `Season 1 Episode 2`; times; runtimes; and the word `rewatch`. Every row is previewed. Ambiguous dates (03/04), missing years, unmatched or ambiguous titles, rescaled ratings and rows already in your journal are flagged. You can correct each row, pick the right title, or keep an unmatched row as your own title before saving.
- **Export backup** downloads a Viewing Journal JSON file with all watches, titles, credit edits and lists. **Import backup** previews, then merges, skipping watches you already have.

## Tests

```bash
npm test     # 24 tests: two-session sync, account isolation, CSRF, search,
             # lists, rewatches, credits, imports, backups, recaps, adapters
```

The tests run against a real PostgreSQL engine in-process (PGlite) with a fixture catalogue. They also check each catalogue adapter against responses in that provider's documented format.

Optional browser run-through: start `node test/dev-server.js`, which prints a URL, then run `python3 test/browser/e2e.py <url>` (needs `pip install playwright && playwright install chromium`).
