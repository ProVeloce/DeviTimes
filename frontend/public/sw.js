const CACHE_NAME = 'devi-times-shell-v5';

const CORE_PUBLIC_ASSETS = [
  '/',
  '/index.html',
  '/logo.png',
  '/logo.svg',
  '/favicon.ico',
  '/favicon.svg',
  '/pwa-192.png',
  '/pwa-512.png',
  '/manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const response = await fetch('/');
      if (!response.ok) throw new Error('Could not cache the app shell.');
      await cache.put('/', response.clone());
      await cache.put('/index.html', response.clone());

      const html = await response.text();
      const htmlAssets = [
        ...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css|ico|png|svg|avif|webp|webmanifest))"/g),
      ].map((match) => match[1]);

      let manifestAssets = [];
      try {
        const manifestRes = await fetch('/precache-manifest.json');
        if (manifestRes.ok) {
          const list = await manifestRes.json();
          if (Array.isArray(list)) manifestAssets = list;
        }
      } catch {
        // Fallback to HTML + core public assets
      }

      const allAssets = [...new Set([...CORE_PUBLIC_ASSETS, ...htmlAssets, ...manifestAssets])];
      await Promise.allSettled(allAssets.map((asset) => cache.add(asset)));
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('devi-times-shell-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname === '/api' ||
    url.pathname.startsWith('/api/')
  ) {
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached =
        (await cache.match(request, { ignoreSearch: true })) ??
        (request.mode === 'navigate'
          ? (await cache.match('/', { ignoreSearch: true })) ??
            (await cache.match('/index.html', { ignoreSearch: true }))
          : undefined);

      const networkPromise = fetch(request)
        .then((response) => {
          if (response.ok) {
            void cache.put(request.mode === 'navigate' ? '/' : request, response.clone());
          }
          return response;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }

      const networkResponse = await networkPromise;
      if (networkResponse) return networkResponse;

      if (request.mode === 'navigate') {
        const appShell =
          (await cache.match('/', { ignoreSearch: true })) ??
          (await cache.match('/index.html', { ignoreSearch: true }));
        if (appShell) return appShell;
      }

      return new Response('This page is not available offline.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    })()
  );
});
