// Spofy OTA (Over-The-Air) Auto-Update & Offline Cache Service Worker
// Strategy: Pre-cache core app shell assets on install (preserving the previous valid cache intact
// if any fetch fails), restrict cache cleanup strictly to UI shell caches (NEVER touching audio,
// covers, or IndexedDB), and support verified user-controlled activation (`SKIP_WAITING` + `GET_SW_VERSION`).

const CACHE_NAME = 'spofy-ui-shell-v19';
const UI_SHELL_CACHE_PATTERN = /^spofy-(ota-cache|ui-shell)-v\d+$/;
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
  './js/catalog-filter.js',
  './js/listener-auth.js',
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
  './js/pilot-mode.js',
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
  // Only complete install if EVERY precache asset downloads cleanly;
  // on any network error, the previous UI shell cache remains 100% intact.
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
});

self.addEventListener('message', (event) => {
  const msg = event && event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (msg.type === 'GET_SW_VERSION' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ cacheName: CACHE_NAME, scope: self.registration ? self.registration.scope : '' });
  }
});

self.addEventListener('activate', (event) => {
  // Strictly delete ONLY outdated Spofy UI shell caches (NEVER broad `spofy-` prefix!)
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => UI_SHELL_CACHE_PATTERN.test(k) && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

const PRIVATE_QUERY_RE = /[?&](?:lt|mt|t|token|signature|sig|expires)=/i;

function isPrivateOrSensitiveRequest(req, url) {
  if (!req || !url) return true;
  if (req.headers && req.headers.has('Authorization')) return true;
  if (url.pathname.includes('/functions/v1/')) return true;
  if (/\.workers\.dev$/i.test(url.hostname || '')) return true;
  if (PRIVATE_QUERY_RE.test(url.search || '')) return true;
  return false;
}

function isPrivateOrNoStoreResponse(res) {
  if (!res || !res.headers) return false;
  if (res.status === 206) return true;
  const cc = (res.headers.get('Cache-Control') || '').toLowerCase();
  return cc.includes('private') || cc.includes('no-store');
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // NEVER intercept or cache private API/media requests, tokenized URLs, or cross-origin media
  if (isPrivateOrSensitiveRequest(req, url)) return;

  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200 && !isPrivateOrNoStoreResponse(networkRes)) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return networkRes;
        })
        .catch(() => caches.match(req))
    );
  }
});
