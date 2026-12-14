import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { execSync } from 'node:child_process';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

function getBuildId(): string {
  try {
    const sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    return `${sha}-${Date.now().toString(36)}`;
  } catch {
    return `local-${Date.now().toString(36)}`;
  }
}

function collectPublicAssetHashes(publicDir: string): Record<string, string> {
  const hashes: Record<string, string> = {};
  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      const st = statSync(fullPath);
      if (st.isDirectory()) {
        walk(fullPath);
      } else if (/\.(png|webp|avif|svg|jpg|jpeg|ico|woff2?)$/i.test(entry)) {
        const rel = relative(publicDir, fullPath).replace(/\\/g, '/');
        const digest = createHash('sha256').update(readFileSync(fullPath)).digest('hex').slice(0, 8);
        hashes[rel] = digest;
      }
    }
  };
  walk(publicDir);
  return hashes;
}

const APP_BUILD_ID = getBuildId();

function emitVersionManifestPlugin(base: string): Plugin {
  let outDir = 'dist';
  let publicDir = 'public';
  return {
    name: 'emit-version-manifest',
    configResolved(config) {
      outDir = config.build.outDir;
      publicDir = config.publicDir;
    },
    closeBundle() {
      const manifest = {
        buildId: APP_BUILD_ID,
        builtAt: new Date().toISOString(),
        base,
        assetHashes: collectPublicAssetHashes(publicDir),
      };
      const target = resolve(outDir, 'version.json');
      writeFileSync(target, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
    },
  };
}

const base = process.env.GITHUB_ACTIONS ? '/travel-plan/' : '/';

export default defineConfig({
  base,
  define: {
    __APP_BUILD_ID__: JSON.stringify(APP_BUILD_ID),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'generateSW',
      registerType: 'autoUpdate',
      includeAssets: [
        'icons/apple-touch-icon.png',
        'icons/favicon-32x32.png',
        'icons/pwa-192x192.png',
        'icons/pwa-512x512.png',
        'sw-delta.js',
      ],
      manifest: {
        name: 'Travel Plan — 离线旅行助手',
        short_name: 'Travel Plan',
        description: '隐私优先、支持 iPhone 主屏幕 100% 离线运行的通用旅行助手',
        theme_color: '#C84B31',
        background_color: '#F7F6F2',
        display: 'standalone',
        orientation: 'portrait',
        scope: base,
        start_url: base,
        icons: [
          {
            src: 'icons/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2}'],
        globIgnores: ['**/version.json'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        importScripts: ['sw-delta.js'],
        navigateFallbackDenylist: [/version\.json$/],
        runtimeCaching: [
          {
            urlPattern: /version\.json$/,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /\/icons\/.+\.(png|webp|svg|ico)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'travel-plan-media-v1',
              expiration: {
                maxEntries: 64,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
            },
          },
        ],
      },
    }),
    emitVersionManifestPlugin(base),
  ],
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (id.includes('/node_modules/lucide-react/')) {
            return 'vendor-icons';
          }
          return undefined;
        },
      },
    },
  },
});
