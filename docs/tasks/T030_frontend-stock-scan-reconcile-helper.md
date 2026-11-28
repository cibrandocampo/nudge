# T030 — Frontend: pure reconciliation helper

## Context

Plan: [docs/plans/gtin-and-default-lot-quantity.md](../plans/gtin-and-default-lot-quantity.md)

When a lot is saved, the app compares what it just learned against what the
`Stock` already knows, **field by field**:

| Stored value | Outcome |
|---|---|
| Blank / null | Assign silently, no prompt |
| Equal | Nothing |
| Different | Ask the user |

Two fields follow that rule with different reach:

- `default_lot_quantity` — the "new" value is the quantity in the form at submit
  time, whichever way it got there. Reconciles on **every** add-lot save, scanned
  or hand-typed.
- `gtin` — read from the symbol, so it only takes part when the lot came from a
  scan. A hand-typed lot carries no product code and must leave the stored GTIN
  untouched.

This is a small function with a combinatorial input space (each field blank /
equal / different, scan present or not). Isolating it means it can be pinned down
with table-driven tests and zero UI.

**Dependencies**: None.

## Objective

A pure module that, given the stock as cached, the parsed scan (or none) and the
quantity being submitted, returns what to write silently and what to ask about.
No React, no I/O, no side effects.

## Step 1 — The module

Create `frontend/src/utils/stockScanReconcile.js`.

Proposed contract — adjust names if something clearer emerges, but keep the
shape, because T031 renders it and T033 consumes it:

```
reconcileStockFromLot({ stock, scan, quantity }) → {
  silent:      { gtin?: string, default_lot_quantity?: number },
  discrepant:  [ { field, current, next } ],
}
```

- `stock` — the cached stock object (`gtin`, `default_lot_quantity`).
- `scan` — the `parseGs1` result, or `null` for a hand-typed lot.
- `quantity` — the number being submitted.

Rules:

- A stored value that is `""`, `null` or `undefined` counts as **blank** → the
  new value goes into `silent`.
- Equal values produce nothing at all.
- Different values produce one `discrepant` entry each.
- `gtin` is skipped entirely when `scan` is null or carries no GTIN.
- `default_lot_quantity` is skipped when `quantity` is not a positive integer —
  the form validates this already, but the helper must not propagate garbage.
- Comparison for `gtin` is **string equality**; never coerce to number, leading
  zeros are significant.

Both keys are always present in the return value (`{}` and `[]` when there is
nothing to do), so callers never have to guard for undefined.

## Step 2 — Tests

Create `frontend/src/utils/__tests__/stockScanReconcile.test.js`, table-driven.

Cases that must be covered:

1. Blank stock + scan with GTIN + quantity → both land in `silent`, `discrepant`
   empty.
2. Stock with both set and matching → both objects empty.
3. Stock with a different GTIN → one `discrepant` entry for `gtin`, nothing in
   `silent`.
4. Stock with a different quantity → one `discrepant` entry for
   `default_lot_quantity`.
5. Both different → two entries.
6. **Mixed**: GTIN set and matching, quantity blank → quantity assigned
   silently, no prompt. (This is the field-by-field rule, the thing most likely
   to be implemented as an all-or-nothing block.)
7. **Hand-typed lot** (`scan: null`) with a stock that has a GTIN → the GTIN is
   never touched, in neither output, while the quantity still reconciles.
8. `default_lot_quantity: 0` stored is treated as a value, not as blank —
   the backend rejects 0, but a cached payload must not silently reinterpret it.
9. A GTIN with a leading zero (`"05705244020856"`) compares as equal to the same
   string and **not** equal to `5705244020856`.
10. Quantity `0`, negative, `NaN` or a non-numeric string → skipped.

## DoD — Definition of Done

1. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/utils/__tests__/stockScanReconcile.test.js` passes.
2. All ten cases above exist as distinct tests.
3. The module imports nothing from React, from the API client, or from any
   module with side effects.
4. Per-file coverage for `stockScanReconcile.js` is 100% on lines and branches.
   (Judge by the per-file table — the global 95% gate fails independently of this
   work, see MEMORY.md.)
5. ESLint clean: `docker compose -f dev/docker-compose.yml exec frontend npx eslint src/utils/stockScanReconcile.js src/utils/__tests__/stockScanReconcile.test.js`
6. Prettier clean: `docker compose -f dev/docker-compose.yml exec frontend npm run format`

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Helper tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/utils/__tests__/stockScanReconcile.test.js 2>&1` | `helper_tests.txt` | All pass, 0 failures |
| 2 | Per-file coverage | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run --coverage src/utils/__tests__/stockScanReconcile.test.js 2>&1` | `helper_coverage.txt` | `stockScanReconcile.js` at 100% lines and branches |
| 3 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src/utils/stockScanReconcile.js 2>&1` | `lint.txt` | No output |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/utils/stockScanReconcile.js` | CREATE |
| `frontend/src/utils/__tests__/stockScanReconcile.test.js` | CREATE |

---

## Execution evidence

**Date**: 2026-08-06

**Modified files**:
- `frontend/src/utils/stockScanReconcile.js` — CREATED. `reconcileStockFromLot({ stock, scan, quantity })`
  returning `{ silent, discrepant }`, applying the blank/equal/different rule field by field.
- `frontend/src/utils/__tests__/stockScanReconcile.test.js` — CREATED. 19 tests
  (12 `it` blocks, one of them an 8-case `it.each`).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Helper tests | `docs/tasks/evidence/T030/helper_tests.txt` | PASS — 19 passed, 0 failures |
| 2 | Per-file coverage | `docs/tasks/evidence/T030/helper_coverage.txt` | PASS — `...nReconcile.js \| 100 \| 100 \| 100 \| 100` |
| 3 | ESLint | `docs/tasks/evidence/T030/lint.txt` | PASS — no output, exit 0 |
| 4 | No imports at all | `docs/tasks/evidence/T030/imports.txt` | PASS — 0 import/require statements |
| 5 | Full frontend suite | `docs/tasks/evidence/T030/full_suite.txt` | PASS — 1443 passed, 91 files |
| 6 | Prettier | `npm run format` | PASS — both files "unchanged" |

All ten cases required by Step 2 exist, plus two the task did not ask for:

| Required case | Test |
|---|---|
| 1 blank stock, both assigned | `assigns both values when the product knows nothing yet` |
| 2 both match | `does nothing when both values already match` |
| 3 GTIN differs | `reports a different GTIN instead of overwriting it` |
| 4 quantity differs | `reports a different quantity instead of overwriting it` |
| 5 both differ | `reports both fields when both disagree` |
| 6 mixed, field by field | `treats the two fields independently rather than as a block` |
| 7 hand-typed lot | `leaves the stored GTIN alone for a hand-typed lot, but still reconciles the quantity` |
| 8 stored `0` is a value | `treats a stored quantity of 0 as a value, not as unset` |
| 9 leading zero | `compares GTINs as strings, so a leading zero is never lost` |
| 10 unusable quantities | `skips the quantity when it is …` (8 cases) |
| *(extra)* scan without GTIN | `ignores a scan that carries no GTIN` |
| *(extra)* cold cache | `survives a missing stock and a missing scan` |

### Design decisions

**Blank is defined per field, not globally.** `gtin` treats `''`, `null` and
`undefined` as blank; `default_lot_quantity` treats only `null`/`undefined` as
blank. A stored `0` is a *value* and produces a prompt, because the backend
rejects `0` and a cached payload carrying one is anomalous — silently
overwriting it would hide a real inconsistency. Case 8 pins this down.

**Two extra tests beyond the required ten.** A scan whose payload has no AI `01`
(`gtin: null`) must not be confused with "blank stored value", and a cold React
Query cache can hand the caller `stock: undefined` on first render. Both are
reachable states, and the second is the kind of thing that only shows up as a
runtime crash in production.

**Unusable quantities are dropped, not reported.** `0`, negatives, `NaN`,
numeric strings and fractions all skip the quantity half entirely rather than
raising a discrepancy. The form validates before submitting, so anything else
arriving here is a caller bug, and writing it to the product as a default would
turn that bug into stored data. `'5'` is included in the table on purpose: an
uncontrolled input hands back strings, and `Number.isInteger('5')` is false.

**Order of `discrepant` is stable**: `gtin` first, then `default_lot_quantity`.
T031 renders the list directly, so a stable order keeps the modal deterministic.
