/* Envelopes service worker: keeps the app working offline and updates itself.
   Bump VERSION on every release so phones pick up the new files. */
const VERSION = 'envelopes-1.14.0';
const ASSETS = ['./', 'index.html', 'app.css', 'core.js', 'handoff.js', 'app.js', 'manifest.webmanifest',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await Promise.all(ASSETS.map(async a => {
      const res = await fetch(new Request(a, {cache: 'reload'}));
      if (!res.ok) throw new Error('Could not fetch ' + a);
      await cache.put(a, res);
    }));
    // take over right away so a phone never gets stuck on an old copy
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // only touch this app's caches; other sites on the same github.io address keep theirs
    await Promise.all(keys.filter(k => k.startsWith('envelopes-') && k !== VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(new URL('./', self.location).pathname)) return;
  if (req.mode === 'navigate') {
    event.respondWith((async () => (await (await caches.open(VERSION)).match('index.html')) || fetch(req))());
    return;
  }
  event.respondWith((async () => (await (await caches.open(VERSION)).match(req, {ignoreSearch: true})) || fetch(req))());
});
