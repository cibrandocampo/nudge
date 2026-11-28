# T042 — The serial is visible when a group holds a single identified pack

## Context

Plan: [docs/plans/stock-frontend-refactor.md](../plans/stock-frontend-refactor.md) — block R2, allowed improvement 2.

The pack step is skipped when a group holds exactly one identified pack, which
is right as a *choice*: there is nothing to choose. But it means the user
consumes an identified box without ever seeing which one. Traceability is not
lost — `Stock.consume_lots` stores the serial in `consumed_lots` and
`HistoryEntryCard` renders it afterwards — yet at the moment that matters, the
serial is invisible.

This is the item deliberately deferred from
[`manual-serial-and-faster-lot-entry.md`](../plans/manual-serial-and-faster-lot-entry.md);
it lands here because the modal unification makes it nearly free.

It is kept apart from T041 on purpose. T041 moves code without changing
behaviour; this task changes behaviour without moving code. Together in one diff,
a regression could not be attributed to either.

**Dependencies**: T041 — there must be one flow to change, not two.

## Objective

When a group about to be consumed holds exactly one identified pack, its serial
is shown before confirming. No extra step, no extra click.

## Step 1 — Show the serial on the group row

In `LotConsumeModal`'s group list, a group whose `packs.length === 1` and whose
allocation comes from that pack renders the serial alongside the lot label —
same treatment the pack rows already use: monospaced, no "Serial" prefix
(`s.packSerial`, and `LotConsumeModal.jsx` documents why the label is redundant
in a list of packs).

A group with several packs shows no serial on the group row: choosing among them
is what the pack step is for. A group with no packs is unchanged.

## Step 2 — Do not add a step

`needsPackChoice` (added in T041) keeps returning `packs.length > 1`. The user
is *informed*, not *asked*. Turning a single pack into a step would add a
confirmation to the most frequent action in the app for no decision at all.

## Step 3 — Both entry points

The change lives in the shared flow, so it reaches the inventory −1 button and
the routine confirmation at once. Verify both in the running app rather than
assuming the shared component covers it.

## Step 4 — i18n

No new keys: the serial is a value, not a label. If a screen-reader label is
needed on the row, reuse `inventory.lotSerial` rather than adding a key.

## Step 5 — Tests

In `LotConsumeModal.test.jsx`:

1. a group with exactly one pack shows the serial on the group row;
2. a group with two packs does **not** show a serial on the group row (the pack
   step handles it);
3. a group with no packs is unchanged;
4. a mixed group — one identified pack plus unidentified units — shows the
   serial, since that pack is what a single-unit consumption would take first
   (`allocateFromGroup` allocates chosen packs before bulk).
5. confirming a single-pack group still produces the same `lotSelections` as
   before: this task adds information, not a different allocation.

Case 5 is the regression guard for the whole task.

## DoD — Definition of Done

1. The five tests above exist as distinct cases and pass.
2. `needsPackChoice` still returns `packs.length > 1` — no step was added (`grep -n "needsPackChoice" -A3 frontend/src/utils/lotsForSelection.js`).
3. `LotPickerModal.test.jsx` passes unmodified — the picker gained the behaviour through the shared flow, not through its own code.
4. Consuming a single-pack lot produces identical `lotSelections` to before the task (asserted in test 5).
5. Full suite passes; ESLint and Prettier clean.
6. Verified in the running app from both entry points with seeded serialized stock.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Flow specs | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/LotConsumeModal.test.jsx 2>&1` | `flow_tests.txt` | Five new cases green |
| 2 | Picker unmodified | `git diff frontend/src/components/__tests__/LotPickerModal.test.jsx 2>&1` | `picker_diff.txt` | Empty |
| 3 | No new step | `grep -n "needsPackChoice" -A3 frontend/src/utils/lotsForSelection.js 2>&1` | `skip_rule.txt` | Still `packs.length > 1` |
| 4 | i18n unchanged | Compare key sets across `en/es/gl` | `i18n_parity.txt` | Identical, count unchanged |
| 5 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 6 | Both entry points in the app | Browser automation: inventory −1 and routine confirmation | `visual.md` | Serial visible before confirming, in both |
| 7 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/LotConsumeModal.jsx` | MODIFY |
| `frontend/src/components/LotConsumeModal.module.css` | MODIFY |
| `frontend/src/components/__tests__/LotConsumeModal.test.jsx` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:

- `frontend/src/components/LotConsumeModal.jsx` — `soloPack(group)` helper; the group list renders its serial in both branches (single-unit radio row and multi-unit stepper row).
- `frontend/src/components/LotConsumeModal.module.css` — `.groupSerial`.
- `frontend/src/components/__tests__/LotConsumeModal.test.jsx` — five cases in a new describe block.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Flow specs, five new cases | `evidence/T042/flow_tests.txt` | PASS — 39 tests (34 + 5), all five named in the verbose output |
| 2 | Picker spec unmodified | `evidence/T042/picker_diff.txt` | PASS — empty diff (0 bytes) |
| 3 | No new step | `evidence/T042/skip_rule.txt` | PASS — `needsPackChoice` still `return group.packs.length > 1` |
| 4 | i18n unchanged | `evidence/T042/i18n_parity.txt` | PASS — en/es/gl 506 keys each, identical sets, 0 added, 0 removed |
| 5 | Full suite | `evidence/T042/full_suite.txt` | PASS — 95 files, 1591 tests, 0 failures, 0 coverage-gate errors |
| 6 | Both entry points in the app | `evidence/T042/visual.md`, `picker_entry_point.png`, `routine_entry_point.png` | PASS — serial visible before confirming, in both, with the negative cases asserted |
| 7 | Lint + Prettier | `evidence/T042/lint.txt` | PASS — ESLint empty/exit 0; "All matched files use Prettier code style!" |
| 8 | E2E regression | `evidence/T042/e2e_regression.txt` | PASS — inventory + routine-completion + stock-expiry, 16/16 |

### Design decisions

**The serial is a property of the group, not of the current allocation.** Step 1 reads "a group whose `packs.length === 1` and whose allocation comes from that pack", but the second clause is descriptive rather than restrictive: `choicesFor` always picks a lone pack and `allocateFromGroup` takes chosen packs before bulk, so any allocation from such a group necessarily comes from that box. Gating the render on `allocatedFor(group) > 0` would therefore exclude nothing real, while making the serial appear and disappear as the user steps quantities in multi-unit mode. It renders whenever the group holds exactly one pack, like `expiry_date` and the available count beside it.

**Rendered in both branches of the group list.** T041 made this one flow; showing the serial only in the single-unit branch would have re-introduced a difference between the two entry points that T041 removed.

**`.groupSerial` rather than reusing `.packSerial`.** Same monospace reading — a serial is a code checked character by character against the box — but sized and coloured as metadata (`0.75rem`, `--c-text-3`) to match `.available` and `.expiry`. On a pack row the serial *is* the row's identity, so `.packSerial` is composed with `.label` and inherits its `flex: 1`; on a group row the lot number is the identity and the serial says which box is inside. Composing the two classes would have depended on stylesheet order rather than intent.

**No screen-reader label.** Step 4 allows reusing `inventory.lotSerial` "if needed". The row is a `role="radio"` whose accessible name is computed from its contents, so the code is already announced; adding a "Serial" prefix would contradict Step 1's explicit instruction and give screen-reader users a label sighted users do not get.

### Test strength

The five cases were verified to fail against a broken implementation, not merely to pass against the real one:

- `soloPack` forced to `() => null` → the two positive cases fail (2 failed / 37 passed), the negative ones correctly still pass.
- `soloPack` forced to `(group) => group.packs[0] ?? null` → the "several packs" case fails (1 failed / 38 passed).

Case 5 (identical `lotSelections`) passes under both mutations, which is correct: it guards the allocation, and the allocation is what this task must not change.
