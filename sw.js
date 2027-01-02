/* Yanfa3 service worker.
   Every same-origin file comes from the network first, so opening the app always
   runs the newest build; the cache is only the offline fallback. A new worker
   takes over at once and the page reloads once so the fresh code is what runs. */

const CACHE = 'yanfa3-v123';
const V = '123';   // bump together with CACHE and with the ?v= stamps in index.html
const SHELL = [
  './',
  'index.html',
  'assets/css/app.css?v=' + V,
  'assets/css/fonts.css?v=' + V,
  'assets/js/app.js?v=' + V,
  'assets/js/firebase.js?v=' + V,
  'assets/js/profanity.js?v=' + V,
  'assets/js/profanity.global.js?v=' + V,
  'data/feed.json',
  'manifest.webmanifest',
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

function putInCache(request, response) {
  const copy = response.clone();
  caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('.mp4')) return;   // never cache video

  event.respondWith(
    fetch(request, { cache: 'no-store' })
      .then((response) => {
        if (response && response.ok) putInCache(request, response);
        return response;
      })
      .catch(() =>
        caches.match(request).then((hit) =>
          hit || (request.mode === 'navigate' ? caches.match('index.html') : undefined)
        ).then((hit) => hit || Response.error())
      )
  );
});
