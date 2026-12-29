/* ==========================================================================
   Service Worker — Paisawise Finance Tracker
   App-shell cache only. Never intercepts Supabase or non-GET requests.
   ========================================================================== */
const CACHE_PREFIX = 'paisawise-app-shell-';
const CACHE_NAME = CACHE_PREFIX + 'v14';

const APP_SHELL = [
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/format.js',
  './js/store.js',
  './js/ledger.js',
  './js/sync.js',
  './js/ui-forms.js',
  './js/notifications.js',
  './js/app.js',
  './js/gate.js',
  './js/planner.js',
  './js/planning.js',
  './js/statement.js',
  './js/monthly-pdf.js',
  './js/reports.js',
  './js/settings.js',
  './fonts/plus-jakarta-sans-400.woff2',
  './fonts/plus-jakarta-sans-600.woff2',
  './fonts/plus-jakarta-sans-700.woff2',
  './fonts/jetbrains-mono-400.woff2',
  './fonts/jetbrains-mono-500.woff2',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // Only activate a complete release. Keep the previous shell on failure.
      .then((cache) => cache.addAll(APP_SHELL.map((url) =>
        new Request(url, { cache: 'reload' })
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    url.search = '';
    if (url.href === self.registration.scope) url.pathname += 'index.html';
  }
  // Restrict cache-first handling to known static assets in this scope.
  if (!shellUrls.has(url.href)) return;
  event.respondWith(
    caches.match(url.href, { cacheName: CACHE_NAME })
      .then((cached) => cached || fetch(req))
  );
});

const shellUrls = new Set(APP_SHELL.map((path) =>
  new URL(path, self.registration.scope).href
));
