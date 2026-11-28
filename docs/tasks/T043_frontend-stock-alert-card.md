# T043 — `StockAlertCard` for the inventory alerts

## Context

Plan: [docs/plans/stock-frontend-refactor.md](../plans/stock-frontend-refactor.md) — block R5.

`InventoryPage.jsx` renders four alert blocks — critical stock (line 147),
expiry reached (172), low stock (200), expiring soon (228) — and all four repeat
the same skeleton: `shared.card` with a severity border, `cardHeader`,
`cardMeta`, a `cardTitle` with a coloured `dot`, and a list of
`cardStockBadge` children. Only the variant and the copy differ. That is roughly
80 lines of repetition in a 286-line page.

`AlertBanner` does not fit: it is a one-line banner with an optional chevron,
used by `SettingsPage`, `StockGroupsPage` and `Layout`. Different component,
different job.

**Dependencies**: None. No other task touches `InventoryPage`.

## Objective

One component renders the alert card skeleton; the page supplies variant, title
and badges. Each block keeps its own `data-testid`.

## Step 1 — Create `StockAlertCard`

New `frontend/src/components/StockAlertCard.jsx`. Props:

| Prop | Meaning |
|------|---------|
| `variant` | `'danger'` or `'warning'` — picks `cardBorderDanger` / `cardBorderWarning` and `dotDanger` / `dotWarning` |
| `title` | Already-translated string |
| `testId` | The block's `data-testid`, unchanged per call site |
| `children` | The badge list |

The variant maps to the same class pairs the page uses today. Do not introduce a
new severity vocabulary: `danger` and `warning` are what
`shared.module.css` already speaks.

## Step 2 — Extract the badge too, if it repeats

The four blocks each render `cardStockBadge` with a package icon and a text
span, and two of them add a coloured tail (`stockDepletionDanger` at line 187).
If the shape is identical in all four, extract `StockAlertBadge` alongside;
if the tails differ enough that the prop list would exceed the markup it saves,
leave the badges inline and say so in the execution evidence.

Judgement call, made once, written down — not left implicit.

## Step 3 — Rewrite the four blocks

Each becomes a call. The conditional that decides whether a block renders at all
(`criticalStockItems.length > 0` and friends) stays in the page: that is page
logic about data, not card rendering.

`lotsByExpirySeverity` (line 22) stays in the page too. It partitions lots and
has nothing to do with the card.

## Step 4 — Tests

Create `frontend/src/components/__tests__/StockAlertCard.test.jsx`: renders the
title, applies the danger classes for `variant="danger"` and the warning ones
for `variant="warning"`, emits the given `testId`, and renders children.

`InventoryPage.test.jsx` keeps every assertion — it queries the four blocks by
`data-testid` (`critical-stock-alert`, `expiry-reached-alert`,
`low-stock-alert`, `expiring-soon-alert`), which still render.

## DoD — Definition of Done

1. The four `data-testid` values are unchanged and still found by `InventoryPage.test.jsx`, unmodified.
2. The four alert blocks are four calls to one component; no card skeleton
   (card + header + dot + title) is written out in the page any more.
3. `grep -c "cardBorderDanger\|cardBorderWarning" frontend/src/pages/InventoryPage.jsx` returns 0 — the variant lives in the component.
4. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/StockAlertCard.test.jsx src/pages/__tests__/InventoryPage.test.jsx` passes.
5. The alerts look identical in the running app: seed data with an expired lot and a low-stock item, both variants on screen.
6. Full suite passes; ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Card + page specs | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/StockAlertCard.test.jsx src/pages/__tests__/InventoryPage.test.jsx 2>&1` | `alert_tests.txt` | 0 failures |
| 2 | Page specs unmodified | `git diff frontend/src/pages/__tests__/InventoryPage.test.jsx 2>&1` | `page_test_diff.txt` | Empty |
| 3 | Skeleton gone from the page | `grep -n "cardHeader\|cardMeta\|cardTitle" frontend/src/pages/InventoryPage.jsx 2>&1` | `skeleton_moved.txt` | No alert-card skeleton left inline |
| 4 | Variant classes moved | `grep -n "cardBorderDanger\|cardBorderWarning\|dotDanger\|dotWarning" frontend/src/pages/InventoryPage.jsx 2>&1` | `variant_moved.txt` | No matches |
| 5 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 6 | Visual check | Browser automation, inventory with expired + low stock | `visual.md` | Four blocks unchanged |
| 7 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/StockAlertCard.jsx` | CREATE |
| `frontend/src/components/__tests__/StockAlertCard.test.jsx` | CREATE |
| `frontend/src/pages/InventoryPage.jsx` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:

- `frontend/src/components/StockAlertCard.jsx` — CREATED. Default export `StockAlertCard` (card skeleton) plus named export `StockAlertBadge` (one line inside it), sharing a single `VARIANTS` map.
- `frontend/src/components/__tests__/StockAlertCard.test.jsx` — CREATED. 9 cases.
- `frontend/src/pages/InventoryPage.jsx` — the four alert blocks became four calls; 286 → 244 lines.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Card + page specs | `evidence/T043/alert_tests.txt` | PASS — 2 files, 33 tests, 0 failures |
| 2 | Page spec unmodified | `evidence/T043/page_test_diff.txt` | PASS — empty diff (0 bytes) |
| 3 | Skeleton gone from the page | `evidence/T043/skeleton_moved.txt` | PASS — 0 matches for `cardHeader\|cardMeta\|cardTitle\|cardStockBadge\|stockDepletion` |
| 4 | Variant classes moved | `evidence/T043/variant_moved.txt` | PASS — 0 matches; `grep -c "cardBorderDanger\|cardBorderWarning"` returns 0 as DoD 3 requires |
| 5 | Full suite | `evidence/T043/full_suite.txt` | PASS — 96 files, 1600 tests, 0 failures, 0 coverage-gate errors; `StockAlertCard.jsx` at 100/100/100/100 |
| 6 | Identical in the running app | `evidence/T043/visual.md`, `alerts_before.html`, `alerts_after.html`, `alerts_diff.txt`, `alerts_after.png` | PASS — rendered DOM byte-identical (2375 bytes each, empty diff) |
| 7 | Lint + Prettier | `evidence/T043/lint.txt` | PASS — ESLint empty/exit 0; "All matched files use Prettier code style!" |
| 8 | E2E regression | `evidence/T043/e2e_regression.txt` | PASS — inventory + stock-expiry, 11/11 |

### Design decisions

**Step 2's judgement call: the badge was extracted.** The task left this open — extract `StockAlertBadge` if the shape is identical, leave it inline if the tails would need more props than the markup saves. The shape *is* identical in all four: `cardStockBadge` wrapping a package icon, a text span, and an optional trailing note. The variance is exactly two props (`tail` and `variant`), against 6-8 lines of markup per call site, four times over. Extracting won comfortably.

**The tail's colour is not a third prop.** Every trailing note carries its own card's severity — a red date inside a red card, an orange estimate inside an orange one — so `VARIANTS` maps each severity word to all three classes (`border`, `dot`, `tail`) in one place. That is the drift the map exists to prevent: a red border with an orange dot, or a red card whose date renders orange. Two of the card tests assert the border and dot move together.

**`variant` is passed explicitly to each badge rather than inherited.** The badge could have read the card's severity from context, but context for a single page's four call sites buys less than it costs in indirection; one extra prop at each call site keeps the relationship visible where it is used.

**Both components live in one file.** `LotRow.jsx` from T039 already established this in the same series: a default export with named sub-components that only make sense alongside it. The task's file table lists only `StockAlertCard.jsx`, which matches.

**What stayed in the page**, as Step 3 requires: the four `length > 0` conditionals (data questions, not rendering) and `lotsByExpirySeverity` (lot partitioning, nothing to do with cards).

### On the visual check

DoD 5 asks that the alerts *look* identical. Two screenshots that look alike is a weak claim, so the alert box's `outerHTML` was captured from the running app twice — with the refactor applied and with it stashed — and diffed. The output is byte-identical at 2375 bytes. The seed produces only three of the four blocks, so the spec creates a 2-unit product to raise the low-stock one; that product has no depletion estimate, which also covers the badge's tail-less branch on screen.
