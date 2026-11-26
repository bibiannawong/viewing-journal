import http from 'node:http';
import { createDb } from './db.js';
import { createCatalog } from './catalog/index.js';
import { createApp } from './app.js';

const env = process.env;
const db = await createDb({ url: env.DATABASE_URL, pglite: env.DATABASE_URL === 'pglite' });
const catalog = createCatalog({ tmdbKey: env.TMDB_API_KEY || env.TMDB_READ_TOKEN || '' });
const handler = createApp({ db, catalog, config: { allowedEmails: env.ALLOWED_EMAILS || '' } });

const port = Number(env.PORT || 3000);
http.createServer(handler).listen(port, () => {
  console.log(`Viewing Journal on http://localhost:${port} — catalogue: ${catalog.status().primary}`);
});
