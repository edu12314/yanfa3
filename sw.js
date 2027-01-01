/* Yanfa3 service worker.
   Shell and static assets are cached; pages and the feed JSON stay network-first
   so a new build shows up on the next load instead of being served from cache. */

const CACHE = 'yanfa3-v10';
const SHELL = [
  './',
  'index.html',
  'assets/css/app.css',
  'assets/css/fonts.css',
  'assets/js/app.js',
  'assets/js/firebase.js',
  'data/feed.json',
  'manifest.webmanifest',
  'assets/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('.mp4')) return;   // never cache video

  const networkFirst = request.mode === 'navigate' ||
    url.pathname.endsWith('.json') || url.pathname.endsWith('.html');

  if (networkFirst) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          return response;
        })
        .catch(() => caches.match(request).then((hit) => hit || caches.match('index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        return response;
      });
    })
  );
});
