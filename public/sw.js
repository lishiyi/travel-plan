// Travel Plan — 3-Tier Isolated Incremental PWA Service Worker
// Designed for iPhone Home Screen (standalone) mode:
// 1. Shell cache (Network-First with 2.5s timeout + cache fallback): index.html, manifest & navigation
// 2. Immutable chunk cache (Cache-First forever, full-precached & pruned): /assets/*-<hash>.(m?js|css)
// 3. Persistent media cache (Cache-First forever, hash-delta updated): /icons/* & media
// 4. version.json is NEVER cached (NetworkOnly) so updates are detected immediately.

const TP_SHELL_CACHE = 'travel-plan-shell-v1';
const TP_CHUNKS_CACHE = 'travel-plan-chunks-v1';
const TP_MEDIA_CACHE = 'travel-plan-media-v1';
const TP_META_CACHE = 'travel-plan-meta-v1';
const TP_HASHES_KEY = '/__tp_asset_hashes__.json';
const TP_BUILD_GENS_KEY = '/__tp_build_generations__.json';
const MAX_RETAINED_BUILD_GENS = 2;
const NETWORK_TIMEOUT_MS = 2500;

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

function normalizeBasePath(basePath) {
  const raw = basePath || getBasePath();
  return raw.endsWith('/') ? raw : `${raw}/`;
}

async function fetchWithTimeout(request, options = {}, timeoutMs = NETWORK_TIMEOUT_MS) {
  if (typeof AbortController === 'undefined') {
    let timer;
    try {
      return await Promise.race([
        fetch(request, options),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('SW_FETCH_TIMEOUT')), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLatestVersionManifest(basePath) {
  try {
    const normalizedBase = normalizeBasePath(basePath);
    const versionUrl = new URL('version.json', self.location.origin + normalizedBase);
    versionUrl.searchParams.set('t', String(Date.now()));
    const res = await fetch(versionUrl.toString(), { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

function isVersionManifest(url) {
  return url.pathname.endsWith('/version.json') || url.pathname === '/version.json';
}

function isImmutableChunk(url) {
  return /\/assets\/[^/]+\.(?:m?js|css|wasm)$/i.test(url.pathname);
}

function isPersistentMedia(url) {
  return (
    /\/icons\/.+\.(?:png|webp|avif|svg|ico)$/i.test(url.pathname) ||
    /\/pdfjs-cmaps\/.+\.bcmap$/i.test(url.pathname) ||
    /\.(?:png|webp|avif|jpg|jpeg|gif|svg|ico|woff2?|ttf|otf|ogg|m4a|bcmap)$/i.test(url.pathname)
  );
}

function extractEntryAssetUrlsFromHtml(html, originBase) {
  const urls = new Set();
  if (!html) return urls;
  const assetRegex = /(?:src|href)="([^"]*\/assets\/[^"]+\.(?:m?js|css))"/g;
  let match;
  while ((match = assetRegex.exec(html)) !== null) {
    try {
      const assetUrl = new URL(match[1], originBase);
      if (assetUrl.origin === self.location.origin) {
        urls.add(assetUrl.toString());
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return urls;
}

async function readBuildGenerations(metaCache) {
  const empty = { activeBuildId: null, latestBuildId: null, generations: {} };
  try {
    const res = await metaCache.match(TP_BUILD_GENS_KEY);
    if (!res) return empty;
    const parsed = await res.json();
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      activeBuildId: typeof parsed.activeBuildId === 'string' ? parsed.activeBuildId : null,
      latestBuildId: typeof parsed.latestBuildId === 'string' ? parsed.latestBuildId : null,
      generations:
        parsed.generations && typeof parsed.generations === 'object' ? parsed.generations : {},
    };
  } catch {
    return empty;
  }
}

async function writeBuildGenerations(metaCache, state) {
  try {
    await metaCache.put(
      TP_BUILD_GENS_KEY,
      new Response(JSON.stringify(state), {
        headers: { 'Content-Type': 'application/json' },
      })
    );
  } catch {
    // Ignore metadata persistence errors
  }
}

async function pruneOldBuildGenerations(metaCache, chunkCache, state) {
  const gens = state.generations || {};
  const activeId = state.activeBuildId;
  const activeGen = activeId ? gens[activeId] : null;

  // Never prune unless the running client's buildId is known and its shell + assets are cached
  if (!activeId || !activeGen || !activeGen.shellCached || !Array.isArray(activeGen.assets)) {
    return 0;
  }

  const retainedIds = new Set();
  retainedIds.add(activeId);
  if (state.latestBuildId && gens[state.latestBuildId]) {
    retainedIds.add(state.latestBuildId);
  }

  // Always retain up to MAX_RETAINED_BUILD_GENS (2) most recent generations
  const sortedIds = Object.keys(gens).sort(
    (a, b) => (gens[b]?.updatedAt || 0) - (gens[a]?.updatedAt || 0)
  );
  for (const id of sortedIds) {
    if (retainedIds.size >= MAX_RETAINED_BUILD_GENS) break;
    retainedIds.add(id);
  }

  const retainedAssetUrls = new Set();
  const nextGenerations = {};
  for (const id of retainedIds) {
    const entry = gens[id];
    if (!entry || !Array.isArray(entry.assets)) continue;
    nextGenerations[id] = entry;
    for (const url of entry.assets) {
      retainedAssetUrls.add(url);
    }
  }

  if (retainedAssetUrls.size === 0) return 0;

  let prunedChunks = 0;
  try {
    const cachedRequests = await chunkCache.keys();
    await Promise.all(
      cachedRequests.map(async (req) => {
        if (!retainedAssetUrls.has(req.url)) {
          const deleted = await chunkCache.delete(req);
          if (deleted) prunedChunks += 1;
        }
      })
    );
  } catch {
    // Ignore cache pruning errors
  }

  state.generations = nextGenerations;
  await writeBuildGenerations(metaCache, state);
  return prunedChunks;
}

let swMaintenanceChain = Promise.resolve();

function runSerializedMaintenance(task) {
  const next = swMaintenanceChain.then(task, task);
  swMaintenanceChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function hasMissingGenerationChunks(chunkCache, entry) {
  if (!entry || !entry.shellCached || !Array.isArray(entry.assets) || entry.assets.length === 0) {
    return true;
  }
  const checks = await Promise.all(
    entry.assets.map(async (url) => Boolean(await chunkCache.match(url)))
  );
  return checks.some((ok) => !ok);
}

async function handleClientBuildActiveUnlocked(buildId) {
  if (typeof buildId !== 'string' || !buildId.trim()) return 0;
  const normalizedId = buildId.trim();
  const metaCache = await caches.open(TP_META_CACHE);
  const chunkCache = await caches.open(TP_CHUNKS_CACHE);
  let state = await readBuildGenerations(metaCache);

  // Self-heal cold launches OR partial installs where any lazy chunk is missing from TP_CHUNKS_CACHE
  const currentGen = state.generations[normalizedId];
  const needsHeal = await hasMissingGenerationChunks(chunkCache, currentGen);
  if (needsHeal) {
    try {
      await syncDeltaUpdateUnlocked({ buildId: normalizedId, base: getBasePath() });
      state = await readBuildGenerations(metaCache);
    } catch {
      // Offline or transient failure: keep existing generations intact
    }
  }

  state.activeBuildId = normalizedId;
  if (state.generations[normalizedId]) {
    state.generations[normalizedId].updatedAt = Date.now();
  }
  await writeBuildGenerations(metaCache, state);
  return pruneOldBuildGenerations(metaCache, chunkCache, state);
}

function handleClientBuildActive(buildId) {
  return runSerializedMaintenance(() => handleClientBuildActiveUnlocked(buildId));
}

async function precacheShellAndAssets(manifest, basePath) {
  const normalizedBase = normalizeBasePath((manifest && manifest.base) || basePath);
  const originBase = self.location.origin + normalizedBase;
  const shellCache = await caches.open(TP_SHELL_CACHE);
  const chunkCache = await caches.open(TP_CHUNKS_CACHE);
  const mediaCache = await caches.open(TP_MEDIA_CACHE);

  const expectedChunkUrls = new Set();
  const expectedMediaUrls = new Set();
  let warmedChunks = 0;
  let failedChunks = 0;
  let failedEntryChunks = 0;

  // 1. Fetch new app shell into memory first (DO NOT overwrite TP_SHELL_CACHE until chunks are cached!)
  const shellUrl = new URL('index.html', originBase).toString();
  let fetchedShellRes = null;
  let shellHtml = '';
  try {
    const fetchUrl =
      manifest && manifest.buildId
        ? `${shellUrl}?v=${encodeURIComponent(manifest.buildId)}`
        : shellUrl;
    const shellRes = await fetch(fetchUrl, { cache: 'no-store' });
    if (shellRes.ok) {
      shellHtml = await shellRes.clone().text();
      fetchedShellRes = shellRes;
    }
  } catch {
    // Offline install/sync fallback safe
  }

  try {
    const manifestUrl = new URL('manifest.webmanifest', originBase).toString();
    const manifestRes = await fetch(manifestUrl, { cache: 'no-store' });
    if (manifestRes.ok) {
      await shellCache.put(manifestUrl, manifestRes);
    }
  } catch {
    // Offline fallback safe
  }

  // 2. Collect full static asset list from version.json + entry assets from index.html
  const entryAssetUrls = extractEntryAssetUrlsFromHtml(shellHtml, originBase);
  for (const url of entryAssetUrls) {
    expectedChunkUrls.add(url);
  }

  const manifestAssets = Array.isArray(manifest && manifest.assets) ? manifest.assets : [];
  for (const relPath of manifestAssets) {
    if (typeof relPath !== 'string' || !relPath.trim()) continue;
    const normalizedRel = relPath.replace(/^\/+/, '');
    const assetUrl = new URL(normalizedRel, originBase);
    if (assetUrl.origin !== self.location.origin) continue;

    if (isImmutableChunk(assetUrl) || normalizedRel.startsWith('assets/')) {
      expectedChunkUrls.add(assetUrl.toString());
    } else if (isPersistentMedia(assetUrl)) {
      expectedMediaUrls.add(assetUrl.toString());
    }
  }

  // 3. Pre-warm all missing chunks FIRST (including lazy tabs, pdfjs & .mjs worker)
  await Promise.all(
    Array.from(expectedChunkUrls).map(async (chunkUrl) => {
      try {
        const existing = await chunkCache.match(chunkUrl);
        if (!existing) {
          const res = await fetch(chunkUrl, { cache: 'default' });
          if (res.ok) {
            await chunkCache.put(chunkUrl, res);
            warmedChunks += 1;
          } else {
            failedChunks += 1;
            if (entryAssetUrls.has(chunkUrl)) failedEntryChunks += 1;
          }
        }
      } catch {
        failedChunks += 1;
        if (entryAssetUrls.has(chunkUrl)) failedEntryChunks += 1;
      }
    })
  );

  // 4. Pre-warm any missing static media assets (icons & core CJK PDF cmaps)
  await Promise.all(
    Array.from(expectedMediaUrls).map(async (mediaUrl) => {
      try {
        const existing = await mediaCache.match(mediaUrl);
        if (!existing) {
          const res = await fetch(mediaUrl, { cache: 'default' });
          if (res.ok) {
            await mediaCache.put(mediaUrl, res);
          }
        }
      } catch {
        // Ignore transient offline failures
      }
    })
  );

  // 5. Atomically commit HTML shell ONLY when all chunks are cached (or on cold first-install
  //    when no previous shell exists and every entry asset succeeded) to prevent torn caches.
  let shellCommitted = false;
  if (fetchedShellRes) {
    const existingShell = (await shellCache.match(shellUrl)) || (await shellCache.match(originBase));
    const canCommitShell =
      failedChunks === 0 || (!existingShell && failedEntryChunks === 0);
    if (canCommitShell) {
      await shellCache.put(shellUrl, fetchedShellRes.clone());
      await shellCache.put(originBase, fetchedShellRes);
      shellCommitted = true;
    }
  }

  // 6. Record this build's asset manifest into the two-generation retention table.
  // Do NOT delete older chunks during install/SYNC_DELTA; pruning only runs after a client
  // confirms it has booted on a cached build (CLIENT_BUILD_ACTIVE), keeping at least 2 generations.
  const prunedChunks = 0;
  const buildId =
    manifest && typeof manifest.buildId === 'string' && manifest.buildId.trim()
      ? manifest.buildId.trim()
      : '';
  if (buildId && manifestAssets.length > 0 && expectedChunkUrls.size > 0 && failedChunks === 0) {
    try {
      const metaCache = await caches.open(TP_META_CACHE);
      const state = await readBuildGenerations(metaCache);
      state.generations[buildId] = {
        assets: Array.from(expectedChunkUrls),
        shellCached: shellCommitted,
        updatedAt: Date.now(),
      };
      if (shellCommitted) {
        state.latestBuildId = buildId;
      }
      await writeBuildGenerations(metaCache, state);
    } catch {
      // Ignore metadata update errors
    }
  }

  return { warmedChunks, prunedChunks, failedChunks, shellCommitted };
}

self.addEventListener('install', (event) => {
  // Activate immediately so iPhone Home Screen PWAs don't stay stuck on old SW versions
  self.skipWaiting();
  event.waitUntil(
    runSerializedMaintenance(async () => {
      try {
        const basePath = getBasePath();
        const manifest = await fetchLatestVersionManifest(basePath);
        await precacheShellAndAssets(manifest, basePath);
      } catch {
        // Offline install fallback safe
      }
    })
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

async function handleNavigation(request) {
  const basePath = getBasePath();
  const originBase = self.location.origin + basePath;
  const shellUrl = new URL('index.html', originBase).toString();
  const shellCache = await caches.open(TP_SHELL_CACHE);

  const cached =
    (await shellCache.match(shellUrl)) ||
    (await shellCache.match(originBase)) ||
    (await shellCache.match(request));

  try {
    // Network-First with 2.5s timeout when cached so captive/flaky Wi-Fi never blocks cold launch
    const networkRes = cached
      ? await fetchWithTimeout(request, { cache: 'no-cache' }, NETWORK_TIMEOUT_MS)
      : await fetch(request, { cache: 'no-cache' });
    if (networkRes && networkRes.ok) {
      const html = await networkRes.clone().text();
      const entryAssetUrls = Array.from(extractEntryAssetUrlsFromHtml(html, originBase));

      if (entryAssetUrls.length === 0) {
        await shellCache.put(shellUrl, networkRes.clone());
        await shellCache.put(originBase, networkRes.clone());
        return networkRes;
      }

      // Ensure every entry JS/CSS referenced by the new HTML is cached BEFORE overwriting shell cache
      const chunkCache = await caches.open(TP_CHUNKS_CACHE);
      let allEntriesReady = true;
      await Promise.all(
        entryAssetUrls.map(async (assetUrl) => {
          try {
            const existing = await chunkCache.match(assetUrl);
            if (existing) return;
            const res = cached
              ? await fetchWithTimeout(assetUrl, { cache: 'default' }, 4000)
              : await fetch(assetUrl, { cache: 'default' });
            if (res && res.ok) {
              await chunkCache.put(assetUrl, res);
            } else {
              allEntriesReady = false;
            }
          } catch {
            allEntriesReady = false;
          }
        })
      );

      if (allEntriesReady) {
        await shellCache.put(shellUrl, networkRes.clone());
        await shellCache.put(originBase, networkRes.clone());
        return networkRes;
      }

      // New shell's entry chunks failed on weak Wi-Fi: preserve working cached shell if available
      if (cached) {
        return cached;
      }
      return networkRes;
    }
  } catch {
    // Offline or timeout: fall back immediately to cached shell
  }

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
  const cached = await cache.match(request);

  try {
    const networkRes = cached
      ? await fetchWithTimeout(request, { cache: 'no-cache' }, NETWORK_TIMEOUT_MS)
      : await fetch(request, { cache: 'no-cache' });
    if (networkRes && networkRes.ok) {
      await cache.put(request, networkRes.clone());
      return networkRes;
    }
  } catch {
    // Offline or timeout fallback
  }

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

  // Tier 1: Navigation / HTML shell -> Network-First with atomic entry-chunk guard
  if (request.mode === 'navigate' || url.pathname.endsWith('/index.html')) {
    event.respondWith(handleNavigation(request));
    return;
  }

  // Tier 2: Content-hashed JS/MJS/CSS chunks -> Cache-First forever
  if (isImmutableChunk(url)) {
    event.respondWith(handleCacheFirst(request, TP_CHUNKS_CACHE));
    return;
  }

  // Tier 3: Persistent media assets (icons & PDF cmaps) -> Cache-First forever
  if (isPersistentMedia(url)) {
    event.respondWith(handleCacheFirst(request, TP_MEDIA_CACHE));
    return;
  }

  // Manifest and other lightweight metadata -> Network-First with 2.5s timeout fallback
  event.respondWith(handleNetworkFirst(request, TP_SHELL_CACHE));
});

async function syncDeltaUpdateUnlocked(payload) {
  const initialBase = normalizeBasePath(payload && payload.base);
  // Fetch latest version.json with cache: 'no-store' so assets[] is always authoritative
  const freshManifest = await fetchLatestVersionManifest(initialBase);
  const effectiveManifest = freshManifest || payload || {};
  const normalizedBase = normalizeBasePath(effectiveManifest.base || initialBase);
  const incomingHashes = effectiveManifest.assetHashes || {};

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

  // 2. Refresh ONLY changed media assets and prune removed ones; only record hashes for succeeded fetches
  const mediaCache = await caches.open(TP_MEDIA_CACHE);
  const changedMedia = [];
  const nextHashes = {};
  for (const [relPath, hash] of Object.entries(incomingHashes)) {
    if (previousHashes[relPath] === hash) {
      nextHashes[relPath] = hash;
    } else {
      changedMedia.push(relPath);
      if (typeof previousHashes[relPath] === 'string') {
        nextHashes[relPath] = previousHashes[relPath];
      }
    }
  }
  const removedMedia = Object.keys(previousHashes).filter((relPath) => !(relPath in incomingHashes));

  let updatedMediaCount = 0;
  await Promise.all([
    ...changedMedia.map(async (relPath) => {
      const url = new URL(relPath, self.location.origin + normalizedBase).toString();
      try {
        const res = await fetch(url, { cache: 'reload' });
        if (res.ok) {
          await mediaCache.put(url, res);
          nextHashes[relPath] = incomingHashes[relPath];
          updatedMediaCount += 1;
        }
      } catch {
        // Keep previous hash (or unset) so failed media downloads retry on next sync
      }
    }),
    ...removedMedia.map(async (relPath) => {
      const url = new URL(relPath, self.location.origin + normalizedBase).toString();
      await mediaCache.delete(url);
    }),
  ]);

  // 3. Pre-warm fresh shell, manifest, and ALL assets from version.json
  const { warmedChunks, prunedChunks, failedChunks, shellCommitted } = await precacheShellAndAssets(
    effectiveManifest,
    normalizedBase
  );

  // 4. Persist only verified synced hashes map
  await metaCache.put(
    TP_HASHES_KEY,
    new Response(JSON.stringify(nextHashes), {
      headers: { 'Content-Type': 'application/json' },
    })
  );

  return {
    changedMedia: updatedMediaCount,
    removedMedia: removedMedia.length,
    warmedChunks,
    prunedChunks,
    failedChunks,
    shellCommitted,
  };
}

function syncDeltaUpdate(payload) {
  return runSerializedMaintenance(() => syncDeltaUpdateUnlocked(payload));
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || !data.type) return;

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'CLIENT_BUILD_ACTIVE') {
    const task = handleClientBuildActive(data.buildId).catch(() => 0);
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(task);
    }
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
