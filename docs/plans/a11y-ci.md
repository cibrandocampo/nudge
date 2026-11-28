# Accessibility in CI (UX audit plan P7)

## Context

The UX audit (`docs/plans/frontend-ux-audit-report.md`, plan P7) measured the
app with axe-core: serious or critical WCAG 2.2 A/AA violations on almost
every screen. Nothing in CI checks accessibility, so every fix the other
audit plans make can silently regress, and new screens can ship with the
same problems (a field without a label, a 4 px target).

This plan adds an axe-core pass to the E2E suite over every state the audit
captured, **blocking from day one**: CI fails on any serious or critical
violation. Because the suite is blocking, the same plan fixes every
violation axe finds today; otherwise CI would stay red.

Re-measured on 2026-11-18 on the code of PR #108 (42 states × m412 and
d1280 = 82 analyses; the audit's 43rd state, the expanded alert banner, no
longer exists):

| Rule (WCAG) | Impact | Analyses | Nodes | Where |
|-------------|--------|----------|-------|-------|
| `color-contrast` (1.4.3) | serious | 78 / 82 | 1 107 | almost everywhere: light greys (`--c-text-3` #a1a1aa, `--c-muted` #d4d4d8), green, red, pale delete pink, share lilac |
| `label` (4.1.2) | critical | 16 | 22 | LogDateModal date, routine notes textarea, lot `expiry-input`, History date-range inputs, Settings daily-summary time |
| `label-content-name-mismatch` (2.5.3) | serious | 10 | 20 | lot `groupExpander` ("4 ⌄" vs "Ver los envases individuales") |
| `target-size` (2.5.8) | serious | 5 | 44 | routine card ✓ (4 px strip at rest on touch), install banner/sheet |
| `select-name` (4.1.2) | critical | 4 | 4 | product form category `select` |
| `aria-prohibited-attr` (4.1.2) | serious | 2 | 8 | category drag handle (`aria-label` on an element without a role) |

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| CI behaviour | **Blocking from day one**: any serious/critical violation fails CI. No baseline or allowlist |
| Severity | `serious` + `critical` fail; `moderate` and `minor` are reported only |
| Coverage | **Every state of the audit** (42 states), at m412 and d1280, as the audit measured |
| Contrast with the chosen palette | Light keeps the palette chosen on 2026-11-18 ("U": today's look, logo yellow as the warning fill, dark-yellow warning text, plain grey routine time text). Only the tokens that fail are darkened, to the minimum that reaches 4.5:1 (text) / 3:1 (non-text), reusing the values already verified for option A. Dark mode is P6, not this plan |
| Other violations | Fixed in this plan (labels, accessible names, target size, ARIA) |

## Design proposal

### 1. The axe pass (E2E)

- **Dependency**: `@axe-core/playwright` added to `e2e/package.json`, pinned
  to an exact 4.x version at least two weeks old (the audit ran `@4` in a
  throwaway container). The E2E image is rebuilt with it.
- **States**: the audit's scene list (`docs/plans/frontend-ux-audit/tools/capture.mjs`,
  gitignored) is ported into the repo as `e2e/tests/a11y/scenes.js`: each
  scene is a function that drives the app to one state (route, modal open,
  offline via the dev reachability hooks, install banner via a mobile user
  agent). It reuses the existing E2E helpers (`loginAs`, `SEED`, navigation)
  instead of the audit's own, and never reseeds outside the suite's normal
  global setup.
- **Spec**: `e2e/tests/a11y.spec.js` (project `chromium-dev`) runs one test
  per state × width, with tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`,
  `wcag22aa`. A test fails on any `serious` or `critical` violation, and its
  failure message lists rule, impact, node count and the first selectors, so
  a red CI says what to fix without opening artifacts. `moderate`/`minor`
  go to a JSON attachment.
- **States that cannot exist at a width** (the install banner and sheet on
  desktop, by design) are skipped with the reason, as the audit recorded.
- **Determinism**: states depend on seed data and on the time of day
  (routines due/overdue). Contrast must pass for every status colour, so the
  result does not depend on which state a routine is in; the spec asserts
  the scene reached its state before running axe (a failed setup is a test
  failure, not a silent pass).

### 2. Fixes

**Contrast (light, palette U).** Change only the tokens that fail, using
option A's verified values; the warning yellow stays as chosen:

| Token | Today | Proposed | Why |
|-------|-------|----------|-----|
| `--c-text-3` | #a1a1aa (2.56) | #63677a (5.6) | most-used text colour |
| `--c-muted` | #d4d4d8 (1.48) | #63677a | form hints, empty states (merged role) |
| `--c-text-2` | #6c7188 (4.39 on chips) | #575c75 (6.58) | fails on `--c-border-inner` |
| `--c-success` | #22c55e (2.28) | #0f766e (5.47) | status text/✓ |
| `--c-danger` | #ef4444 (3.76) | #9f1239 (8.02) | status text, errors |
| `--c-delete` / `-hover` | #fca5a5 / #f87171 | #9f1239 / #881337 | delete looked disabled |
| `--c-shared-light` | #c5c9e3 (1.64) | #6f79b8 | share icon |
| `--c-ring` | rgba(…, .18) (1.34) | #7d8197 | focus ring |
| `--c-warning` | #ca8a04 | **#fcd34d** (fill only: strips, dots, chip border) | user's choice |
| `--c-warning-text` (new) | — | #a16207 (4.92) | warning text on white |
| status border tints | old rgb | recomputed from the new colours | keep tints coherent |

Plus the per-rule changes that palette U implies:
- every rule that colours **text** with `--c-warning` uses `--c-warning-text`
  (`statusDue`, `stockDepletionWarn`, `depletionWarning`, `reasonWarning`,
  `chipAttention`, `stateError`, sync-conflict badges);
- the routine card's time text ("En 1h", "Atrasado…") is plain secondary
  text: the strip and the dot already carry the state;
- the literal `#60a5fa` (share hover) and the other failing literals become
  tokens.

**Names and labels.**
- `label`: give each flagged input a programmatic label (visible label when
  there is visible text beside it).
- `select-name`: label the product form's category `select`.
- `label-content-name-mismatch`: the lot expander's accessible name starts
  with its visible text ("4 envases…").
- `aria-prohibited-attr`: the drag handle gets a role (or loses the label).

**Target size.**
- Routine card ✓: at rest on touch it is a 4 px strip. It must either stop
  being a pointer target at rest (still reachable by keyboard, which widens
  it on focus) or meet 24 px. Which of the two satisfies both WCAG 2.5.8 and
  axe is verified in the task, with the swipe and keyboard E2E kept green.
- Install banner/sheet: whatever axe flags there (measured 26 px tall) is
  brought to 24 px+ with spacing.

### 3. CI

The `test-e2e` job already runs the whole suite on every PR to `main`; the
new spec runs with it. The existing `playwright-report` artifact carries
the axe JSON attachments. Expected cost: about 3–4 extra minutes (82
analyses).

## Scope

### What is included
- `@axe-core/playwright` in the E2E package and image
- The 42 audit states ported as E2E scenes, analysed at m412 and d1280
- Blocking on serious/critical; moderate/minor reported
- Fixing every serious/critical violation found today (contrast in light,
  labels, names, target size, ARIA)
- The new `--c-warning-text` token and the warning/routine-time text rules
- Regenerating `docs/screenshots` (colours change)

### What is NOT included
- Dark mode (P6) and the rest of palette work (roles cleanup, `on-primary`,
  `outline`, disabled tokens — P1)
- Type scale, button sizes beyond what axe flags, bottom bar redesign (P1/P2)
- Fixing `moderate`/`minor` findings
- TalkBack / manual screen-reader pass

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | None |
| Frontend (React/Vite) | `index.css` tokens; CSS modules that colour warning text; RoutineCard time text and check; labels/names in LogDateModal, RoutineFormPage, AddLotForm, HistoryPage/DateRangePicker, SettingsPage, StockFormPage, StockLotsList, StockGroupsPage; install banner/sheet sizing |
| Celery/Redis | None |
| Infrastructure (Docker) | E2E image gains `@axe-core/playwright` |
| Database (PostgreSQL) | None |
| E2E | New `a11y.spec.js` + `a11y/scenes.js` |

## Implementation order

1. Add `@axe-core/playwright`, port the scenes and write the spec; run it
   locally to get the exact list of failures (it must match the table above).
2. Contrast: light tokens, `--c-warning-text`, warning text rules, routine
   time text, failing literals.
3. Labels and accessible names (`label`, `select-name`,
   `label-content-name-mismatch`, `aria-prohibited-attr`).
4. Target size (routine ✓, install banner/sheet).
5. Full E2E suite green with the new spec (3 clean runs), unit suite green,
   screenshots regenerated; one PR so CI is never red on `main`.

## Critical files

| File | Changes |
|------|---------|
| `e2e/package.json`, `e2e/package-lock.json` | `@axe-core/playwright` |
| `e2e/tests/a11y.spec.js` | NEW: one test per state × width |
| `e2e/tests/a11y/scenes.js` | NEW: the 42 states |
| `frontend/src/index.css` | failing light tokens, `--c-warning-text` |
| `frontend/src/styles/cards.module.css`, `components/StockRow.module.css`, `InventorySearchBar.module.css`, `LeafletAccordion.module.css`, `RegulatoryInfoSection.module.css`, `PendingBadge.module.css`, `SyncStatusBadge.module.css`, `styles/buttons.module.css` | warning text token, literals |
| `frontend/src/components/RoutineCard.jsx` / `.module.css` | time text colour; ✓ target |
| `frontend/src/components/LogDateModal.jsx`, `pages/RoutineFormPage.jsx`, `components/AddLotForm.jsx`, `components/DateRangePicker.jsx`, `pages/SettingsPage.jsx`, `pages/StockFormPage.jsx`, `components/StockLotsList.jsx`, `pages/StockGroupsPage.jsx` | labels / accessible names / ARIA |
| `frontend/src/components/InstallBanner.module.css`, `InstallSheet.module.css` | target size |
| `docs/screenshots/*.png` | regenerated |

## Risks and considerations

- **Run time**: ~82 more analyses per CI run (estimated 3–4 min on top of
  ~8). Acceptable per decision; if it grows, widths can be split.
- **Flaky states**: offline (dev reachability hooks) and install banner
  (mobile UA) states are the fragile ones; the audit reached all of them
  reliably with the same techniques. A scene that fails to reach its state
  fails the test loudly.
- **Time-of-day**: CI runs at any hour; the routines' due/overdue mix
  changes, but every status colour must pass, so axe's verdict should not.
  The spec does not assert a specific mix.
- **Visual change in light**: greys, green and red get darker (option A
  values). This is the minimum to pass and was agreed; screenshots change.
- **Warning dot/strip in logo yellow** is 1.44:1 on white. axe does not test
  non-text contrast; it is acceptable under WCAG 1.4.11 only because the
  state is also given in text. Recorded here as a known limitation.
- **Routine ✓ and the swipe**: the ✓ fix must keep the swipe, the keyboard
  path (focus widens the strip) and `e2e/screenshots.js`, which focuses the
  ✓ + Enter on touch (MEMORY). Covered by the routine E2E specs.
- **Public repo**: the scenes move from the gitignored audit folder into
  `e2e/`; they contain no secrets (seed users and data only).

## Open design decisions

None.
