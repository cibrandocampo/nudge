# T018 — Site: Astro 7, Tailwind 4, TypeScript 6

## Context

Part of the dependency-upgrade effort
([docs/plans/dependency-upgrades.md](../plans/dependency-upgrades.md)).
The Astro landing site (`site/`) is several majors behind: Astro 4→7,
Tailwind 3→4, TS 5→6. Tailwind 4 is a CSS-first rewrite and the
`@astrojs/tailwind` integration is **deprecated** — the Astro 5+ /
Tailwind 4 path is the `@tailwindcss/vite` plugin with config moved into a
`@theme` block in the CSS. Independent of the app.

**Dependencies**: None. (Touches only `site/`.)

## Objective

Upgrade the landing site's stack to Astro 7 + Tailwind 4 + TS 6, migrate
the Tailwind integration to `@tailwindcss/vite`, and prove the site builds
cleanly with its layout/styles intact.

## Step 1 — Bump pins in `site/package.json`

- `astro` `^4.16` → `^7.0`
- `tailwindcss` `^3.4` → `^4.0`
- replace `@astrojs/tailwind` with `@tailwindcss/vite` (latest)
- `typescript` `^5.7` → `^6.0`
- `@astrojs/check` → latest

## Step 2 — Migrate the Tailwind integration

- `site/astro.config.mjs` — remove the `@astrojs/tailwind` integration;
  add `@tailwindcss/vite` to `vite.plugins`.
- `site/tailwind.config.mjs` — port the theme/content config to the
  Tailwind 4 model. Tailwind 4 is CSS-first: move customisations into a
  `@theme { … }` block in `site/src/styles/global.css` and replace the
  v3 `@tailwind base/components/utilities` directives with the v4
  `@import "tailwindcss";` entry. Delete `tailwind.config.mjs` if no
  longer referenced.

## Step 3 — Install and build

The site is not part of the dev compose. Use a one-off Node 24 container:

```bash
docker run --rm -v "$PWD/site":/app -w /app node:24-alpine sh -c 'npm install && npm run build'
```

(or `npm ci` if the lockfile is regenerated first). Fix Astro 7 / Tailwind
4 breakage until the build is clean.

## Step 4 — Verify layout

Confirm the generated `site/dist/index.html` includes the expected
sections (hero, features, screenshots carousel, footer) and that the
Tailwind utilities resolved (no raw unprocessed classes). The screenshots
are mirrored from `docs/screenshots` by the prebuild hook — confirm that
still runs.

## DoD — Definition of Done

1. Astro 7, Tailwind 4, TS 6 installed; `@astrojs/tailwind` removed in favour of `@tailwindcss/vite`.
2. `astro build` (or `npm run build`) completes with exit 0 and no errors.
3. `astro check` (TS) passes.
4. `site/dist/` is produced with the landing sections present and styles applied.
5. The `copy-screenshots` prebuild hook still mirrors `docs/screenshots` into `public/screenshots`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Build | `docker run --rm -v "$PWD/site":/app -w /app node:24-alpine sh -c 'npm install && npm run build' 2>&1` | `site_build.txt` | exit 0, "Complete" |
| 2 | Type check | `docker run --rm -v "$PWD/site":/app -w /app node:24-alpine sh -c 'npm run astro check' 2>&1` | `astro_check.txt` | 0 errors |
| 3 | Output present | `ls site/dist/index.html && grep -c 'screenshots/' site/dist/index.html` | `dist_check.txt` | index.html exists, screenshots referenced |

## Files to create/modify

| File | Action |
|------|--------|
| `site/package.json` | MODIFY |
| `site/package-lock.json` | MODIFY |
| `site/astro.config.mjs` | MODIFY |
| `site/tailwind.config.mjs` | DELETE (or MODIFY if retained) |
| `site/src/styles/global.css` | MODIFY |

---

## Execution evidence

**Date**: 2026-06-27
**Modified files**:
- `site/package.json` — astro `^4.16`→`^7.0`, tailwindcss `^3.4`→`^4.3`, **removed `@astrojs/tailwind`** + added `@tailwindcss/vite` `^4.3`, typescript `^5.7`→`^6.0`, @astrojs/check `^0.9.4`→`^0.9.9`.
- `site/package-lock.json` — regenerated fresh.
- `site/astro.config.mjs` — dropped the deprecated `@astrojs/tailwind` integration; added `@tailwindcss/vite` to `vite.plugins`.
- `site/src/styles/global.css` — replaced `@tailwind base/components/utilities` with `@import 'tailwindcss'`; ported the theme (brand + nudge colours, sans/mono fonts) into a Tailwind-4 `@theme {}` block.
- `site/tailwind.config.mjs` — **deleted** (Tailwind 4 auto-detects content; theme is CSS-first; dark mode is media-based by default).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Astro 7 / Tailwind 4 / TS 6; @astrojs/tailwind→@tailwindcss/vite | `evidence/T018/site_build.txt` | PASS — astro 7.0.3, tailwindcss 4.3.1, @tailwindcss/vite 4.3.1, typescript 6.0.3, @astrojs/check 0.9.9; @astrojs/tailwind absent |
| 2 | Build succeeds | `evidence/T018/site_build.txt` | PASS — "1 page(s) built … Complete!" (exit 0) |
| 3 | Type check | `evidence/T018/site_build.txt` | PASS — `astro check` Result (12 files): 0 errors |
| 4 | dist produced + styles applied | `evidence/T018/site_build.txt` | PASS — `dist/index.html` (34 KB); generated CSS contains `--color-brand`/`#fcd34d` + `--color-nudge`/`#4a56a1` (the `@theme` was compiled into utilities) |
| 5 | copy-screenshots prebuild | `evidence/T018/site_build.txt` | PASS — `dist/index.html` references `screenshots/*.png` (dashboard, new-routine, settings, …) |

### Design decisions

- **Tailwind 4 is CSS-first**: the old `tailwind.config.mjs` (`theme.extend.colors` + `fontFamily`) moved into a `@theme {}` block in `global.css` using `--color-*` / `--font-*` tokens, which generate `bg-brand`, `text-nudge-500`, `font-sans`, `font-mono`. `content` globs are dropped (auto-detection) and `darkMode: 'media'` is the v4 default (the site uses no `dark:` variants — it renders dark by default with a `prefers-color-scheme: light` override in CSS). Config file deleted.
- **`@astrojs/tailwind` is deprecated** for Tailwind 4 → replaced with the `@tailwindcss/vite` plugin under `astro.config.mjs`'s `vite.plugins`.
- **Astro 4→7 was a no-op for this site**: it uses no content collections / `Astro.glob`, so the multi-major jump needed no code changes. The pre-existing `is:inline` script warning in `Base.astro` is unrelated (a warning, not an error).
- The site is built in a one-off `node:24-alpine` container (it is not part of the dev compose stack); `npm run build` runs copy-screenshots → astro check → astro build.

---

## Code Review — APPROVED

**Date**: 2026-06-27

Independently re-executed from scratch (`npm ci` clean install + build in a fresh `node:24-alpine`; dev-3-run evidence not trusted).

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Lint/format | — | N/A — site is outside the app's ruff/eslint scope; `astro check` (TS) covers it (see #4) |
| 2 | 3.2/3.2b | Unit tests + coverage | — | N/A — static landing site, no unit tests |
| 3 | 3.3 | Backend/frontend full suites | — | N/A — site is independent of the app |
| 4 | 3.4 | E2E | — | N/A — the landing site is not part of the app's Playwright suite |
| 5 | 3.5 | DoD#1 versions + integration swap | `evidence/T018/qa/dod_versions.txt` | PASS — astro 7.0.3, tailwindcss 4.3.1, @tailwindcss/vite 4.3.1, typescript 6.0.3, @astrojs/check 0.9.9; `@astrojs/tailwind` → (empty), removed |
| 6 | 3.5 | DoD#2 build | `evidence/T018/qa/site_build.txt` | PASS — `npm ci` clean (lockfile valid); "1 page(s) built … Complete!" |
| 7 | 3.5 | DoD#3 type check | `evidence/T018/qa/site_build.txt` | PASS — `astro check` Result (12 files): 0 errors |
| 8 | 3.5 | DoD#4 dist + styles applied | `evidence/T018/qa/dod_dist.txt` | PASS — `dist/index.html` (34 KB); generated CSS contains `--color-brand`/`#fcd34d` + `--color-nudge`/`#4a56a1` (the `@theme` compiled into utilities) |
| 9 | 3.5 | DoD#5 copy-screenshots prebuild | `evidence/T018/qa/dod_screenshots.txt` | PASS — `dist/index.html` references `screenshots/*.png` (dashboard, dashboard-sharing, inventory, …) |
| 10 | 4.1 | Scope completed | — | PASS — package.json/lock + astro.config.mjs + global.css modified; `tailwind.config.mjs` deleted |
| 11 | 4.2 | Code review | — | PASS — see observation |

### Observations

- **Tailwind 4 CSS-first migration is correct.** `global.css` uses `@import 'tailwindcss'` + a `@theme {}` block with `--color-brand` (#fcd34d), the full `--color-nudge-*` scale (#4a56a1 at 500), and `--font-sans`/`--font-mono` — every value matches the deleted `tailwind.config.mjs`'s `theme.extend`. Verified empirically: those tokens compile into the emitted stylesheet, so the utilities (`bg-brand`, `text-nudge-500`, …) resolve.
- **`@astrojs/tailwind` (deprecated) correctly replaced** by the `@tailwindcss/vite` plugin under `astro.config.mjs`'s `vite.plugins`; `tailwind.config.mjs` removed; Astro 4→7 needed no code changes (no content collections / `Astro.glob`).
- Independent of the app — unaffected by the E2E flakiness and the T016 coverage blocker. Clean.
