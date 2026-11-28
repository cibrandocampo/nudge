# T027 — Frontend: grouped, expandable lot list in `StockDetailPage`

## Context

Part of the "Scan a GS1 DataMatrix to create a stock lot" feature
([docs/plans/scan-lot-from-datamatrix.md](../plans/scan-lot-from-datamatrix.md)).

T025 grouped lots in the consumption modals. The stock detail page still renders
one row per `StockLot` (`StockDetailPage.jsx:277-330`), so three scanned boxes of
the same lot appear as three visually identical rows differing only in a serial
that is not displayed.

**Dependencies**: T022, T025.

## Objective

The lot list groups rows by `(lot_number, expiry_date)`, shows how many packs a
group holds, expands to reveal each box with its serial, and deletes per box.

## Step 1 — Group the list

In `frontend/src/pages/StockDetailPage.jsx`, replace the direct
`stock.lots.map(...)` (line 279) with the grouped view. Reuse the grouping from
`utils/lotsForSelection.js` rather than writing a second grouping — the
`frontend-patterns` reuse rule applies. If the existing export does not fit the
page's needs (it filters `quantity > 0`, which the detail list may not want),
extract the grouping core into a shared helper in the same module and consume it
from both places. **Do not copy the logic.**

Each group row keeps the current visuals: severity icon and colour
(`iconClassForLot`, `lotExpirySeverity`), quantity, expiry date, lot-number pill.
The severity of a group is the severity of its expiry — every row in a group
shares one expiry by construction.

## Step 2 — Pack count and expansion

- A group holding exactly one row renders as today, with no expander.
- A group holding more than one row shows a pack count (`lot.modal.packCount`
  from T025 or a page-local key) and an expander control.
- Expanded, it lists each box: quantity, serial when present, and the delete
  button per box. Unserialized rows in the group show no serial.
- Expansion is local component state; nothing persists.

Use `shared.cardLotRow` and the existing lot-row classes for the group rows so the
list keeps its current look; the nested pack rows get their own indented style in
`StockDetailPage.module.css`.

## Step 3 — Deletion per box

`confirmRemoveLot` currently holds `{lotId, updatedAt}` (line 319) and feeds
`useDeleteStockLot`. Keep that contract — deletion is still per `StockLot`, only
the affordance moves inside the expanded group. For a single-row group, the
delete button stays where it is today.

The confirmation copy should name the box when it has a serial, so the user knows
which one is going away.

## Step 4 — i18n

Add any new keys to all three locale files (`en.json`, `es.json`, `gl.json`),
e.g. an expand/collapse `aria-label` and the confirm-delete copy that mentions a
serial. Reuse T025's keys where they fit rather than duplicating.

## Step 5 — Tests

Extend `frontend/src/pages/__tests__/StockDetailPage.test.jsx`:

1. Two lots with the same lot number and expiry but different serials render as
   **one group row** showing the summed quantity.
2. Expanding that group reveals both boxes with their serials.
3. Deleting from inside an expanded group calls the delete mutation with the
   **correct `lotId`** — the box the user clicked, not the first of the group.
4. Two lots with different expiry dates stay as two separate group rows.
5. A single unserialized lot renders exactly as before (no expander) — the
   no-regression case.

## Step 6 — Lint, format, test

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run lint
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run format
```

## DoD — Definition of Done

1. Lots sharing lot number and expiry render as a single group row with the
   summed quantity.
2. A multi-pack group expands to show each box with its serial; a single-row
   group has no expander and looks unchanged.
3. Deleting a box from an expanded group deletes exactly that `StockLot`.
4. Groups differing in expiry date remain separate rows, FEFO-ordered.
5. The grouping logic is shared with `lotsForSelection`, not duplicated.
6. i18n keys present and identical across en/es/gl.
7. Full frontend suite passes; lint and prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Page tests | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `t027_unit.txt` | All pass |
| 2 | Full frontend suite | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `t027_full.txt` | 0 failures |
| 3 | No duplicated grouping | `grep -rn "lot_number" frontend/src/pages/StockDetailPage.jsx 2>&1` | `t027_reuse.txt` | No local grouping implementation; the page imports the shared helper |
| 4 | Lint | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run lint 2>&1` | `t027_lint.txt` | 0 errors |
| 5 | Format | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run format 2>&1` | `t027_format.txt` | No files reformatted |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY |
| `frontend/src/pages/StockDetailPage.module.css` | MODIFY |
| `frontend/src/utils/lotsForSelection.js` | MODIFY (extract shared grouping core if needed) |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-08-06
**Modified files**:
- `frontend/src/utils/lotsForSelection.js` — extracted `groupLots(lots, { minQuantity })`,
  the shared grouping core keeping the raw lots in `rows`; `lotsForSelection` now
  maps those rows into the consumption shape on top of it (its own contract
  unchanged)
- `frontend/src/pages/StockDetailPage.jsx` — lot list renders one row per group
  with the summed quantity and a pack count; a multi-box group expands into one
  row per box showing its serial; delete acts per box; `askRemoveLot` centralises
  the offline guard and carries the serial into the confirmation
- `frontend/src/pages/StockDetailPage.module.css` — `.packRow`, `.packSerial`,
  `.packCount`
- `frontend/src/i18n/{en,es,gl}.json` — `stockDetail.togglePacks`,
  `stockDetail.confirmDeletePack`
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx` — 6 new tests

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Page tests (DoD 1-4) | `docs/tasks/evidence/T027/t027_unit.txt` | PASS — 49 tests (43 pre-existing + 6 new) |
| 2 | Full frontend suite, no regressions | `docs/tasks/evidence/T027/t027_full.txt` | PASS — 1385 tests, 88 files |
| 3 | Grouping shared, not duplicated (DoD 5) | `docs/tasks/evidence/T027/t027_reuse.txt` | PASS — page imports `groupLots`; single definition in the repo |
| 4 | Lint (DoD 7) | `docs/tasks/evidence/T027/t027_lint.txt` | PASS — eslint clean |
| 5 | Format (DoD 7) | `docs/tasks/evidence/T027/t027_format.txt` | PASS — Prettier clean |
| 6 | i18n parity (DoD 6) | `docs/tasks/evidence/T027/t027_i18n.txt` | PASS — prints `OK` |

DoD mapping:

| DoD | Test |
|-----|------|
| 1 — one row, summed quantity | "collapses lots sharing lot number and expiry into one row with the summed quantity" |
| 2 — expansion shows serials; single row unchanged | "expands a group to show each box by its serial", "renders a single unserialized lot exactly as before, with its own delete button" |
| 3 — deletes exactly that lot | "deletes the box the user picked, not the first of the group" |
| 4 — different expiry stays separate | "keeps lots with the same lot number but different expiry as separate rows" |

### Design decisions

- **`groupLots` keeps the raw lot objects, `lotsForSelection` maps them.** The
  page needs more than the consumption shape offers — `updated_at` for the
  optimistic-locking delete, `serial_number` for the row label — so the shared
  core returns the lots themselves in `rows` and each consumer projects what it
  needs. The alternative (mapping `lot_id`s back onto `stock.lots` in the page)
  would have been a lookup layer papering over the wrong return type.
- **`minQuantity` is a parameter, defaulting to 1.** Consumption must never
  offer an empty lot, while the detail list should show exactly what the server
  sent; one flag instead of two grouping functions.
- **The expander replaces the delete button on a multi-box group.** A group is
  no longer a thing that can be deleted as a unit — its boxes are individually
  identified — so offering a single delete there would have to invent a meaning
  ("delete all of them?"). Single-row groups keep their delete button exactly
  where it is, which is why the no-regression test asserts two delete buttons on
  the default fixture.
- **Expanded pack rows are siblings in the same CSS grid**, not a nested list.
  `s.lotsList` is a 4-column grid whose rows use subgrid; a nested container
  would have broken the column alignment and the `cardLotRow + cardLotRow`
  separator.
- **Two test assertions had to be scoped to the dialog.** The pack row and the
  confirmation both mention the serial, and both the row and the modal have a
  "Delete" button — the first drafts failed on ambiguity, which is the test being
  imprecise rather than the code being wrong. Scoping with `within(dialog)` fixed
  the query without weakening the assertion.
