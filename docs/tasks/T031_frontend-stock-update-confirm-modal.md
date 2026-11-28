# T031 — Frontend: confirmation modal for product-value changes

## Context

Plan: [docs/plans/gtin-and-default-lot-quantity.md](../plans/gtin-and-default-lot-quantity.md)

When a lot is saved and what it says disagrees with what the `Stock` already
stores, the user decides. Silent learning is only allowed for blanks.

The value being redefined is a **preference**, not an accounting figure, so the
cost of a wrong answer is small — a prefilled number the user overwrites next
time. But the case that motivates the prompt is real: registering the 6
leftovers of an opened 10-pack must not quietly redefine the default as 6.

That shapes the design: the modal has to name *which* value is changing and from
what to what, and "keep as is" must be the low-friction choice.

**Dependencies**: T030 (renders its `discrepant` output).

## Objective

A reusable modal that lists each discrepant field with its current and new value
and offers two outcomes, with copy in the three languages. It decides nothing —
it reports and returns a choice.

## Step 1 — The component

Create `frontend/src/components/StockValuesConfirmModal.jsx` (+ `.module.css`).

Follow the existing modal pattern: build on `ModalFrame`, use `shared.overlay` /
`shared.modalBox`, mirror `ConfirmModal.jsx` (which takes `message`, `onConfirm`,
`onCancel`, `confirmLabel`). This one needs more than a message, so it is its own
component rather than a prop on `ConfirmModal`.

Props:

```
discrepancies: [ { field, current, next } ]   // straight from T030
onConfirm()    // update the product, then continue
onCancel()     // leave the product as is, then continue
```

Rendering rules:

- One row per discrepancy: the field's human label, the current value, the new
  value. Make the direction obvious (current → new).
- `gtin` renders as-is (a string, leading zeros intact — never through any
  numeric formatting).
- A blank current value must never reach this modal (T030 puts those in
  `silent`), but render defensively rather than printing `undefined`.
- **Neither button is destructive.** The lot is created either way; this only
  decides whether the product's stored values change. Do not use
  `shared.btnConfirmDanger` — `ConfirmModal` uses it because deleting is
  destructive, and this is not.
- `data-testid="stock-values-confirm"` on the modal, and stable testids on both
  buttons, so T033 can drive it.

## Step 2 — i18n

Add keys to all three files (`en.json`, `es.json`, `gl.json`) — the project rule
is that a key exists in all three or in none.

Needed: modal title, an explanatory line, the two button labels, and a label per
field (`gtin`, `default_lot_quantity`). Wording should make clear that the lot
will be saved regardless and that this is about the product's defaults.

Reuse existing keys where they already fit rather than adding near-duplicates.

## Step 3 — Tests

Create `frontend/src/components/__tests__/StockValuesConfirmModal.test.jsx`:

1. Renders one row per discrepancy, showing both values.
2. A GTIN with a leading zero renders with the zero intact.
3. `onConfirm` fires on the update button, `onCancel` on the keep button, each
   exactly once.
4. Two discrepancies render two rows (the modal is not single-field).
5. Neither button carries the danger styling.

## DoD — Definition of Done

1. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/StockValuesConfirmModal.test.jsx` passes.
2. The three i18n files contain exactly the same set of new keys — verify, do not
   assume: `docker compose -f dev/docker-compose.yml exec frontend node -e "..."` comparing key sets.
3. No new CSS references `--c-accent` or `--c-radius-md`; neither token exists
   (see MEMORY.md).
4. ESLint clean on the new files.
5. Prettier clean: `docker compose -f dev/docker-compose.yml exec frontend npm run format`

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Modal tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/StockValuesConfirmModal.test.jsx 2>&1` | `modal_tests.txt` | All pass |
| 2 | i18n parity | Compare key sets across `en/es/gl` | `i18n_parity.txt` | Identical sets, no missing key |
| 3 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src/components/StockValuesConfirmModal.jsx 2>&1` | `lint.txt` | No output |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/StockValuesConfirmModal.jsx` | CREATE |
| `frontend/src/components/StockValuesConfirmModal.module.css` | CREATE |
| `frontend/src/components/__tests__/StockValuesConfirmModal.test.jsx` | CREATE |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-06

**Modified files**:
- `frontend/src/components/StockValuesConfirmModal.jsx` — CREATED. Renders T030's
  `discrepant` list as current → next rows, two non-destructive outcomes.
- `frontend/src/components/StockValuesConfirmModal.module.css` — CREATED.
- `frontend/src/components/__tests__/StockValuesConfirmModal.test.jsx` — CREATED, 7 tests.
- `frontend/src/i18n/{en,es,gl}.json` — six `stockValues.*` keys each, anchored
  after the `scan.*` block so related copy stays together.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Modal tests | `docs/tasks/evidence/T031/modal_tests.txt` | PASS — 7 passed |
| 2 | i18n parity across en/es/gl | `docs/tasks/evidence/T031/i18n_parity.txt` | PASS — 499 keys each, 0 missing, 0 extra |
| 3 | No undefined CSS tokens | `docs/tasks/evidence/T031/css_tokens.txt` | PASS — no `--c-accent`/`--c-radius-md`; all 5 tokens used are defined in `index.css` |
| 4 | ESLint | `docs/tasks/evidence/T031/lint.txt` | PASS — no output, exit 0 |
| 5 | Full frontend suite | `docs/tasks/evidence/T031/full_suite.txt` | PASS — 1450 passed, 92 files |
| 6 | Prettier | `npm run format` + tests re-run after it | PASS — 7/7 still green |

### Design decisions

**`ModalFrame` does not forward unknown props.** Its signature
(`ModalFrame.jsx:6`) destructures only `onClose`, `title`, `size`, `variant`,
`closeAriaLabel` and `children`, so a `data-testid` passed to it is silently
dropped. The testid therefore lives on a wrapper `div` inside the frame. Caught
during self-review, before the tests were written — a testid that renders
nowhere would have made T033's integration tests pass for the wrong reason.

**No danger styling, deliberately.** `ConfirmModal` uses
`shared.btnConfirmDanger` because it guards deletions. Here the lot is created
whichever button is pressed; only the product's stored defaults are at stake. A
red button would misrepresent the stakes and push users toward "keep" out of
fear. A test asserts neither button carries a `Danger` class, so the styling
cannot drift back by copy-paste.

**Field labels come from an explicit map, not a derived key.** `FIELD_LABELS`
maps `gtin` and `default_lot_quantity` to their i18n keys; anything else renders
its raw field name. Deriving a key (`` `stockValues.field${field}` ``) would show
a missing-translation string to the user the day a third field appears. Covered
by `falls back to the raw field name for an unknown field`.

**Blank current values render an em dash.** They should never reach this modal —
`reconcileStockFromLot` routes blanks to `silent` — but the guard costs one line
and prevents a literal `undefined` in the UI if the contract ever slips.

**Two tests beyond the five required**: the unknown-field fallback and the blank
current value, both covering the defensive paths above.
