// Delta Board Service Worker

const CACHE_VERSION = '{{VERSION}}';
const CACHE_NAME = `deltaboard-v${CACHE_VERSION}`;

const APP_SHELL = [
  '/',
  '{{ASSETS}}/css/shared.css',
  '{{ASSETS}}/css/styles.css',
  '{{ASSETS}}/js/app.js',
  '{{ASSETS}}/js/theme.js',
  '{{ASSETS}}/js/board.js',
  '{{ASSETS}}/js/connection.js',
  '{{ASSETS}}/js/dedup.js',
  '{{ASSETS}}/js/landing.js',
  '{{ASSETS}}/js/merge.js',
  '{{ASSETS}}/js/operations.js',
  '{{ASSETS}}/js/review.js',
  '{{ASSETS}}/js/storage.js',
  '{{ASSETS}}/js/sync.js',
  '{{ASSETS}}/js/types.js',
  '{{ASSETS}}/js/validation.js',
  '/images/mark.svg',
  '/images/happy-delta.svg',
  '/images/sad-delta.svg',
  '/favicon.svg',
  '/favicon.ico',
  '/favicon-16x16.png',
  '/favicon-32x32.png',
  '/apple-touch-icon.png',
  '/android-chrome-192x192.png',
  '/android-chrome-512x512.png',
  '/manifest.json',
  '/404.html'
];

// Install: pre-cache the app shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL.map((path) => new Request(path, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

// Activate: clean up old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names
          .filter((name) => name.startsWith('deltaboard-v') && name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      ))
      .then(() => self.clients.claim())
  );
});

// Fetch: network-first for navigation, cache-first for static assets
self.addEventListener('fetch', (event) => {
  // Skip non-GET requests
  if (event.request.method !== 'GET') return;

  // Keep the offline HTML paired with the assets installed alongside it.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .catch(() => caches.match('/', { cacheName: CACHE_NAME }))
    );
    return;
  }

  // Static assets: cache-first
  event.respondWith(
    caches.match(event.request, { cacheName: CACHE_NAME })
      .then((cached) => cached || fetch(event.request))
  );
});
