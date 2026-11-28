# T014 — Frontend: non-breaking minor dependency bumps

## Context

Part of the dependency-upgrade effort
([docs/plans/dependency-upgrades.md](../plans/dependency-upgrades.md)).
Before the risky toolchain (T015) and runtime (T016) majors, land the
low-risk minor bumps so their diffs don't get tangled with the breaking
changes. All packages here stay on the same major (or are 0.x→1.x with a
stable API, e.g. lucide).

**Dependencies**: None. (Logically precedes T015 but can be done first
independently.)

## Objective

Bump the same-major / low-risk frontend dependencies to latest, regenerate
`frontend/package-lock.json`, and prove the unit suite stays green.

## Step 1 — Bump the low-risk pins in `frontend/package.json`

Update these (verify latest with
`docker compose -f dev/docker-compose.yml --env-file .env exec frontend npm view <pkg> version`):

- `@tanstack/query-async-storage-persister`, `@tanstack/react-query`,
  `@tanstack/react-query-persist-client` `~5.62` → `~5.101` (or latest 5.x)
- `lucide-react` `~0.575.0` → `~1.21` (0→1, icon API stable)
- `msw` `~2.7` → `~2.14`
- `@testing-library/jest-dom` `~6.6` → `~6.9`,
  `@testing-library/react` `~16.1` → `~16.3`,
  `@testing-library/user-event` `~14.5` → `~14.6`
- `eslint-plugin-react-hooks` `~7.0` → `~7.1`,
  `eslint-plugin-react-refresh` `~0.5`,
  `fake-indexeddb` `~6.0` → `~6.2`, `globals` `~17.3` → `~17.7`,
  `prettier` (latest 3.x)

Leave Vite, Vitest, React, react-router, i18next, vite-plugin-pwa,
workbox-*, eslint/@eslint/js, jsdom, @vitejs/plugin-react,
@vite-pwa/assets-generator for T015/T016.

## Step 2 — Reinstall and regenerate lockfile

```bash
docker compose -f dev/docker-compose.yml --env-file .env exec frontend npm install
```

## Step 3 — Verify

Run the unit suite and lint/format.

## DoD — Definition of Done

1. Listed packages bumped; Vite/Vitest/React/react-router/i18next/PWA untouched.
2. `frontend/package-lock.json` regenerated and committed.
3. Full `vitest run` green (84 files / 1286 tests as baseline, ± new counts).
4. `npm run format` and lint produce no errors.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unit tests | `docker compose -f dev/docker-compose.yml --env-file .env exec frontend npx vitest run 2>&1` | `vitest.txt` | all files passed, 0 failed |
| 2 | Outdated delta | `docker compose -f dev/docker-compose.yml --env-file .env exec frontend npm outdated 2>&1` | `npm_outdated.txt` | listed pkgs no longer behind (majors remain, expected) |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/package.json` | MODIFY |
| `frontend/package-lock.json` | MODIFY |

---

## Execution evidence

**Date**: 2026-06-27
**Modified files**:
- `frontend/package.json` — bumped low-risk pins: @tanstack/* `~5.62`→`~5.101`, lucide-react `~0.575.0`→`~1.21`, msw `~2.7`→`~2.14`, @testing-library/jest-dom `~6.6`→`~6.9`, @testing-library/react `~16.1`→`~16.3`, @testing-library/user-event `~14.5`→`~14.6`, eslint-plugin-react-hooks `~7.0`→`~7.1`, fake-indexeddb `~6.0`→`~6.2`, globals `~17.3`→`~17.7`. (prettier `^3.8.1` and eslint-plugin-react-refresh `~0.5` already current.)
- `frontend/package-lock.json` — regenerated.
- `frontend/src/components/AutoUpdater.jsx` — moved `updateRef.current = updateAvailable` out of render into a `useEffect(…, [updateAvailable])` to satisfy the **new `react-hooks/refs` rule** shipped in eslint-plugin-react-hooks 7.1. Behaviour preserved (15 AutoUpdater tests green).
- Reformatted by `npm run format` (cosmetic, pre-existing drift from earlier manual edits): `src/i18n/{en,es,gl}.json`, `src/pages/RoutineFormPage.jsx`, `src/pages/__tests__/{RoutineFormPage,SettingsPage}.test.jsx`, `src/contexts/__tests__/AuthContext.test.jsx`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Targets bumped; Vite/Vitest/React/router/i18next/PWA untouched | `evidence/T014/npm_outdated.txt` | PASS — @tanstack 5.101.1, lucide 1.21.0, msw 2.14.6, testing-library 6.9/16.3/14.6, react-hooks 7.1.1, fake-indexeddb 6.2.5, globals 17.7.0; vite 5.4.21 / vitest 2.1.9 / react 18.3.1 / react-router-dom 6.30.4 / i18next 23.16.8 / vite-plugin-pwa 0.20.5 unchanged |
| 2 | Unit tests | `evidence/T014/vitest.txt` | PASS — 84 files / 1286 tests passed |
| 3 | Lint | `evidence/T014/eslint.txt` | PASS — eslint exit 0 |
| 4 | Format | `evidence/T014/format.txt` | PASS — "All matched files use Prettier code style!" |

### Design decisions

- **eslint-plugin-react-hooks 7.1 added the `react-hooks/refs` rule** which forbids writing/reading `ref.current` during render. `AutoUpdater.jsx` mutated a ref in render body to mirror `updateAvailable`; fixed by syncing the ref inside an effect (`[updateAvailable]`) so the navigation effect still reads the latest value without taking it as a dependency. No behaviour change — verified by the existing AutoUpdater test (15 cases). This rule may surface again in T015 (ESLint 10) — watch for other in-render ref writes.

---

## Code Review — APPROVED

**Date**: 2026-06-27

Independently re-executed from scratch (dev-3-run evidence not trusted).

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Frontend lint (`eslint src/`) | `evidence/T014/qa/eslint.txt` | PASS — exit 0 |
| 2 | 3.1 | Frontend format (`format:check`) | `evidence/T014/qa/prettier.txt` | PASS — "All matched files use Prettier code style!" |
| 3 | 3.1 | Backend lint/format | — | N/A — frontend-only task |
| 4 | 3.2 | Unit tests (AutoUpdater — the modified component) | `evidence/T014/qa/coverage_autoupdater.txt` | PASS — 15 tests passed |
| 5 | 3.2b | Coverage of modified `AutoUpdater.jsx` | `evidence/T014/qa/coverage_autoupdater.txt` | PASS — 100% stmts/branch/funcs/lines, no uncovered lines |
| 6 | 3.3 | Frontend full suite | `evidence/T014/qa/frontend_full.txt` | PASS — 84 files / 1286 tests passed |
| 7 | 3.3 | Backend full suite | — | N/A — frontend dep bumps don't touch the backend |
| 8 | 3.4 | E2E | — | N/A — no UI/user-visible flow change; headless `AutoUpdater` reload logic covered by its 15 unit tests (full E2E is green system-wide as of T019) |
| 9 | 3.5 | DoD #1 versions bumped | `evidence/T014/qa/dod_versions.txt` | PASS — @tanstack 5.101.1, lucide 1.21.0, msw 2.14.6, @testing-library/react 16.3.2, eslint-plugin-react-hooks 7.1.1, fake-indexeddb 6.2.5, globals 17.7.0 |
| 10 | 4.1 | Scope completed | — | PASS — package.json/lock bumped + AutoUpdater fix; objective met |
| 11 | 4.2 | Code review | — | PASS — ref synced in an effect (react-hooks/refs compliant), behaviour preserved, well-commented |

### Observations

- **DoD #1 "majors untouched" clause is no longer literally verifiable in the current tree** — and that is expected, not a defect. T014 bumped only the minors; T015/T016 (executed afterwards, as planned) legitimately bumped Vite/Vitest/React/react-router/i18next/PWA to their majors. T014's own deliverable (the minor bumps) is intact and correct. This is correct task sequencing, not a T014 regression.
- The `react-hooks/refs` fix in `AutoUpdater.jsx` (uncovered while bumping eslint-plugin-react-hooks to 7.1) is the right fix at the right layer: the ref now syncs inside `useEffect([updateAvailable])` instead of during render, with no behaviour change and full test coverage.
