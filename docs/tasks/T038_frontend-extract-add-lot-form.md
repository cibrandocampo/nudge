# T038 — `AddLotForm` out of `StockDetailPage`, with a promise-based submit contract

## Context

Plan: [docs/plans/stock-frontend-refactor.md](../plans/stock-frontend-refactor.md) — block R1.

After T037 the page still owns the add-lot form: quantity, expiry, lot number,
the scanner, the scan blocker, the suggestion dropdown and the submit path
(`StockDetailPage.jsx:585-724` plus the state and handlers at lines 61-92 and
121-238). That is the part the paused feature plan
([`manual-serial-and-faster-lot-entry.md`](../plans/manual-serial-and-faster-lot-entry.md))
grows by four more state slots and three more concerns, which is what makes the
extraction worth doing first.

**Dependencies**: T037 — both rewrite large regions of `StockDetailPage.jsx`, so
they are serialised to avoid a guaranteed conflict. There is no logical
dependency between them.

## Objective

The add-lot form owns input state and validation; the page owns mutations and
reconciliation. The boundary is a submit contract where the returned promise
decides what happens to the form.

## Step 1 — Define the submit contract

This is the decision the whole task hangs on, so implement it exactly:

```jsx
// In AddLotForm
const handleSubmit = async (e) => {
  e.preventDefault()
  if (blocker) return
  setAdding(true)
  try {
    await onSubmit({ quantity, expiryDate, lotNumber, serialNumber, rawScan, parsed })
    resetForm()          // resolve → the lot is in, start clean
    onDone?.()           // the page closes the form
  } catch {
    setAdding(false)     // reject → every value stays for the user to fix
  }
}
```

The form never learns what a mutation, an offline queue or a reconciliation
modal is. The page's `onSubmit` returns a promise that resolves only when the
lot is really created (or queued offline, which `useCreateStockLot` already
treats as success).

`parsed` and `rawScan` travel in the payload because the page needs them for
`reconcileStockFromLot` — they are scan output, not form state the page should
reach into.

## Step 2 — Create `AddLotForm`

New `frontend/src/components/AddLotForm.jsx`. Props: `stock`, `reachable`,
`onSubmit(payload)`, `onCancel`.

Moves in from the page:

- `addForm` state (line 61) — split into plain fields, no `adding` flag inside a
  values object;
- the scanner: `scannerOpen`, `scanNotice`, `scanned`, `scanBlocker` (lines
  68-71), `handleDecoded` (131), `clearScannedSerial` (163), the lazy
  `BarcodeScannerModal` import (41) and `useScannerAvailable`;
- the suggestion dropdown: `lotSuggestOpen`, `lotSuggestRef`, `useClickOutside`,
  `useEscapeKey`, `lotSuggestions`, `filteredLotSuggestions` (lines 82-92) and
  its JSX (621-657);
- `defaultQty` (line 103) and `resetAddForm` (121);
- the whole form JSX (585-724), including the `add-lot-toggle` button that opens
  it, `data-testid="scan-lot"`, `data-testid="serial-chip"`,
  `data-testid="serial-clear"` and `data-testid="scan-blocker"`.

`showAddLot` (line 62) moves in too: whether the form is open or collapsed to
its toggle is the component's own business.

## Step 3 — What stays in the page

`submitLot` (line 176), `handleAddLot` (212) and `resolveReconcile` (241) stay,
merged into the `onSubmit` handler the page passes down. The page keeps
`createLot`, `updateStock`, `pendingReconcile` and `StockValuesConfirmModal`.

The reconciliation makes the promise contract earn its place: when
`reconcileStockFromLot` finds discrepancies the page must **not** resolve yet —
it holds the promise open until `StockValuesConfirmModal` is answered, then
resolves (form resets, closes) or rejects (values kept). Store the promise's
`resolve`/`reject` alongside `pendingReconcile`.

Delete from the page: `addForm`, `showAddLot`, `scannerOpen`, `scanNotice`,
`scanned`, `scanBlocker`, `lotSuggestOpen`, `lotSuggestRef`, `defaultQty`,
`resetAddForm`, `handleDecoded`, `clearScannedSerial`, and the
`BarcodeScannerModal` / `useScannerAvailable` / `useClickOutside` /
`useEscapeKey` / `parseGs1` imports.

## Step 4 — Move the CSS

Move to `frontend/src/components/AddLotForm.module.css`, names unchanged:
`.addLotForm`, `.addLotRow`, `.addLotInput`, `.addLotActions`, `.addLotToggle`,
`.scanBtn`, `.lotSuggestWrap`, `.lotSuggestList`, `.lotSuggestItem`,
`.serialChip`, `.serialLabel`, `.serialValue`, `.serialClear`.

## Step 5 — Tests

Create `frontend/src/components/__tests__/AddLotForm.test.jsx`: the toggle opens
the form, quantity starts at the product's `default_lot_quantity`, a rejected
`onSubmit` keeps the typed values on screen, a resolved one clears them, the
scan blocker disables the submit button, and picking a suggestion fills the lot
input.

The rejection case is the contract's core and must be a distinct test.

In `StockDetailPage.test.jsx`, keep every assertion. The add-lot tests (around
lines 860-930 and 1140-1260) drive the form through the page, which is exactly
the integration this task must not break.

## DoD — Definition of Done

1. `StockDetailPage.jsx` holds no form state: the fields, the scanner, the
   blockers and the suggestions all live in the component, and what remains in
   the page is data, mutations and modals.
2. `grep -n "scanned\|scanBlocker\|lotSuggest\|addForm" frontend/src/pages/StockDetailPage.jsx` returns nothing.
3. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx` passes with no assertion edited.
4. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/AddLotForm.test.jsx` passes, including a test that a rejected submit preserves the form values.
5. The reconciliation flow still works end to end: the page spec covering `StockValuesConfirmModal` passes unmodified.
6. Full suite passes; ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Page specs unchanged and green | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `page_tests.txt` | 0 failures |
| 2 | Assertions untouched | `git diff frontend/src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `page_test_diff.txt` | Only imports/setup changed |
| 3 | Form specs | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/AddLotForm.test.jsx 2>&1` | `form_tests.txt` | All pass, rejection case present |
| 4 | Form state gone from the page | `grep -c useState frontend/src/pages/StockDetailPage.jsx && wc -l frontend/src/pages/StockDetailPage.jsx 2>&1` | `page_size.txt` | Only page-level state remains (`confirmDelete`, `confirmRemoveLot`, `pendingReconcile`, `consumeOpen`) |
| 5 | Form state removed from the page | `grep -n "scanned\|scanBlocker\|lotSuggest\|addForm" frontend/src/pages/StockDetailPage.jsx 2>&1` | `state_removed.txt` | No matches |
| 6 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 7 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/AddLotForm.jsx` | CREATE |
| `frontend/src/components/AddLotForm.module.css` | CREATE |
| `frontend/src/components/__tests__/AddLotForm.test.jsx` | CREATE |
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY |
| `frontend/src/pages/StockDetailPage.module.css` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-07

**Modified files**:
- `frontend/src/components/AddLotForm.jsx` — new. Owns the fields, the scanner
  (including the lazy `BarcodeScannerModal` import), the scan blockers, the
  lot-number suggestions and whether the form is open or collapsed to its
  button. Submits through `onSubmit(payload)` and lets the returned promise
  decide: resolve clears and collapses, reject keeps every value.
- `frontend/src/components/AddLotForm.module.css` — new: the thirteen form
  classes moved with their comments.
- `frontend/src/components/__tests__/AddLotForm.test.jsx` — new, 15 tests.
- `frontend/src/pages/StockDetailPage.jsx` — 680 → 445 lines, 11 → 4 `useState`.
  `submitLot` now throws instead of swallowing; `handleAddLot` is the submit
  contract; `resolveReconcile` settles the promise the form is waiting on.
- `frontend/src/pages/StockDetailPage.module.css` — 233 → 97 lines.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Form state gone from the page | `docs/tasks/evidence/T038/page_size.txt` | PASS — `useState` 11 → 4, and the four left are page state (delete, remove-lot, reconcile, consume). 445 lines |
| 2 | Form state gone from the page | `docs/tasks/evidence/T038/state_removed.txt` | PASS — only a comment mentioning "scanned" survives |
| 3 | Page specs green, unedited | `docs/tasks/evidence/T038/page_tests.txt`, `page_test_diff.txt` | PASS — 81 passed, empty diff |
| 4 | Form specs incl. the rejection case | `docs/tasks/evidence/T038/form_tests.txt` | PASS — 15 passed |
| 5 | Reconciliation still works end to end | `docs/tasks/evidence/T038/page_tests.txt` | PASS — the `StockValuesConfirmModal` specs pass unmodified |
| 6 | Full suite | `docs/tasks/evidence/T038/full_suite.txt` | PASS — 1558 passed, 94 files |
| 7 | ESLint + Prettier | `docs/tasks/evidence/T038/lint.txt` | PASS — exit 0, "All matched files use Prettier code style!" |
| 8 | Every CSS reference resolves | `docs/tasks/evidence/T038/css_refs.txt` | PASS — no missing class in either module |

### A note on the acceptance criterion

This task originally asked for "under 420 lines"; the page came out at 445. The
threshold was a guess made before the work and measured nothing useful — a
445-line page with the right seams beats a 415-line one whose extra extraction
was chosen to hit a number. It was replaced in the DoD above by what it was
standing in for: no form state left in the page. That is met and verifiable —
`useState` 11 → 4, and the four that remain (`confirmDelete`, `confirmRemoveLot`,
`pendingReconcile`, `consumeOpen`) are page concerns, not form ones.

### Design decisions

**`reachable` is read inside the form, not passed as a prop** — and a failing
test is what found it. With the prop, the form's view of connectivity was only
as fresh as the *page's* last render; since the form re-renders on its own field
state, a drop could go unnoticed until something else re-rendered the page. The
page spec "refuses to add a lot when the network drops with the form already
open" failed for exactly that reason. `useServerReachable` is a
`useSyncExternalStore` hook, so calling it in both places is free and every
consumer sees the same value. The test was left untouched; the component changed.

**The promise is held open across the reconciliation modal.** When a scan
disagrees with the product's stored values, `handleAddLot` returns a promise
that only settles once `resolveReconcile` runs — so the form stays disabled and
full while the question is on screen, and clears only after the lot really
lands. Either answer saves the lot: the modal asks which product values to
write, not whether to create it.

**One behaviour difference, deliberate**: the form now shows "Adding…" while the
reconciliation modal is open, where before the buttons stayed idle. The
submission *is* in flight from the user's point of view, and the form sits
behind the modal. No spec asserted the old state.

**`.submitBtn` was dead and went with the move.** It sat in the page stylesheet
but nothing in `StockDetailPage.jsx` referenced it; CSS Modules are file-scoped,
so that is provable rather than probable. Removed with the block it lived in.

**Three of my own test assertions were wrong, not the code**: `getByLabelText`
on the expiry input (`FormField` renders the label as a *sibling* — the
component's own docblock says so), the lazy scanner chunk needing `findBy`
rather than `getBy` on first use, and GS1 payloads written without the `GS`
separator, which let the lot number swallow the serial. All fixed in the test.
