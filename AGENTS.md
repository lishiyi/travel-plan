# AGENTS.md — Travel Plan PWA

Guidance for AI coding agents working in `lishiyi/travel-plan` (an offline-first, privacy-guarded iPhone Standalone PWA deployed to GitHub Pages).

## 1. Mandatory Git & Deployment Workflow

### Before Starting Any Work (Auto-Pull Latest Code)
Before reading/editing files for a new task, always sync with GitHub `origin/main`:
1. Check local status: `git status --short`
2. Pull latest code:
   - If working tree is clean: `git pull --ff-only origin main`
   - If local uncommitted changes exist: `git pull --rebase --autostash origin main` (or ask the user before discarding/resolving conflicts)
3. If `git pull` fails due to merge conflicts, network/auth errors, or diverged history, stop and report the issue before editing.

### Before Committing & Pushing (Local Gate)
1. Run `npm run build` (`tsc -b && vite build`) and ensure exit code 0 with no TypeScript or bundle errors.
2. Verify privacy guard: `git status --short` and `git diff --cached --name-only` must NOT include `.env*`, `*.trip.json`, `*.enc.json`, `private-trips/`, `local-data/`, personal info, or tokens.
3. When changes affect asset paths, SW, or manifest, also verify Pages base path build (`GITHUB_ACTIONS=true npm run build` / PowerShell: `$env:GITHUB_ACTIONS='true'; npm run build; Remove-Item Env:GITHUB_ACTIONS`).

### After `git push` (Verify GitHub Pages Deploy & Auto-Fix)
Every push to `main` triggers `.github/workflows/deploy.yml` (`Deploy Travel Plan PWA to GitHub Pages`). Do **not** consider a push complete until deployment is verified:
1. **Locate & watch the workflow run** for the pushed commit (`$sha = git rev-parse --short HEAD`):
   ```powershell
   gh run list --workflow deploy.yml --limit 5
   gh run watch <run-id> --exit-status
   ```
2. **If the workflow fails — auto-fix loop** (up to 3 attempts):
   - Inspect failed logs: `gh run view <run-id> --log-failed`
   - Diagnose and fix the root cause locally (TypeScript/Vite build error, workflow config, asset path, etc.).
   - Re-verify locally with `npm run build`, commit the fix, push to `main`, and re-watch the new workflow run.
   - If blocked by external permissions, GitHub outage, or non-code infra issues, stop and report clearly with the failing run URL and log excerpt.
3. **Verify live GitHub Pages deployment** after Actions succeeds:
   - Fetch `https://lishiyi.github.io/travel-plan/version.json` (cache-busted, e.g., `?t=<timestamp>`) and confirm HTTP 200 and that `buildId` starts with the pushed short commit SHA (`<short-sha>-...`).
   - Confirm `https://lishiyi.github.io/travel-plan/` returns HTTP 200.
   - If `version.json` fails to update or returns 404/5xx after a short CDN propagation wait (~10–20s), inspect the Pages deploy step logs (`gh run view <run-id> --log`) and fix accordingly.

---

## 2. Project Overview & Stack

- **Stack**: React 19, TypeScript 5.8, Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react`.
- **Deployment**: GitHub Pages at `https://lishiyi.github.io/travel-plan/` via `.github/workflows/deploy.yml`.
- **Git Repo Note**: This repository uses SHA-256 object format; keep `actions/checkout@v7` (or newer) in `.github/workflows/deploy.yml`.
- **Scripts**:
  - `npm run dev` — local Vite dev server
  - `npm run build` — `tsc -b && vite build` (primary verification command; no separate lint/test runner configured)
  - `npm run preview` — preview production `dist/` locally

## 3. Architecture Map

```text
index.html                     # iOS standalone meta, pre-React dark-mode & data-standalone script
vite.config.ts                 # Base path (/travel-plan/ on CI), __APP_BUILD_ID__, emitPwaArtifactsPlugin
public/
  sw.js                        # Custom 3-tier isolated Service Worker (shell / chunks / media + SYNC_DELTA)
  icons/                       # 180/192/512px & favicon PNGs (hashed into version.json)
src/
  main.tsx                     # SW registration (updateViaCache: 'none', SKIP_WAITING) + React mount
  index.css                    # Tailwind v4, CSS tokens, iOS safe-area & standalone top shield rules
  App.tsx                      # AppShell, header, lazy-loaded 5 tabs, frosted bottom tab bar
  context/AppContext.tsx       # Global state: trips, active trip, theme, toast, delta update check
  types/trip.ts                # Trip schema (schemaVersion: "1.0.0"), EncryptedTripEnvelope, prefs
  data/demoTrip.ts             # 100% fictional Kyoto demo trip (only trip data allowed in repo)
  lib/
    db.ts                      # IndexedDB (`trips` + `blobs` stores) & validateTripObject()
    crypto.ts                  # Web Crypto PBKDF2-SHA256 + AES-256-GCM (.enc.json)
    githubSync.ts              # Private repo trip file browser + Push/Pull via GitHub Contents API
    ios.ts                     # Clipboard, Maps/tel/WhatsApp URLs, currency, SW delta update helpers
  components/
    tabs/                      # ItineraryTab, ChecklistsTab, VaultTab, ToolsTab, TripsTab
    ui/                        # BottomSheet, Toast
docs/MD_TO_JSON_PROMPT.md      # LLM prompt spec for converting Markdown guides to .trip.json
```

## 4. Critical Invariants & Pitfalls

1. **Zero PII / Privacy Guard**:
   - Never commit real personal travel plans, booking codes, phone numbers, passports, or GitHub PATs.
   - GitHub sync PAT lives only in browser `localStorage` (`src/lib/githubSync.ts`) and must never be serialized into exported `.trip.json` / `.enc.json` files.
   - Keep `.gitignore` blocking `.env*`, `*.trip.json`, `*.enc.json`, `private-trips/`, `local-data/`.
2. **Custom 3-Tier PWA Caching (No Workbox)**:
   - Offline caching is implemented directly in `public/sw.js` + `emitPwaArtifactsPlugin` in `vite.config.ts` (note: `vite-plugin-pwa` in `package.json` is unused legacy; do not re-enable Workbox unless intentionally migrating).
   - `version.json` must NEVER be cached (`cache: 'no-store'` in `sw.js` and `ios.ts`).
   - Always reference public assets via relative paths (`./icons/...`) or `import.meta.env.BASE_URL` so both `/` (local) and `/travel-plan/` (GitHub Pages) work.
3. **iPhone Standalone Mode UI**:
   - Keep `top-header-bar` opaque (`var(--surface-canvas)`) paired with `.standalone-top-shield` and `.safe-top` (`--safe-top-extra: 30px` in standalone). Do **not** add `backdrop-filter` / progressive blur to the top header bar — iOS standalone Safari renders top-edge blur artifacts.
   - Preserve `safe-bottom`, `main-bottom-pad`, `>= 44px` tap targets, and pre-React theme/standalone bootstrap in `index.html`.
4. **Schema Consistency**:
   - Any breaking or additive change to `Trip` in `src/types/trip.ts` must stay aligned with `validateTripObject()` in `src/lib/db.ts`, `src/data/demoTrip.ts`, and `docs/MD_TO_JSON_PROMPT.md`.
5. **Code Style**:
   - Write TypeScript code, identifiers, and comments in English; user-facing UI copy is Simplified Chinese.
   - Avoid unnecessary dependencies; keep bundle chunks lean (`vendor-react`, `vendor-icons` in `vite.config.ts`).
