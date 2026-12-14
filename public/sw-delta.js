// Incremental 3-tier delta pre-warming handler loaded by Workbox generateSW via importScripts.
// Keeps shell, hashed chunks, and static media isolated so unchanged files are never re-downloaded.

const TP_SHELL_CACHE = 'travel-plan-shell-v1';
const TP_CHUNKS_CACHE = 'travel-plan-chunks-v1';
const TP_MEDIA_CACHE = 'travel-plan-media-v1';
const TP_META_CACHE = 'travel-plan-meta-v1';
const TP_HASHES_KEY = '/__tp_asset_hashes__.json';

async function syncDeltaUpdate(payload) {
  const basePath = (payload && payload.base) || '/';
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
    const shellRes = await fetch(shellUrl, { cache: 'no-store' });
    if (shellRes.ok) {
      const html = await shellRes.clone().text();
      const shellCache = await caches.open(TP_SHELL_CACHE);
      await shellCache.put(shellUrl, shellRes);

      const chunkCache = await caches.open(TP_CHUNKS_CACHE);
      const assetRegex = /(?:src|href)="([^"]*\/assets\/[^"]+\.(?:js|css))"/g;
      const urls = new Set();
      let match;
      while ((match = assetRegex.exec(html)) !== null) {
        urls.add(new URL(match[1], self.location.origin).toString());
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
  if (!data || data.type !== 'SYNC_DELTA') return;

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
