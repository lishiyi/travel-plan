---
name: iphone-qa
description: Run final iPhone 390x844 PWA visual QA (light, dark, and iOS standalone mode), quiet build verification, and public-repo privacy checks before committing or pushing UI changes in lishiyi/travel-plan. Do not trigger for pure documentation edits, planning discussions, or non-UI chores.
---

# iPhone PWA Visual QA & Privacy Gate

Execute these checks in order before committing UI changes:

## 1. Quiet Typecheck & Build
- Run `npm run verify` (`tsc -b && vite build --logLevel warn`).
- Confirm exit code 0 with zero TypeScript or Vite/PWA build errors.
- If asset paths, `public/sw.js`, or manifest changed, also verify `GITHUB_ACTIONS=true npm run verify`.

## 2. Ensure Local Preview Is Reachable
- Check whether `http://127.0.0.1:5173` is already serving (pre-started by `.agents/environment.json`).
- Only start `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort` if the port is not listening.

## 3. Browser Verification at 390x844
Verify all touched tabs and flows in both Light and Dark modes, plus simulated iOS Standalone (`document.documentElement.dataset.standalone = "true"`):
- Zero horizontal overflow: Confirm `document.documentElement.scrollWidth <= window.innerWidth`.
- iOS Standalone top safety: Confirm `.standalone-top-shield`, `.top-header-bar`, and `.sticky-below-shield` render cleanly with no blur bleed, overlap, or clipped first-line text.
- Modals & Sheets: Confirm `BottomSheet` (`z-[60]`) covers the top shield cleanly and does not clip on 390x844.
- Touch & Form Ergonomics: Confirm interactive controls meet `>= 44px` hit targets and all `<input>`, `<select>`, `<textarea>` elements compute to `font-size >= 16px`.
- Contrast: Confirm accent buttons (`--accent-btn`) and text (`--accent-text`) remain high-contrast in both themes.

## 4. Public Repo Privacy & Git Hygiene Scan
- Run `git status --short` and `git diff --stat`.
- Verify no `.env*`, `*.trip.json`, `*.enc.json`, `private-trips/`, `local-data/`, real personal names, confirmation codes, tokens, or temporary screenshots/test artifacts are staged or untracked.
