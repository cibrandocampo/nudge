# T051 — "Guardar y añadir otro"

## Context

Plan: [docs/plans/manual-serial-and-faster-lot-entry.md](../plans/manual-serial-and-faster-lot-entry.md)
— implementation order, step 6, and two rows of the confirmed decisions table.

Coming back from the hospital with six boxes of sensors means opening the
add-lot form six times and retyping the same lot number and expiry each time.
The form's only exits today are Cancel and Save, and Save closes it.

This step shrank considerably when T038 gave `AddLotForm` a promise-based submit
contract. The plan originally described threading a `keepOpen` flag through
`submitLot` and `pendingReconcile` in `StockDetailPage`; none of that is needed.
The page already holds the reconciliation promise open until the user answers
`StockValuesConfirmModal` and settles it either way, so a save that raises the
product-values question returns to the right place with no extra flag.
**`keepOpen` never leaves `AddLotForm`.**

**Dependencies**: T049 — the field-visibility flags this task carries over only
exist once disclosure does.

## Objective

A third footer action saves the lot and leaves the form open, ready for the next
box, with the field visibility inherited and every value cleared.

## Objective, stated as the decision table does

| Question | Answer |
|----------|--------|
| What carries over | **Nothing but the field visibility.** All values start empty, as if the form had just been opened |
| Why | The next box is a different box. Carrying its lot number over would silently attach it to a batch the user did not confirm |

## Step 1 — The third action

The footer becomes three buttons: Cancel, **"Guardar y añadir otro"**
(secondary), Save (primary).

Both save paths behave identically in every other respect — the offline
`reachable` guard and the scan blockers gate both. A blocked form must not be
saveable by the new button either.

## Step 2 — Keep open on resolve

`handleSubmit` takes the flag. On the resolve path:

- `keepOpen` false → today's behaviour: `resetForm()` then `close()`;
- `keepOpen` true → `resetForm()` **without** `setOpen(false)`, and focus
  returns to the quantity input.

`resetForm` already restores the product's learned `default_lot_quantity` rather
than blanking the quantity, which is exactly right here: the second box starts
from the same place as the first.

On the **reject** path nothing changes for either button — everything typed
stays where it is, which is the contract T038 established.

## Step 3 — Visibility survives, values do not

The disclosure flags from T049 are **not** reset by a save-and-continue: the
fields the user needed for the previous box stay revealed for the next one.
Everything else clears.

This is the one place the two pieces of state deliberately diverge, so it earns
an explicit test rather than an assumption.

## Step 4 — Feedback that the save happened

No toast. The lots list sits directly above the form, so the new row appears
right where the user is looking — including offline, where the optimistic append
shows the pending lot. Confirm this holds rather than adding a notification.

## Step 5 — i18n

One new key in all three locales — flat objects with dotted keys:

| Key | en | es | gl |
|-----|----|----|----|
| `inventory.addAndAnother` | Save and add another | Guardar y añadir otro | Gardar e engadir outro |

## Step 6 — Tests

In `AddLotForm.test.jsx`:

1. "Guardar y añadir otro" calls `onSubmit` with the same payload the primary
   Save would send;
2. on resolve the form **stays open** and every value is cleared;
3. the quantity resets to the product's `default_lot_quantity`, not to empty;
4. field visibility from the previous lot is **kept**;
5. focus lands on the quantity input;
6. on reject the form stays open **with the values intact** — the same contract
   the primary button honours;
7. a scan blocker disables it exactly as it disables Save;
8. offline, it refuses like Save does.

## DoD — Definition of Done

1. The footer has three actions, and the new one is secondary — Save stays the primary.
2. `StockDetailPage.jsx` is **unchanged** by this task (`git diff frontend/src/pages/StockDetailPage.jsx` is empty) — `keepOpen` stays inside the form.
3. After a save-and-continue the form is open, values cleared, quantity back at the product default (tests 2 and 3).
4. Visibility flags survive; values do not (test 4).
5. Both save paths are gated identically by the blockers and by offline (tests 7 and 8).
6. The three i18n files have identical key sets, `inventory.addAndAnother` in each.
7. Full suite passes with the coverage gates (95 statements/functions/lines, **93 branches**).
8. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Form spec | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/components/__tests__/AddLotForm.test.jsx 2>&1` | `form_tests.txt` | 0 failures, the eight cases present |
| 2 | The page is untouched | `git diff frontend/src/pages/StockDetailPage.jsx 2>&1` | `page_untouched.txt` | Empty |
| 3 | i18n parity | Compare key sets across `en/es/gl` | `i18n_parity.txt` | Identical |
| 4 | Full suite + coverage | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run --coverage 2>&1` | `full_suite.txt` | 0 failures, no `ERROR: Coverage for` line |
| 5 | Lint + format | `npx eslint src` and `npx prettier --check src` | `lint.txt` | No errors |
| 6 | Manual: register three boxes in a row | Phone or browser against the dev stack | `manual.md` | Three lots added without reopening the form; each appears in the list above; the reconciliation modal, if raised, returns to the open form |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/AddLotForm.jsx` | MODIFY |
| `frontend/src/components/AddLotForm.module.css` | MODIFY (three-button footer) |
| `frontend/src/components/__tests__/AddLotForm.test.jsx` | MODIFY |
| `frontend/src/i18n/en.json`, `es.json`, `gl.json` | MODIFY |
| `frontend/src/pages/StockDetailPage.jsx` | **No change** — asserted by DoD 2 |

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:

- `frontend/src/components/AddLotForm.jsx` — third footer action, `keepOpen` intent, focus back to quantity.
- `frontend/src/components/__tests__/AddLotForm.test.jsx` — 8 cases added.
- `frontend/src/i18n/{en,es,gl}.json` — `inventory.addAndAnother`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Form spec | (inline; 49 tests in `AddLotForm.test.jsx`) | PASS — 0 failures |
| 2 | The page is untouched | `evidence/T051/page_untouched.txt` | PASS — `git diff` on `StockDetailPage.jsx` is empty **for the whole branch**, not only this task |
| 3 | Three actions in the footer | `evidence/T051/footer.txt` | PASS — Cancel (button), Save-and-another (submit, secondary), Save (submit, primary) |
| 4 | i18n parity | `evidence/T051/i18n_parity.txt` | PASS — en/es/gl at 509 each, identical |
| 5 | Full suite + coverage | `evidence/T051/full_suite.txt` | PASS — 99 files, 1653 tests, no `ERROR: Coverage for` line |
| 6 | Lint + Prettier | `evidence/T051/lint.txt` | PASS |
| 7 | Three boxes in a row, against the running app | `evidence/T051/manual_db.txt`, `manual_1_after_three.png` | PASS — `['ROW-A', 'ROW-B', 'ROW-C']` created without the form closing once |

### DoD 2, stated precisely

The DoD asks that `StockDetailPage.jsx` be unchanged *by this task*. It is
unchanged by the **entire series so far** — `git diff` against `main` reports no
edits at all. T038's promise-based submit contract is what makes that possible:
the page already holds the reconciliation promise open until the user answers
`StockValuesConfirmModal` and settles it either way, so a save that raises the
product-values question comes back to the right place with no flag threaded
through it. `keepOpen` never leaves the form.

### Design decisions

**Both save buttons are `type="submit"`; a ref carries the intent.** The obvious
alternative — making the new one `type="button"` with its own `onClick` — would
have skipped the browser's native validation of the required quantity, so an
empty form would do nothing silently instead of prompting. The ref is set on
click, read once inside the submit that same click triggers, and cleared
immediately. It is never read during render, so it does not trip
`react-hooks/refs`.

**Values reset, visibility does not.** This is the one place the two pieces of
state deliberately diverge, and T049 was built for it: `disclosure.reset()` lives
in `close()` rather than in `resetForm()`, so a save-and-continue clears the
fields and leaves them revealed. Test 4 pins it — after saving, `+ campos` is
gone because there is nothing left to reveal.

**The quantity comes back as the product default, not blank.** `resetForm`
already restored `default_lot_quantity`; the second box starts from the same
place as the first, which for a product that has learned its pack size means
confirming a number rather than typing one.

**No toast.** The lots list sits directly above the form, so the new row appears
where the user is already looking — including offline, where the optimistic
append shows the pending lot. Adding a notification would report something
already visible.

### A test I wrote wrong first

The offline case originally flipped `reachableRef` and expected the component to
notice. It cannot: the mock replaces a `useSyncExternalStore` hook and has no way
to notify subscribers, so the value is only re-read on the next render. The spec
already had a comment explaining exactly this on an older test; the fix was to
follow that pattern — drop the connection, touch a field, then submit, which is
also the order a real user goes in.
