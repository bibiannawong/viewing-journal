// Viewing Journal service worker: keeps the app's own files on the device so it
// opens instantly and offline. Your data lives in IndexedDB, not here.
const VERSION = 'vj-2.1.1';
const FILES = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
  'js/app.js', 'js/api.js', 'js/config.js', 'js/remote.js', 'js/store.js', 'js/engine.js',
  'js/ui.js', 'js/views.js', 'js/views2.js', 'js/views3.js', 'js/sheets.js', 'js/trakt.js', 'js/share.js', 'js/celebrate.js', 'data/world.json',
  'js/catalog/index.js', 'js/catalog/util.js', 'js/catalog/proxy.js', 'js/catalog/tmdb.js', 'js/catalog/tvmaze.js', 'js/catalog/wikidata.js',
  'js/logic/recap.js', 'js/logic/tracking.js', 'js/logic/importer.js', 'js/logic/fun.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('vj-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Google, catalogues and images: straight to the network
  // App files come from the device. A new release (a new VERSION above) replaces them all at once.
  e.respondWith(caches.open(VERSION).then(async (c) => (await c.match(e.request, { ignoreSearch: true })) || fetch(e.request)));
});
