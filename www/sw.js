// Spofy OTA (Over-The-Air) Auto-Update & Offline Cache Service Worker
// Strategy: Pre-cache core app shell + Welcome Screen assets on install,
// and use Network-First so any update pushed to GitHub appears immediately when online
// while remaining 100% functional offline.

const CACHE_NAME = 'spofy-ota-cache-v2';
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './css/welcome.css',
  './js/metadata.js',
  './js/storage.js',
  './js/welcome.js',
  './js/bulby-assistant.js',
  './js/app.js',
  './assets/app-icon.png',
  './assets/bulby-sing.png',
  './assets/bulby-cool.png',
  './assets/bulby-love.png',
  './assets/bulby-sleep.png',
  './assets/bulby-tree-cover.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  // Network-first for same-origin app files (HTML, CSS, JS, Bulby sounds & icons)
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return networkRes;
        })
        .catch(() => caches.match(req))
    );
  }
});
