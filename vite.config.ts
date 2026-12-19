import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { execSync } from 'node:child_process';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const CORE_CJK_CMAPS = [
  'UniGB-UTF16-H.bcmap',
  'Adobe-GB1-UCS2.bcmap',
  'UniCNS-UTF16-H.bcmap',
  'Adobe-CNS1-UCS2.bcmap',
  'UniJIS-UTF16-H.bcmap',
  'Adobe-Japan1-UCS2.bcmap',
];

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

function collectDistAssets(outDir: string): string[] {
  const assets: string[] = [];
  const excludedRootFiles = new Set([
    'version.json',
    'sw.js',
    'index.html',
    'manifest.webmanifest',
  ]);
  const coreCmapSet = new Set(CORE_CJK_CMAPS.map((name) => `pdfjs-cmaps/${name}`));

  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry === '.DS_Store') continue;
      const fullPath = join(dir, entry);
      const st = statSync(fullPath);
      if (st.isDirectory()) {
        walk(fullPath);
      } else {
        const rel = relative(outDir, fullPath).replace(/\\/g, '/');
        if (excludedRootFiles.has(rel) || rel.endsWith('.map')) continue;
        // Avoid precaching all 169 pdfjs cmaps during SW install; precache core CJK UTF16/UCS2 cmaps
        // and let remaining cmaps cache on-demand (Cache-First) in TP_MEDIA_CACHE.
        if (rel.startsWith('pdfjs-cmaps/')) {
          if (coreCmapSet.has(rel)) {
            assets.push(rel);
          }
          continue;
        }
        if (
          rel.startsWith('assets/') ||
          /\.(js|mjs|css|png|webp|avif|svg|jpg|jpeg|ico|woff2?|ttf|otf|wasm)$/i.test(entry)
        ) {
          assets.push(rel);
        }
      }
    }
  };

  walk(outDir);
  return assets.sort();
}

const APP_BUILD_ID = getBuildId();

function emitPwaArtifactsPlugin(base: string): Plugin {
  let outDir = 'dist';
  let publicDir = 'public';
  const cmapsSrcDir = resolve('node_modules/pdfjs-dist/cmaps');
  return {
    name: 'emit-pwa-artifacts',
    configResolved(config) {
      outDir = config.build.outDir;
      publicDir = config.publicDir;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = req.url?.split('?')[0] ?? '';
        const prefix = `${base.endsWith('/') ? base : `${base}/`}pdfjs-cmaps/`;
        if (!urlPath.startsWith(prefix)) {
          next();
          return;
        }
        const relFile = urlPath.slice(prefix.length);
        if (!relFile || relFile.includes('..') || relFile.includes('/')) {
          next();
          return;
        }
        const filePath = join(cmapsSrcDir, relFile);
        if (existsSync(filePath)) {
          res.setHeader('Content-Type', 'application/octet-stream');
          res.end(readFileSync(filePath));
          return;
        }
        next();
      });
    },
    closeBundle() {
      // Bundle pdfjs-dist cmaps so CJK PDF vouchers render cleanly offline without CDN requests
      if (existsSync(cmapsSrcDir)) {
        const cmapsDestDir = resolve(outDir, 'pdfjs-cmaps');
        cpSync(cmapsSrcDir, cmapsDestDir, { recursive: true });
      }

      const versionManifest = {
        buildId: APP_BUILD_ID,
        builtAt: new Date().toISOString(),
        base,
        assets: collectDistAssets(outDir),
        assetHashes: collectPublicAssetHashes(publicDir),
      };
      writeFileSync(
        resolve(outDir, 'version.json'),
        JSON.stringify(versionManifest, null, 2) + '\n',
        'utf-8'
      );

      const webManifest = {
        name: 'Travel Plan — 离线旅行助手',
        short_name: 'Travel Plan',
        description: '隐私优先、支持 iPhone 主屏幕 100% 离线运行的通用旅行助手',
        theme_color: '#F7F6F2',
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
      };
      writeFileSync(
        resolve(outDir, 'manifest.webmanifest'),
        JSON.stringify(webManifest, null, 2) + '\n',
        'utf-8'
      );

      // Stamp buildId into dist/sw.js so every deploy triggers SW install & incremental chunk precaching
      const distSwPath = resolve(outDir, 'sw.js');
      try {
        const swContent = readFileSync(distSwPath, 'utf-8');
        const stamped = `${swContent.trimEnd()}\n// __TP_SW_BUILD_ID__: ${APP_BUILD_ID}\n`;
        writeFileSync(distSwPath, stamped, 'utf-8');
      } catch {
        // Ignore if sw.js is absent in custom build configurations
      }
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
    emitPwaArtifactsPlugin(base),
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
