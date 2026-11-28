# T048 — The serial becomes a form field, not a scan artefact

## Context

Plan: [docs/plans/manual-serial-and-faster-lot-entry.md](../plans/manual-serial-and-faster-lot-entry.md)
— implementation order, step 3, and the first decision in the confirmed table.

The serial can only enter through the camera today. `AddLotForm` keeps it in a
state slot of its own (`scanned.serialNumber`, `AddLotForm.jsx:67`) and renders
it as a **read-only chip with an ✕** (`AddLotForm.jsx:245`). If the code is
scratched, the print is too small, the phone has no camera or the decoder fails,
there is no way to register the pack's serial — even though the backend has
accepted a hand-written serial since day one.

The duplicate-serial check has the same shape: it fires only inside
`handleDecoded` (`AddLotForm.jsx:120`), so a hand-typed duplicate would come
back as a raw 400 instead of an explanation.

**Dependencies**: None.

## Objective

The serial is an ordinary text input the user can type into, prefilled by the
scanner exactly as the lot number and expiry already are, with the duplicate
check derived from whatever the field currently holds.

## Step 1 — Move the serial into `fields`

`fields` (`AddLotForm.jsx:61`) grows a `serialNumber` key. `scanned`
(`AddLotForm.jsx:67`) shrinks to what genuinely belongs to a scan — `rawScan`
and `parsed` — since those are scanner output the caller reconciles against the
product, not form values.

- `handleDecoded` writes `parsed.serialNumber` into `fields`, following the same
  rule the other prefills already follow: **a scan fills what the code carries
  and leaves the rest alone.** A payload with no AI 21 must not blank a serial
  the user typed.
- `resetForm` clears it with the rest.
- The submit payload (`AddLotForm.jsx:149`) sends `fields.serialNumber.trim()`
  instead of `scanned.serialNumber ?? ''`.

## Step 2 — Replace the chip with an input

The chip, its ✕ button and `clearScannedSerial` (`AddLotForm.jsx:128`) all go:
clearing a field is emptying an input.

The input sits in a `FormField` labelled `inventory.lotSerial`, matching the
other three fields — that consistency was fixed by hand recently and there is a
test guarding it, so keep the label above the control.

**`maxLength={20}`.** `serial_number` is `max_length=20` on the model; that is
the GS1 AI 21 limit, a real bound rather than an arbitrary one, and without the
cap the backend answers 400.

The classes `serialChip`, `serialLabel`, `serialValue` and `serialClear` in
`AddLotForm.module.css` lose their last consumer — remove the ones that do, and
let the T044 guard confirm nothing was left referencing them.

## Step 3 — The duplicate check follows the value

The blocker becomes a value derived from `fields.serialNumber` against
`stock.lots`, not something `handleDecoded` sets:

- a hand-typed duplicate is caught before submitting;
- clearing or editing the field clears the blocker with no special handling;
- the optimistic update in `useCreateStockLot` already appends the pending lot
  with its serial to `stock.lots`, so two boxes registered back-to-back are
  covered.

The **expired-pack** blocker stays where it is: it is a property of the scanned
payload's date, and the expiry field is a date input the user can already fix.

Both blockers keep gating `handleSubmit` (`AddLotForm.jsx:135`), not only the
button's `disabled`.

## Step 4 — i18n

`inventory.lotSerial` already exists in all three locales. Add a placeholder key
only if the input needs one distinct from the label; if it does, add it to
`en.json`, `es.json` **and** `gl.json` — they are flat objects with dotted keys.

## Step 5 — Tests

`AddLotForm.test.jsx`: the specs asserting on `serial-chip` / `serial-clear`
(lines 244, 273, 302 today) are rewritten against the input. `StockDetailPage.test.jsx`
has four more (lines 880, 907, 1179, 1277).

New cases:

1. typing a serial by hand sends it in the payload — the whole point of the task;
2. a scan prefills the input, and the value is editable afterwards;
3. a scanned serial the user then edits sends the **edited** value;
4. a payload with no AI 21 leaves a hand-typed serial untouched;
5. a hand-typed duplicate blocks submission with `scan.errorDuplicate` and the
   caller is **not** called;
6. clearing the field unblocks;
7. the input caps at 20 characters.

## DoD — Definition of Done

1. `grep -n "serialChip\|clearScannedSerial\|serial-clear" frontend/src/components/AddLotForm.jsx` returns nothing.
2. A serial typed with no scanner involved reaches `onSubmit` (asserted in test 1).
3. A hand-typed duplicate blocks submission and `onSubmit` is not called (test 5).
4. A scan still prefills the serial, and a payload without one does not blank a typed value (tests 2 and 4).
5. The input carries `maxLength={20}`.
6. The T044 class-reference guard passes — removing the chip's classes stranded no reference.
7. The three i18n files have identical key sets.
8. Full suite passes with the coverage gates (95 statements/functions/lines, **93 branches**).
9. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Form + page specs | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/components/__tests__/AddLotForm.test.jsx src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `form_tests.txt` | 0 failures, the seven new cases present |
| 2 | Chip is gone | `grep -n "serialChip\|clearScannedSerial\|serial-clear" frontend/src/components/AddLotForm.jsx 2>&1` | `chip_gone.txt` | No matches |
| 3 | CSS guard | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/test/cssModuleReferences.test.js 2>&1` | `css_guard.txt` | 0 violations |
| 4 | i18n parity | Compare key sets across `en/es/gl` | `i18n_parity.txt` | Identical sets |
| 5 | Full suite + coverage | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run --coverage 2>&1` | `full_suite.txt` | 0 failures, no `ERROR: Coverage for` line |
| 6 | Lint + format | `npx eslint src` and `npx prettier --check src` | `lint.txt` | No errors |
| 7 | Manual: type a serial with no camera | Browser or phone against the dev stack | `manual.md` | A hand-typed serial saves, and re-typing it is refused |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/AddLotForm.jsx` | MODIFY |
| `frontend/src/components/AddLotForm.module.css` | MODIFY (chip classes removed) |
| `frontend/src/components/__tests__/AddLotForm.test.jsx` | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY (chip assertions) |
| `frontend/src/i18n/en.json`, `es.json`, `gl.json` | MODIFY (only if a placeholder key is needed) |

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:

- `frontend/src/components/AddLotForm.jsx` — `fields.serialNumber` replaces `scanned.serialNumber`; the chip and `clearScannedSerial` are gone, replaced by a text input capped at 20; the duplicate blocker is derived from the field.
- `frontend/src/components/AddLotForm.module.css` — the chip's four classes removed (33 lines).
- `frontend/src/components/__tests__/AddLotForm.test.jsx` — chip assertions rewritten against the input; 7 cases added.
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx` — the four chip assertions rewritten.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Form + page specs | (inline, `full_suite.txt`) | PASS — 107 tests across the two files, 0 failures, first run |
| 2 | Chip is gone | `evidence/T048/chip_gone.txt` | PASS — 0 matches for `serialChip` / `clearScannedSerial` / `serial-clear` |
| 3 | CSS guard | `evidence/T048/css_guard.txt` | PASS — 236 files, 940 references, 0 violations |
| 4 | i18n parity | `evidence/T048/i18n_parity.txt` | PASS — en/es/gl at 506 each, identical, 0 added, 0 removed |
| 5 | Full suite + coverage | `evidence/T048/full_suite.txt` | PASS — 98 files, 1623 tests, no `ERROR: Coverage for` line |
| 6 | Lint + Prettier | `evidence/T048/lint.txt` | PASS — ESLint exit 0; "All matched files use Prettier code style!" |
| 7 | A typed serial reaches the backend | `evidence/T048/manual_db.txt`, `manual_1_typed.png`, `manual_2_duplicate_refused.png` | PASS — see below |

### DoD 7, and why it needed a real backend

The unit tests stub the mutation, so they prove the payload carries the serial —
not that the API accepts one that never came from a scan. Driven against the
running stack instead:

```
lot in DB: lot_number='' sn='HANDTYPED-T048' qty=1 raw_scan=''
```

`raw_scan=''` is the part that matters: the lot was created with a serial and no
scan payload whatsoever, which was impossible before this task.

`manual_2_duplicate_refused.png` shows the second half: the same serial typed
again, "This pack is already registered" in red, and "Add batch" greyed out. The
screenshot is backed by assertions rather than the other way round —
`toBeVisible()` on the blocker and `toBeDisabled()` on the button — because a
screenshot only shows that something looked right once.

A first capture was taken at the default viewport and cut off above the serial
field, showing none of what it claimed. It was re-taken full-page rather than
cited as-is.

### Design decisions

**The single `scanBlocker` was split in two.** The expired-pack blocker stays a
property of the code that was read, set once by `handleDecoded`. The duplicate
became a *derived* value off `fields.serialNumber`, which is what makes a
hand-typed duplicate catchable at all — and it means clearing the field unblocks
with no handler to write. The state is now named `expiredBlocker` so it stops
claiming to cover both, and the rendered blocker keeps `data-testid="scan-blocker"`
so no existing assertion had to move.

Precedence is preserved: a box that is both expired and already registered
reports expired, exactly as the single blocker did, because that is the worse
news and the one the user cannot fix by editing a field.

**A blank serial is never a duplicate.** Most lots carry `serial_number: ''`, so
a naive `some(l => l.serial_number === value)` would block every empty form
against them. Guarded by `serial !== ''` and pinned by its own test — without it,
adding a lot with no serial to a product that already has one would be refused.

**`clearScannedSerial` was deleted rather than kept for the ✕.** Clearing a field
is emptying an input; a dedicated button and its handler existed only because the
value was read-only. The specs that clicked `serial-clear` now call
`user.clear(...)` on the input, which is the same user intent expressed against
the control that now exists.

**No new i18n key.** The input reuses `inventory.lotSerial` for both its label
and its placeholder, so the three locales stay at 506 keys with identical sets —
verified rather than assumed.

### What is deliberately still missing

The serial field is always visible right now. **T049** is what folds it (and the
lot number) behind `+ campos`; this task deliberately stops at making it a field,
so a regression in either is attributable to one of them.
