# T032 — Frontend: GTIN and default quantity in the product form

## Context

Plan: [docs/plans/gtin-and-default-lot-quantity.md](../plans/gtin-and-default-lot-quantity.md)

Both values are learned from use, but a user who already knows them should be
able to type them. `StockFormPage` creates and edits a product, and today its
form is `{ name, group }` (`StockFormPage.jsx:23`) plus optional initial batch
rows.

Product creation is the one place **exempt from the confirmation prompt**. The
user types the stock and its first lots in a single submit, on one screen; asking
them to confirm a discrepancy between two numbers they entered seconds apart, in
a form not yet saved, would be noise. So here the rule is reduced to: assign when
blank, respect what was typed otherwise, never prompt.

**Dependencies**: T029 (the API must accept both fields).

## Objective

Both fields are editable when creating and editing a product, the initial batch
rows default their quantity from the stored value, and creating a product with a
blank default adopts the first batch's quantity — all with no modal anywhere.

## Step 1 — Form fields

In `frontend/src/pages/StockFormPage.jsx`:

- Extend `EMPTY_FORM` (line 23) with both fields.
- Add two inputs following the existing `FormField` + `shared.input` pattern used
  by name and group (lines 187–214). Both **optional** — no required marker, no
  validation error when empty.
- GTIN is a **text** input, never `type="number"`: leading zeros are significant
  and `05705244020856` would lose its zero. Quantity is numeric, minimum 1.
- Client-side validation mirrors the backend from T029: a non-empty GTIN must be
  14 digits with a valid check digit (reuse `isValidGtin` from
  `frontend/src/utils/gs1.js:78` — it is already exported), and quantity must be
  a positive integer. Show errors the same way `errors.name` is shown today.
- Both fields go through the existing `useCreateStock` / `useUpdateStock`
  mutations. No new hook.

## Step 2 — Batch rows prefill

`EMPTY_BATCH()` (line 36) currently starts with `quantity: ''`. When editing a
stock that has `default_lot_quantity`, a new batch row should start with that
value instead, still editable.

When **creating**, there is no stored value yet — the row starts from whatever
the user typed in the new quantity field, if anything, and otherwise stays empty.

## Step 3 — Assign-on-create

On create, if the user left `default_lot_quantity` blank **and** added at least
one batch row, adopt the first row's quantity as the product's default. Silent,
no prompt.

`StockFormPage` already creates the stock first and then the batches
(lines 120–140), so the value can be included in the initial create payload
rather than needing a second request.

If the user did fill the field, leave it exactly as typed even when a batch row
disagrees. **No modal on this screen.**

## Step 4 — MSW handlers

`frontend/src/test/mocks/handlers.js` — stock payloads gain `gtin` and
`default_lot_quantity` so this task's tests and T033's have a realistic shape.
Default them to a blank/null value so existing tests keep passing unchanged.

## Step 5 — i18n

Labels, placeholders and validation messages for both fields, in `en.json`,
`es.json` and `gl.json`. All three or none.

## Step 6 — Tests

In `frontend/src/pages/__tests__/StockFormPage.test.jsx`:

1. Creating a product with both fields filled sends them in the POST body.
2. Creating with both empty sends no bogus values (empty string / null, matching
   what the serializer accepts) and does not fail validation.
3. A GTIN with a leading zero survives the round trip through the form as a
   string.
4. An invalid check digit blocks submission with a visible error.
5. Quantity `0` blocks submission.
6. Editing a stock that has `default_lot_quantity` starts a new batch row with
   that quantity.
7. **Creating with a blank default and one batch row of N adopts N** as the
   product's default.
8. **Creating with the default typed as N and a batch row of M ≠ N keeps N and
   shows no modal** — this screen never prompts.

## DoD — Definition of Done

1. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockFormPage.test.jsx` passes.
2. The full suite still passes: `docker compose -f dev/docker-compose.yml exec frontend npx vitest run`.
3. Test 8 exists and asserts explicitly that no confirmation modal is rendered.
4. The GTIN input is not `type="number"` (grep the rendered markup or the JSX).
5. The three i18n files carry the same new keys.
6. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Form tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockFormPage.test.jsx 2>&1` | `form_tests.txt` | All pass |
| 2 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 3 | GTIN is text | `grep -n "gtin" frontend/src/pages/StockFormPage.jsx` | `gtin_input.txt` | No `type="number"` on that input |
| 4 | i18n parity | Compare key sets across `en/es/gl` | `i18n_parity.txt` | Identical sets |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/StockFormPage.jsx` | MODIFY |
| `frontend/src/pages/__tests__/StockFormPage.test.jsx` | MODIFY |
| `frontend/src/test/mocks/handlers.js` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-06

**Modified files**:
- `frontend/src/pages/StockFormPage.jsx` — two optional owner-only inputs, client
  validation mirroring the serializer, batch rows starting at the typed default,
  assign-on-create, both fields in the create body and the edit patch.
- `frontend/src/hooks/mutations/useCreateStock.js` — `request` now forwards
  `gtin` and `defaultLotQuantity` (not listed in the task's file table, but the
  create body could not carry them otherwise).
- `frontend/src/test/mocks/handlers.js` — the stock fixture carries `gtin: ''`
  and `default_lot_quantity: null`.
- `frontend/src/i18n/{en,es,gl}.json` — five `stockForm.*` keys each.
- `frontend/src/pages/__tests__/StockFormPage.test.jsx` — new
  `StockFormPage — product identity` block (9 tests) plus two existing
  assertions updated for the widened request bodies.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Form tests | `docs/tasks/evidence/T032/form_tests.txt` | PASS — 23 passed |
| 2 | Full frontend suite | `docs/tasks/evidence/T032/full_suite.txt` | PASS — 1459 passed, 92 files |
| 3 | GTIN input is not `type="number"` | `docs/tasks/evidence/T032/gtin_input.txt` | PASS — `type="text"` + `inputMode="numeric"` |
| 4 | i18n parity across en/es/gl | `docs/tasks/evidence/T032/i18n_parity.txt` | PASS — 504 keys each, 0 missing, 0 extra |
| 5 | ESLint on `src` | `docs/tasks/evidence/T032/lint.txt` | PASS — no output, exit 0 |
| 6 | Prettier | `npm run format` + tests re-run after it | PASS — 23/23 still green |

### Design decisions

**Step 2 as written was not implementable, and has been corrected.** It asked
for "editing a stock that has `default_lot_quantity` starts a new batch row with
that value", and test 6 asserted it. But the batches section is **create-only**
— `StockFormPage.jsx` gates it behind `{!isEditing && …}` — so there is no
"add a batch row while editing" path to prefill. The reachable behaviour is the
create one: a new batch row starts at the quantity typed in the new field. That
is what `starts a new batch row at the typed default quantity` covers, and a
separate test (`prefills both fields when editing…`) covers the edit form
loading both values, which is what the original intent was reaching for.

**Both fields are owner-only, matching the name input.** T029 established that
the API restricts every stock write to its owner. `StockFormPage` already
disables the name for guests and submits only `my-group` on their behalf, so
rendering editable GTIN/quantity inputs would promise a save that never happens.
They are hidden behind `isOwner`, and a test asserts a guest sees neither.

**`useCreateStock` had to change.** Its `request` only forwarded `{ name, group }`,
so the create body silently dropped anything else. The task's file table did not
list it; the alternative — a second `PATCH` right after create — would have been
a wasted round trip and a window where the product exists without its identity.

**`FormField` renders labels as siblings, not wrappers.** Its docstring says so
explicitly and warns against `getByLabelText`. The number input therefore carries
an `aria-label`, or it would have had no accessible name at all — caught by the
tests failing with "Unable to find an accessible element with the role
spinbutton", not by inspection.

**Two existing assertions were updated, not worked around.** The create and edit
tests pinned exact request bodies; both now legitimately carry the two new
fields. Widening them to `expect.objectContaining` would have hidden the change
— the point of an exact body assertion is that it fails when the payload moves.
