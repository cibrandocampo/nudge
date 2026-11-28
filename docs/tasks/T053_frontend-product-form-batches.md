# T053 — The same fields when creating a product

## Context

Plan: [docs/plans/manual-serial-and-faster-lot-entry.md](../plans/manual-serial-and-faster-lot-entry.md)
— implementation order, step 8, and the last row of the confirmed decisions table.

`StockFormPage` lets the user add initial batches while creating a product
(`batches.map`, `StockFormPage.jsx:327`). Those rows carry quantity, expiry and
lot number but **no serial**, so a product created from scanned boxes loses the
one identifier that makes a box traceable — and the fields do not disclose
progressively, so the row is wider than it needs to be.

The plan's judgement, confirmed when it was re-based: **share the rule, not the
markup.** `AddLotForm` is one vertical form for one lot, owning a scanner,
suggestions and a submit contract that fires a mutation per lot. A batch row is
one compact horizontal `<li>` among N, holding no mutation at all — the rows are
descriptors collected in `batches` state and submitted with the stock in a
single `Promise.allSettled`. Making one component serve both would mean adding a
mutation-less mode, a multi-instance mode and a second layout to a component
whose value is owning exactly one flow.

**Dependencies**: T048 (the serial field pattern) and T049 (the disclosure rule
this reuses).

## Objective

Batch rows gain a serial field behind the same `+ campos` control, and two rows
cannot be submitted sharing a serial.

## Step 1 — Serial per batch row

Each row's descriptor grows `serialNumber`. Quantity and expiry stay always
visible; lot number and serial start hidden, exactly as in `AddLotForm`.

The input carries **`maxLength={20}`** for the same reason it does there:
`serial_number` is `max_length=20` on the model, the GS1 AI 21 limit.

The serial is passed to `createStockLot` alongside the other fields
(`StockFormPage.jsx:168`).

There are **no lot suggestions here** — a stock being created has no lots to
suggest from, so nothing from T047 or T050 applies.

## Step 2 — Disclosure, from the shared rule

Import the module T049 extracted rather than re-implementing the state machine.
The events are the same, minus the scan (there is no scanner on this page):

| Event | Result |
|-------|--------|
| Row added | Both hidden |
| `+ campos` pressed | **Every field hidden at that moment becomes visible** — which may be one or two — and the button disappears, because there is nothing left to add |

The button reveals *whatever is currently folded*, not "both": if the lot number
is already showing because it carries a value, pressing it reveals the serial
alone. The count is read at press time, never assumed.

**Decide and state whether disclosure is per row or per list.** Per row means a
user revealing the serial on box 1 must reveal it again on box 2; per list means
one press reveals it on every row. Per list is almost certainly right — someone
registering six scanned boxes wants the field once — but the plan does not say,
so make the call, write the reason in the execution evidence, and test the
behaviour chosen.

## Step 3 — Duplicate serials across rows

The detail page does not need this check; here it is required. Batch rows are
submitted in parallel (`Promise.allSettled`, `StockFormPage.jsx:168`), so two
rows sharing a serial would race into the unique constraint and surface as a
partial failure — some lots created, one not, with a message that does not say
which.

Reject duplicates **client-side in `validate()`** before submitting, with a
message naming the field. Blank serials are not duplicates of each other: any
number of rows may carry none.

The existing per-row quantity validation (`StockFormPage.jsx:98`) is the pattern
to follow for reporting.

## Step 4 — i18n

One new key in all three locales — flat objects with dotted keys:

| Key | en | es | gl |
|-----|----|----|----|
| `stockForm.errorDuplicateSerial` | Two batches share a serial number | Dos lotes tienen el mismo nº de serie | Dous lotes teñen o mesmo nº de serie |

`inventory.lotSerial` already exists and is reused for the label.

## Step 5 — Tests

In `StockFormPage.test.jsx`:

1. a new batch row shows quantity and expiry only;
2. `+ campos` reveals lot number and serial, and the button disappears;
3. the behaviour chosen in Step 2 (per row or per list) is asserted explicitly;
4. a serial typed into a row reaches `createStockLot` for that row;
5. two rows with the same serial block submission with
   `stockForm.errorDuplicateSerial`, and **no** lot is created;
6. two rows both with a blank serial submit fine;
7. duplicate detection ignores surrounding whitespace and is case-sensitive
   (GS1 serials are case-sensitive — state the choice in a comment either way);
8. the serial input caps at 20 characters.

## DoD — Definition of Done

1. A batch row has a serial field, hidden behind `+ campos`, capped at 20 characters.
2. The disclosure comes from T049's module, not a second implementation (`grep -n "useFieldDisclosure\|fieldDisclosure" frontend/src/pages/StockFormPage.jsx`).
3. The per-row / per-list decision is made, tested (test 3) and its reason recorded in the execution evidence.
4. Two rows sharing a serial block submission and create nothing (test 5).
5. Blank serials never collide (test 6).
6. The serial reaches `createStockLot` (test 4).
7. The three i18n files have identical key sets, `stockForm.errorDuplicateSerial` in each.
8. Full suite passes with the coverage gates (95 statements/functions/lines, **93 branches**). `StockFormPage` is among the weakest files for branch coverage, so the new branches need covering densely enough not to drag the global number down.
9. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Page spec | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/pages/__tests__/StockFormPage.test.jsx 2>&1` | `page_tests.txt` | 0 failures, the eight cases present |
| 2 | Rule is reused, not rewritten | `grep -n "useFieldDisclosure\|fieldDisclosure" frontend/src/pages/StockFormPage.jsx 2>&1` | `rule_reused.txt` | Imports T049's module |
| 3 | No lot created on a duplicate | Asserted in test 5 via the mutation spy | `page_tests.txt` | `createStockLot` not called |
| 4 | i18n parity | Compare key sets across `en/es/gl` | `i18n_parity.txt` | Identical |
| 5 | Full suite + coverage | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run --coverage 2>&1` | `full_suite.txt` | 0 failures, no `ERROR: Coverage for` line |
| 6 | Branch coverage of the page did not drop | Read `StockFormPage.jsx` branch % before and after | `branch_coverage.txt` | Not lower than before the task |
| 7 | Lint + format | `npx eslint src` and `npx prettier --check src` | `lint.txt` | No errors |
| 8 | Manual: create a product with two scanned boxes | Phone or browser against the dev stack | `manual.md` | Both batches created with their serials; a deliberate duplicate is refused before anything is created |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/StockFormPage.jsx` | MODIFY |
| `frontend/src/pages/StockFormPage.module.css` | MODIFY (batch serial field, `+ campos`) |
| `frontend/src/pages/__tests__/StockFormPage.test.jsx` | MODIFY |
| `frontend/src/i18n/en.json`, `es.json`, `gl.json` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-09

**Modified files**:

- `frontend/src/pages/StockFormPage.jsx` — serial per batch row, list-wide disclosure from T049's hook, cross-row duplicate validation, serial in the `createStockLot` call.
- `frontend/src/pages/StockFormPage.module.css` — `.moreFieldsBtn`.
- `frontend/src/pages/__tests__/StockFormPage.test.jsx` — 9 cases added.
- `frontend/src/i18n/{en,es,gl}.json` — `stockForm.errorDuplicateSerial`, `stockForm.batchSerialAria`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Page spec | (inline; 35 tests in `StockFormPage.test.jsx`) | PASS — 0 failures, first run |
| 2 | The rule is reused, not rewritten | `evidence/T053/rule_reused.txt` | PASS — imports `useFieldDisclosure`; no second state machine |
| 3 | No lot created on a duplicate | (inline, test 6) | PASS — `createStockLot` never called |
| 4 | i18n parity | `evidence/T053/i18n_parity.txt` | PASS — en/es/gl at 511 each, identical |
| 5 | Full suite + coverage | `evidence/T053/full_suite.txt` | PASS — 99 files, 1668 tests, no `ERROR: Coverage for` line |
| 6 | Branch coverage did not drop | `evidence/T053/branch_coverage.txt` | PASS — statements 96.5→96.7, branches 94.9→95.2, functions 86.2→87.1 |
| 7 | Lint + Prettier | `evidence/T053/lint.txt` | PASS |
| 8 | Manual: a product with two identified boxes | `evidence/T053/manual_1_revealed.png`, `manual_2_duplicate_refused.png`, `manual_db.txt` | PASS — one press reveals the field on both rows; a deliberate duplicate is refused with nothing created; distinct serials go through |
| 9 | Whole E2E suite | `evidence/T053/e2e_full.txt` | PASS — 83/83 |

### The decision this task had to make: per row or per list

**Per list.** One press reveals the field on every row, and on rows added
afterwards.

Someone registering six scanned boxes wants the serial field once, not six
times — and the alternative has no case in its favour beyond symmetry with a
single-lot form that is not this one. The reveal control therefore renders once
below the list rather than inside each row, which also keeps a repeating row
from growing a second control.

Two tests pin it: one asserts three rows all gain the field from a single press,
the other that a row added afterwards arrives with the fields already open.

### The branch-coverage comparison, measured the same way on both sides

The task warned that `StockFormPage` is among the weakest files for branch
coverage, so the new branches had to be covered densely enough not to drag the
global number down.

The baseline was measured by stashing the whole branch and running the page's
spec against clean `main`, then re-running the *identical* command afterwards —
the first "after" number came from the full-suite run and was not comparable, so
it was discarded rather than reported.

### Design decisions

**Case-sensitive, whitespace-insensitive duplicate detection.** GS1 AI 21 is a
case-sensitive field, so `ab1` and `AB1` are two different boxes and both are
allowed through; surrounding spaces are not part of the code and are trimmed
before comparing. Both halves have a test, because either could be assumed the
other way round by a later reader.

**Blank serials never collide.** Most boxes carry none, so a naive set
comparison over untrimmed values would refuse two ordinary rows. The filter drops
empties before the comparison, and a test creates two serial-less rows to prove
it.

**The duplicate error does not clobber the quantity error.** `err.batches` is a
single slot, so the checks are an `else` chain: a row with no quantity is the
more fundamental problem and reports first. Reversing them would tell the user
about a serial while a quantity is still missing.

**The serial label reuses `inventory.lotSerial`.** Its neighbours on this page
are `stockForm.lotQuantity` / `lotExpiry` / `lotNumber`, so a `stockForm.lotSerial`
would have matched the local naming — but it would hold the identical string
`"Serial"` in all three locales. Duplicating a word to satisfy a prefix is worse
than the small inconsistency, and the task called for the reuse. A new
`stockForm.batchSerialAria` *was* added, because the aria labels are per-page and
indexed (`Batch {{index}} serial`), matching its three siblings exactly.

### Series complete

T047–T053 are all done. The feature the plan describes — a serial that can be
typed, two fields instead of four, expiry inherited from the batch, several boxes
in one sitting, the last identified box still readable, and the same fields when
creating a product — is delivered end to end.

---

## Pre-push audit of the whole series (2026-08-09)

Measured before pushing, on the branch as a whole rather than task by task.

| Check | Result |
|-------|--------|
| Frontend suite | 1670 tests, 99 files, 0 failures |
| Backend suite | 740 tests, `OK` (untouched by this series, run because CI runs it) |
| Backend coverage | 98% (`fail_under = 95`) |
| Global frontend coverage | statements 97.44, branches 94.81, functions 96.51, lines 98.51 |
| **Patch line coverage** | **264/264 = 100%** on every new/changed executable line |
| **Patch branch coverage** | **85/86 = 98.84%** |
| ESLint / Prettier / ruff / ruff format | clean |
| i18n | 511 keys, identical across en/es/gl |

### Two tests added by this audit

Patch coverage started at 83/86 branches. Two of the three gaps were real and
are now covered in `AddLotForm.test.jsx` (49 → 51 tests):

1. **A scan carrying a serial but no batch number.** GS1 allows AI 21 without
   AI 10, so a serialised box whose batch is not in the DataMatrix is an
   ordinary code, not a malformed one. The mirror case (batch, no serial) had a
   test; this one did not. It asserts the serial is revealed and the batch field
   stays folded.
2. **A submit dispatched at the `<form>` while a blocker is showing.** Both save
   buttons are `disabled` under a blocker, so no click can reach `handleSubmit`
   — which is exactly why the guard inside it had never run. The test states the
   invariant independently of how the event arrives: a blocked form never calls
   `onSubmit`. Without it, the invariant rested entirely on the `disabled`
   attribute and a later refactor could have dropped it unnoticed.

### The one branch left uncovered, and why it stays that way

`AddLotForm.jsx:113` — the `[]` in `(stock?.lots ?? []).some(...)`.

Traced rather than assumed. It cannot fire in the running app:

- `AddLotForm` has exactly one call site, `StockDetailPage.jsx:387`, inside
  `{stock && …}`;
- one `StockSerializer` serves both list and detail, and it always emits `lots`
  (`serializers.py:147`, a nested `many=True` field);
- `useStock`'s only seed is `findStockInCaches`, which reads the `['stock']`
  list — the same serializer;
- `useCreateStock` is `queueable: false` and appends the server's own response,
  so no optimistic stock without `lots` ever enters the cache.

The fallback is the idiom carried over verbatim from the line this replaced
(`(stock?.lots ?? []).some(...)`, deleted from `handleDecoded`), and it was
uncovered on `main` for the same reason. Writing a test that renders a stock
without `lots` would exercise a state the app cannot produce — it would lift the
number and pin fiction. It is kept as a cheap guard and left honestly uncovered.
