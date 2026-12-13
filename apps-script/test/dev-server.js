// Runs the app (docs/) against the imitation Apps Script back end, for trying it out and browser tests.
//   node apps-script/test/dev-server.js [port]
// Extra endpoints for tests: GET /test/code (latest sign-in code), POST /test/offline?on=1, GET /test/sheet?t=Watches
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeEnv } from './gas-mock.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DOCS = path.join(here, '..', '..', 'docs');
const env = makeEnv({ tmdbKey: process.env.NO_TMDB ? '' : 'k'.repeat(32) });
env.ctx.setup();
let offline = false, slowMs = Number(process.env.SLOW_MS || 300);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api' && req.method === 'POST') {
    if (offline) { req.socket.destroy(); return; }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => setTimeout(() => {
      const out = env.ctx.handle_(body);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
    }, slowMs));
    return;
  }
  if (url.pathname === '/test/code') {
    const m = env.state.outbox.length ? /(\d{6})/.exec(env.state.outbox.at(-1).subject) : null;
    res.end(m ? m[1] : '');
    return;
  }
  if (url.pathname === '/test/offline') { offline = url.searchParams.get('on') === '1'; res.end(String(offline)); return; }
  if (url.pathname === '/test/sheet') {
    const sh = env.sheet(url.searchParams.get('t'));
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ rows: sh.getLastRow() - 1, sample: sh.rows.slice(0, 3) }));
    return;
  }
  if (url.pathname === '/test/fetches') { res.end(String(env.state.fetches)); return; }
  if (url.pathname === '/js/config.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' }).end("export const API_URL = '/api';\nexport const APP_VERSION = 'dev';\n");
    return;
  }
  let file = path.join(DOCS, decodeURIComponent(url.pathname));
  if (!file.startsWith(DOCS)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404).end('not found'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(Number(process.argv[2] || 8787), () => console.log(`http://localhost:${process.argv[2] || 8787}/`));
