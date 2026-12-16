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
1. Prefer `npm run verify` (`tsc -b && vite build --logLevel warn`) and ensure exit code 0 with no TypeScript or bundle errors.
2. Verify privacy guard: `git status --short` and `git diff --cached --name-only` must NOT include `.env*`, `*.trip.json`, `*.enc.json`, `private-trips/`, `local-data/`, personal info, or tokens.
3. When changes affect asset paths, SW, or manifest, also verify Pages base path build (`GITHUB_ACTIONS=true npm run verify` / PowerShell: `$env:GITHUB_ACTIONS='true'; npm run verify; Remove-Item Env:GITHUB_ACTIONS`).
4. For UI changes, trigger `.agents/skills/iphone-qa/SKILL.md` before committing to complete `390x844` visual & privacy QA.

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
   - Re-verify locally with `npm run verify`, commit the fix, push to `main`, and re-watch the new workflow run.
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
  - `npm run dev` — local Vite dev server (pre-started at `http://127.0.0.1:5173` by `.agents/environment.json`)
  - `npm run verify` — `tsc -b && vite build --logLevel warn` (quiet typecheck + build; preferred verification command)
  - `npm run build` — `tsc -b && vite build` (full build; no separate lint/test runner configured)
  - `npm run preview` — preview production `dist/` locally
- **Token-Saving Workflow**:
  - Reuse the pre-started `vite-dev` server; do not re-run `npm install` / `npm ci` unless `package.json` changed.
  - Inspect changes with `git diff --stat` and `git status --short` first; avoid dumping large full diffs.
  - Read targeted line ranges for large files (e.g., `src/lib/icons.ts`, `src/data/demoTrip.ts`) rather than whole files.

## 3. Architecture Map

```text
.agents/
  environment.json             # Cloud sandbox quiet install & pre-started 127.0.0.1:5173 dev server
  skills/iphone-qa/SKILL.md    # On-demand iPhone 390x844 visual QA & privacy gate for UI changes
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
  types/trip.ts                # Trip schema (schemaVersion: "1.0.0"), optional TransportMode, EncryptedTripEnvelope, prefs
  data/demoTrip.ts             # 100% fictional Kyoto demo trip (only trip data allowed in repo)
  lib/
    color.ts                   # WCAG 2.1 contrast-derived --accent-btn / --accent-text / --accent-soft
    db.ts                      # IndexedDB (`trips` + `blobs` stores) & validateTripObject()
    crypto.ts                  # Web Crypto PBKDF2-SHA256 + AES-256-GCM (.enc.json)
    githubSync.ts              # Private repo trip file browser + Push/Pull via GitHub Contents API
    imageCompress.ts           # iOS-safe voucher image auto-compression (white-bg canvas, WebP/JPEG fallback)
    pdfToImage.ts              # Lazy offline pdfjs-dist (local worker) PDF-to-voucher-image converter
    workspaceBackup.ts         # Full workspace bundle export/restore (trips + blobs + preferences)
    workspaceSync.ts           # Bidirectional full-workspace GitHub private repo sync (incremental trips, blobs, manifest, tombstones)
    tripMerge.ts               # Sub-item ID-based trip merge & dirty section detection for conflict-safe sync
    sanitizeTrip.ts            # Deterministic PII stripping, audit stats & plain-text/Markdown itinerary export
    icons.ts                   # Semantic category & transport-mode icon resolution across tabs
    itinerary.ts               # Pure helpers for slot-level activity alternatives & promotion
    time.ts                    # Offline Intl.DateTimeFormat dual-timezone clock, next-up countdown & flight layover calc
    weather.ts                 # Open-Meteo geocoding & 16-day forecast with 6s timeout & localStorage offline cache
    search.ts                  # Offline full-trip Spotlight search engine (including activity alternatives & meal options)
    ios.ts                     # Clipboard, Maps/tel/WhatsApp URLs, currency, SW delta update helpers
    useCopyFeedback.ts         # In-place "Copied" button feedback hook for confirmation codes
    useWakeLock.ts             # Screen Wake Lock hook with visibilitychange re-acquisition
  components/
    itinerary/                 # ActivityEditSheet, MealEditSheet, DayRouteSheet, WishlistSheet & WeatherStrip
    search/                    # GlobalSearchSheet (global search BottomSheet with quick filters & cross-tab jump)
    tools/                     # BudgetEditSheet (mobile quick editing for total & category budgets)
    trips/                     # ConflictResolutionSheet & ShareSanitizedSheet (merge resolver & privacy-safe share)
    vault/                     # VoucherZoomViewer & FlightQuickEditSheet (on-site gate/seat quick-fill + live flight status)
    tabs/                      # ItineraryTab, ChecklistsTab, VaultTab, ToolsTab, TripsTab
    ui/                        # BottomSheet (z-[60], pull-to-dismiss), Toast (Undo support)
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
   - Preserve `html, body { overflow-x: clip; }` (never `hidden`), `.sticky-below-shield` sticky date bar positioning, `BottomSheet` at `z-[60]` above the top shield, `safe-bottom`, `main-bottom-pad`, `>= 44px` tap targets, `<input>`/`<select>`/`<textarea>` `font-size >= 16px` (prevent iOS auto-zoom), WCAG `--accent-btn` / `--accent-text` tokens, and pre-React theme/standalone bootstrap in `index.html`.
4. **Schema Consistency**:
   - Any breaking or additive change to `Trip` in `src/types/trip.ts` must stay aligned with `validateTripObject()` in `src/lib/db.ts`, `src/data/demoTrip.ts`, and `docs/MD_TO_JSON_PROMPT.md`.
5. **Code Style**:
   - Write TypeScript code, identifiers, and comments in English; user-facing UI copy is Simplified Chinese.
   - Avoid unnecessary dependencies; keep bundle chunks lean (`vendor-react`, `vendor-icons` in `vite.config.ts`).
