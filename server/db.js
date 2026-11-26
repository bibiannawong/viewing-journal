import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = fs.readFileSync(path.join(here, 'schema.sql'), 'utf8');

// Keep DATE as 'YYYY-MM-DD' strings (no timezone shifting) and counts as numbers.
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(20, (v) => Number(v));

/**
 * Returns { query(text, params) -> {rows}, tx(fn), exec(sql), close() }.
 * Production uses a pg Pool on DATABASE_URL; tests can pass { pglite: true }
 * to run the same SQL on an in-process PostgreSQL engine.
 */
export async function createDb({ url, pglite = false } = {}) {
  let api;
  if (pglite) {
    const { PGlite } = await import('@electric-sql/pglite');
    const lite = new PGlite({ parsers: { 1082: (v) => v, 20: (v) => Number(v) } });
    await lite.waitReady;
    const wrap = (q) => ({ query: (t, p = []) => q.query(t, p) });
    api = {
      ...wrap(lite),
      exec: (sql) => lite.exec(sql),
      tx: (fn) => lite.transaction((t) => fn(wrap(t))),
      close: () => lite.close(),
    };
  } else {
    if (!url) throw new Error('DATABASE_URL is not set');
    const local = /localhost|127\.0\.0\.1|sslmode=disable/.test(url);
    const pool = new pg.Pool({
      connectionString: url,
      ssl: local ? undefined : { rejectUnauthorized: false },
      max: 5,
    });
    api = {
      query: (t, p = []) => pool.query(t, p),
      exec: (sql) => pool.query(sql),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query('begin');
          const out = await fn({ query: (t, p = []) => client.query(t, p) });
          await client.query('commit');
          return out;
        } catch (e) {
          await client.query('rollback').catch(() => {});
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  }
  await api.exec(SCHEMA);
  return api;
}
