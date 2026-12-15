// Travel Plan — 3-Tier Isolated Incremental PWA Service Worker
// Designed for iPhone Home Screen (standalone) mode:
// 1. Shell cache (Network-First with cache fallback): index.html & navigation
// 2. Immutable chunk cache (Cache-First forever): /assets/*-<hash>.(js|css)
// 3. Persistent media cache (Cache-First forever, hash-delta updated): /icons/* & media
// 4. version.json is NEVER cached (NetworkOnly) so updates are detected immediately.

const TP_SHELL_CACHE = 'travel-plan-shell-v1';
const TP_CHUNKS_CACHE = 'travel-plan-chunks-v1';
const TP_MEDIA_CACHE = 'travel-plan-media-v1';
const TP_META_CACHE = 'travel-plan-meta-v1';
const TP_HASHES_KEY = '/__tp_asset_hashes__.json';

const PRESERVED_CACHES = new Set([
  TP_SHELL_CACHE,
  TP_CHUNKS_CACHE,
  TP_MEDIA_CACHE,
  TP_META_CACHE,
]);

function getBasePath() {
  const scopeUrl = new URL(self.registration.scope);
  return scopeUrl.pathname.endsWith('/') ? scopeUrl.pathname : `${scopeUrl.pathname}/`;
}

self.addEventListener('install', (event) => {
  // Activate immediately so iPhone Home Screen PWAs don't stay stuck on old SW versions
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      try {
        const basePath = getBasePath();
        const shellUrl = new URL('index.html', self.location.origin + basePath).toString();
        const shellCache = await caches.open(TP_SHELL_CACHE);
        const existing = await shellCache.match(shellUrl);
        if (!existing) {
          const res = await fetch(shellUrl, { cache: 'no-cache' });
          if (res.ok) {
            await shellCache.put(shellUrl, res.clone());
            await shellCache.put(self.location.origin + basePath, res);
          }
        }
      } catch {
        // Offline install fallback safe
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Prune legacy caches (including old Workbox precache buckets) while keeping 3-tier caches intact
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => !PRESERVED_CACHES.has(key))
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

function isVersionManifest(url) {
  return url.pathname.endsWith('/version.json') || url.pathname === '/version.json';
}

function isImmutableChunk(url) {
  return /\/assets\/[^/]+\.(?:m?js|css)$/i.test(url.pathname);
}

function isPersistentMedia(url) {
  return (
    /\/icons\/.+\.(?:png|webp|avif|svg|ico)$/i.test(url.pathname) ||
    /\.(?:png|webp|avif|jpg|jpeg|gif|svg|ico|woff2?|ogg|m4a)$/i.test(url.pathname)
  );
}

async function handleNavigation(request) {
  const basePath = getBasePath();
  const shellUrl = new URL('index.html', self.location.origin + basePath).toString();
  const shellCache = await caches.open(TP_SHELL_CACHE);

  try {
    // Network-First with cache: 'no-cache' to revalidate ETag against GitHub Pages CDN immediately
    const networkRes = await fetch(request, { cache: 'no-cache' });
    if (networkRes && networkRes.ok) {
      await shellCache.put(shellUrl, networkRes.clone());
      await shellCache.put(self.location.origin + basePath, networkRes.clone());
      return networkRes;
    }
  } catch {
    // Offline: fall back to cached shell
  }

  const cached =
    (await shellCache.match(shellUrl)) ||
    (await shellCache.match(self.location.origin + basePath)) ||
    (await shellCache.match(request));
  if (cached) return cached;

  return new Response('Offline — please reconnect once to load Travel Plan.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

async function handleCacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const networkRes = await fetch(request);
  if (networkRes && networkRes.ok) {
    await cache.put(request, networkRes.clone());
  }
  return networkRes;
}

async function handleNetworkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const networkRes = await fetch(request, { cache: 'no-cache' });
    if (networkRes && networkRes.ok) {
      await cache.put(request, networkRes.clone());
      return networkRes;
    }
  } catch {
    // Offline fallback
  }
  const cached = await cache.match(request);
  if (cached) return cached;
  return fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache version.json
  if (isVersionManifest(url)) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  // Tier 1: Navigation / HTML shell -> Network-First
  if (request.mode === 'navigate' || url.pathname.endsWith('/index.html')) {
    event.respondWith(handleNavigation(request));
    return;
  }

  // Tier 2: Content-hashed JS/CSS chunks -> Cache-First forever
  if (isImmutableChunk(url)) {
    event.respondWith(handleCacheFirst(request, TP_CHUNKS_CACHE));
    return;
  }

  // Tier 3: Persistent media assets -> Cache-First forever (updated via SYNC_DELTA)
  if (isPersistentMedia(url)) {
    event.respondWith(handleCacheFirst(request, TP_MEDIA_CACHE));
    return;
  }

  // Manifest and other lightweight metadata -> Network-First with shell cache fallback
  event.respondWith(handleNetworkFirst(request, TP_SHELL_CACHE));
});

async function syncDeltaUpdate(payload) {
  const basePath = (payload && payload.base) || getBasePath();
  const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const incomingHashes = (payload && payload.assetHashes) || {};

  // 1. Read previously synced asset hashes
  const metaCache = await caches.open(TP_META_CACHE);
  let previousHashes = {};
  const prevRes = await metaCache.match(TP_HASHES_KEY);
  if (prevRes) {
    try {
      previousHashes = await prevRes.json();
    } catch {
      previousHashes = {};
    }
  }

  // 2. Refresh ONLY changed media assets and prune removed ones
  const mediaCache = await caches.open(TP_MEDIA_CACHE);
  const changedMedia = [];
  for (const [relPath, hash] of Object.entries(incomingHashes)) {
    if (previousHashes[relPath] !== hash) {
      changedMedia.push(relPath);
    }
  }
  const removedMedia = Object.keys(previousHashes).filter((relPath) => !(relPath in incomingHashes));

  await Promise.all([
    ...changedMedia.map(async (relPath) => {
      const url = new URL(relPath, self.location.origin + normalizedBase).toString();
      try {
        const res = await fetch(url, { cache: 'reload' });
        if (res.ok) await mediaCache.put(url, res);
      } catch {
        // Ignore transient offline failures
      }
    }),
    ...removedMedia.map(async (relPath) => {
      const url = new URL(relPath, self.location.origin + normalizedBase).toString();
      await mediaCache.delete(url);
    }),
  ]);

  // 3. Pre-warm fresh shell and ONLY missing hashed entry chunks
  let warmedChunks = 0;
  try {
    const shellUrl = new URL('index.html', self.location.origin + normalizedBase).toString();
    const fetchUrl = payload && payload.buildId ? `${shellUrl}?v=${encodeURIComponent(payload.buildId)}` : shellUrl;
    const shellRes = await fetch(fetchUrl, { cache: 'no-store' });
    if (shellRes.ok) {
      const html = await shellRes.clone().text();
      const shellCache = await caches.open(TP_SHELL_CACHE);
      await shellCache.put(shellUrl, shellRes.clone());
      await shellCache.put(self.location.origin + normalizedBase, shellRes);

      const chunkCache = await caches.open(TP_CHUNKS_CACHE);
      const assetRegex = /(?:src|href)="([^"]*\/assets\/[^"]+\.(?:js|css))"/g;
      const urls = new Set();
      let match;
      while ((match = assetRegex.exec(html)) !== null) {
        urls.add(new URL(match[1], self.location.origin + normalizedBase).toString());
      }

      await Promise.all(
        Array.from(urls).map(async (chunkUrl) => {
          const existing = await chunkCache.match(chunkUrl);
          if (!existing) {
            const res = await fetch(chunkUrl, { cache: 'default' });
            if (res.ok) {
              await chunkCache.put(chunkUrl, res);
              warmedChunks += 1;
            }
          }
        })
      );
    }
  } catch {
    // Offline fallback safe
  }

  // 4. Persist synced hashes map
  await metaCache.put(
    TP_HASHES_KEY,
    new Response(JSON.stringify(incomingHashes), {
      headers: { 'Content-Type': 'application/json' },
    })
  );

  return {
    changedMedia: changedMedia.length,
    removedMedia: removedMedia.length,
    warmedChunks,
  };
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || !data.type) return;

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type !== 'SYNC_DELTA') return;

  const task = syncDeltaUpdate(data.payload)
    .then((summary) => {
      const msg = { type: 'SYNC_DELTA_DONE', summary };
      if (event.ports && event.ports[0]) {
        event.ports[0].postMessage(msg);
      } else if (event.source && typeof event.source.postMessage === 'function') {
        event.source.postMessage(msg);
      }
    })
    .catch(() => {
      const msg = { type: 'SYNC_DELTA_DONE', summary: null };
      if (event.ports && event.ports[0]) {
        event.ports[0].postMessage(msg);
      }
    });

  if (typeof event.waitUntil === 'function') {
    event.waitUntil(task);
  }
});
