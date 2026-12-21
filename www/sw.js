// Spofy OTA (Over-The-Air) Auto-Update & Offline Cache Service Worker
// Strategy: Pre-cache core app shell + Phase 1 Welcome + Phase 2 Home assets on install,
// and use Network-First so updates pushed to GitHub appear immediately when online
// while remaining 100% functional offline. Never touches IndexedDB user data.

const CACHE_NAME = 'spofy-ota-cache-v8';
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './css/welcome.css',
  './css/bulby.css',
  './css/home.css',
  './css/player.css',
  './css/phase4.css',
  './css/bulby-assistant.css',
  './css/settings.css',
  './js/metadata.js',
  './js/storage.js',
  './js/cover-manager.js',
  './js/playback-history.js',
  './js/welcome.js',
  './js/bulby-assistant.js',
  './js/recommendations.js',
  './js/bulby-avatar.js',
  './js/home.js',
  './js/dynamic-background.js',
  './js/playback-queue.js',
  './js/sleep-timer.js',
  './js/media-session.js',
  './js/lyrics.js',
  './js/audio-metadata.js',
  './js/player-gestures.js',
  './js/player-ui.js',
  './js/search-history.js',
  './js/download-manager.js',
  './js/search.js',
  './js/library.js',
  './js/favorites.js',
  './js/bulby-memory.js',
  './js/bulby-commands.js',
  './js/bulby-ai-client.js',
  './js/bulby-voice.js',
  './js/bulby-chat.js',
  './js/user-preferences.js',
  './js/admin-auth.js',
  './js/activity-log.js',
  './js/diagnostics.js',
  './js/settings.js',
  './js/admin.js',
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
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('spofy-') && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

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
