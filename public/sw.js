// ===================================================
// SP-PPT SEMI-OFFLINE SERVICE WORKER (v2)
// ===================================================
const SHELL_CACHE = 'spppt-shell-v2';
const MEDIA_CACHE = 'spppt-media-v2';
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
];

const BYPASS_HOSTS = [
  'firestore.googleapis.com',
  'firebase.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firebasestorage.googleapis.com',
  'firebaseinstallations.googleapis.com',
  'script.google.com',
  'script.googleusercontent.com',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(PRECACHE_URLS);
    } catch {
      // ignore individual precache failures in dev
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith('spppt-') && k !== SHELL_CACHE && k !== MEDIA_CACHE)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Only handle http/https
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Always bypass backend API proxy, Firebase RPC/Auth, and Apps Script calls
  if (url.pathname.startsWith('/api/')) return;
  if (BYPASS_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith('.' + h))) return;

  // Navigation requests (HTML): Network-First with cached index.html fallback
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          const cache = await caches.open(SHELL_CACHE);
          cache.put('./index.html', fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
      }
    })());
    return;
  }

  const isSameOrigin = url.origin === self.location.origin;
  const isMediaOrFont =
    url.hostname === 'iili.io' ||
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com';

  // Ignore Vite HMR / websocket / dev-only internals beyond static assets
  if (isSameOrigin && (url.pathname.includes('/@vite/') || url.pathname.includes('__vite_ping'))) {
    return;
  }

  // Static assets, Google Fonts, Sarung Samarinda & Logos: Stale-While-Revalidate
  if (isSameOrigin || isMediaOrFont) {
    const targetCache = isMediaOrFont ? MEDIA_CACHE : SHELL_CACHE;
    event.respondWith((async () => {
      const cache = await caches.open(targetCache);
      const cached = await cache.match(req);

      const networkPromise = fetch(req)
        .then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            cache.put(req, res.clone()).catch(() => {});
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }

      const fresh = await networkPromise;
      return fresh || Response.error();
    })());
  }
});
