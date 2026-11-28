# T046 — Re-base the feature plan against the new structure

## Context

Plan: [docs/plans/stock-frontend-refactor.md](../plans/stock-frontend-refactor.md) — step 7.

[`manual-serial-and-faster-lot-entry.md`](../plans/manual-serial-and-faster-lot-entry.md)
was written against the pre-refactor code and is stale from T037 onward. It
names things that no longer exist:

- `StockDetailPage.jsx:476` for the expander rule → now in `StockLotsList`;
- the read-only serial chip and `clearScannedSerial` → the form moved to
  `AddLotForm` in T038;
- the hand-rolled suggestion dropdown → replaced by `Combobox` in T040;
- `lockedInput` / `lockBadge` "promoted to `shared.module.css`" → T045 decided
  where form primitives live;
- "showing the serial in the consumption modals" listed under *not included* →
  delivered by T042.

Handing that document to `/dev-2-tasks` as-is would generate tasks pointing at
files and line numbers that are gone.

**Dependencies**: T045 — the last task that moves code. Re-basing before it
would only have to be redone.

## Objective

The feature plan describes the same feature against the code as it now exists,
with no decision reopened.

## Step 1 — Rewrite the structural sections

Update, against the real tree:

- **Critical files** — every row. `AddLotForm.jsx` replaces the page for the
  form work; `StockLotsList.jsx` replaces it for the expander rule; the CSS
  rows point at wherever T045 put form primitives.
- **Implementation order** — steps 2 (`lockedInput` promotion) and 3 (serial
  unification) are wholly or partly done; rewrite the list as what is left.
- **Design proposal** — the paragraphs describing `scanned.serialNumber`,
  `clearScannedSerial` and the chip describe code that no longer exists. Rewrite
  them against `AddLotForm`'s state, and against the `onSelect` side-channel
  T040 added to `Combobox`, which is where expiry inheritance now hangs.
- **Scope / not included** — remove the consumption-modal item delivered by
  T042.
- **Risks** — drop the ones the refactor removed; keep the coverage-gate risk,
  which is unchanged.

## Step 2 — Do not reopen decisions

The "Decisions confirmed with user" table stays as it is. Every row was agreed
and none depends on file structure. If a decision has genuinely been made
impossible by the refactor, do not quietly rewrite it: list it at the end of the
task's execution evidence and raise it.

## Step 3 — Note what the refactor already paid for

Some of the feature's work no longer exists as work:

- the disclosure rule was going to be implemented twice (detail + product form);
  with `AddLotForm` extracted, evaluate whether the product form can now reuse
  it or whether the plan's original judgement — different layouts, share the
  rule not the markup — still holds. State the conclusion either way.
- the duplicate-serial check and the keyboard-accessible dropdown are already in
  place.

## Step 4 — Add a re-base note

A short section at the end of the plan: which tasks changed it, and the date.
Someone reading the document later must be able to tell it was written before
the refactor and updated after, rather than wondering why it reads oddly.

## DoD — Definition of Done

1. Every path and line number in the plan's "Critical files" table resolves in the current tree (checked one by one).
2. No reference to `serial-chip`, `clearScannedSerial`, `lotSuggestOpen` or `StockDetailPage.jsx:476` remains (`grep` over the plan file).
3. The "Decisions confirmed with user" table is unchanged (`git diff` shows no edit inside it), or any impossible decision is raised explicitly.
4. The consumption-modal item is removed from "not included", with a pointer to T042.
5. The plan carries a dated re-base note naming T037–T045.
6. `/dev-2-tasks docs/plans/manual-serial-and-faster-lot-entry.md` can be run against it without any reference resolving to a moved file.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Paths resolve | `grep -o "frontend/src/[a-zA-Z0-9/._-]*" docs/plans/manual-serial-and-faster-lot-entry.md \| sort -u \| while read f; do test -e "$f" \|\| echo "MISSING $f"; done 2>&1` | `paths_resolve.txt` | No `MISSING` lines |
| 2 | Stale references gone | `grep -n "serial-chip\|clearScannedSerial\|lotSuggestOpen\|StockDetailPage.jsx:476" docs/plans/manual-serial-and-faster-lot-entry.md 2>&1` | `stale_refs.txt` | No matches |
| 3 | Decisions table untouched | `git diff docs/plans/manual-serial-and-faster-lot-entry.md 2>&1` | `plan_diff.txt` | No edits between the decisions table's delimiters |
| 4 | Re-base note present | `grep -n -A5 "Re-based" docs/plans/manual-serial-and-faster-lot-entry.md 2>&1` | `rebase_note.txt` | Dated, names T037–T045 |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/plans/manual-serial-and-faster-lot-entry.md` | MODIFY |
| `docs/tasks/INDEX.md` | MODIFY (mark the refactor series complete) |

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:

- `docs/plans/manual-serial-and-faster-lot-entry.md` — Context, Design proposal, Scope, Affected layers, Implementation order, Critical files and Risks rewritten against the post-refactor tree; a dated re-base note added. The "Decisions confirmed with user" table was not touched.
- `docs/tasks/INDEX.md` — T046 marked Completed and the T037–T046 series marked complete, replacing the note that paused task generation for the feature plan.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Paths resolve | `evidence/T046/paths_resolve.txt` | PASS — 17 paths, 0 MISSING. 15 exist; the 2 that do not are the ones the plan itself marks `*(new)*` |
| 2 | Line anchors resolve | `evidence/T046/line_anchors.txt` | PASS — 23 anchors checked line by line against the real files, 0 wrong |
| 3 | Decisions table untouched | `evidence/T046/decisions_untouched.txt` | PASS — byte-identical, 18 rows (see the note on method below) |
| 4 | Re-base note present | `evidence/T046/rebase_note.txt` | PASS — dated 2026-08-08, names T037–T045 |
| 5 | Stale references | `evidence/T046/stale_refs.txt` | Reported, not silently passed — see below |

### DoD 2 is met in intent, not by its literal grep

DoD 2 asks that no reference to `serial-chip`, `clearScannedSerial`,
`lotSuggestOpen` or `StockDetailPage.jsx:476` remains. Two of those four are
gone as required:

- `lotSuggestOpen` — absent from the plan *and* from the codebase; T040 replaced the hand-rolled dropdown with `Combobox`.
- `StockDetailPage.jsx:476` — no longer used as a live reference. It survives once, inside the re-base note, in the sentence that records where the expander rule *used to* live.

The other two remain deliberately, because **they still exist in the code** —
`clearScannedSerial` at `AddLotForm.jsx:128` and `data-testid="serial-chip"` at
`AddLotForm.jsx:245`. The task's own Context frames them as things that "no
longer exist", but T038 moved them rather than deleting them; deleting them is
this feature's work. A plan that may not name what it deletes cannot describe
its own job, and the test rows in *Critical files* cite the testid precisely so
whoever rewrites those specs can find them. Every occurrence now carries its
current location.

If the literal grep is the contract rather than the intent, the fix is to
rephrase those five lines into prose ("the read-only chip", "the clear-serial
handler") — say the word and it is a five-minute change. I did not do it
unasked because it makes the plan measurably harder to act on.

### DoD 3 could not be verified the way it specifies

`docs/plans/` is in `.gitignore` (line 231), so `git diff` on the plan returns
nothing — the file is untracked and there is no committed version to diff
against. The evidence command in the task cannot produce a meaningful result.

Verified instead by capturing the section verbatim from the file as read before
any edit and comparing byte-for-byte with the current one: identical, 18 rows.
The edits were made with targeted replacements in the sections either side of
the table, never across it.

One thing the table does carry is a stale parenthetical: the duplicate-serial
row cites `StockDetailPage.jsx:155` for the scan-only check, which now lives at
`AddLotForm.jsx:120`. Step 2 says the table stays as it is, so it was left
alone and the correction is recorded in the re-base note and in *Critical
files*. **No decision was made impossible by the refactor** — every row still
describes achievable behaviour.

### What the refactor already paid for (Step 3)

**The disclosure rule: share the rule, not the markup — the original judgement
holds.** `AddLotForm` and `StockFormPage`'s batch rows are different shapes
doing different jobs. `AddLotForm` is one vertical form for one lot, owning a
scanner, suggestions and a submit contract that fires a mutation. A batch row is
one compact horizontal `<li>` among N, holding no mutation at all — the rows are
descriptors collected in state and submitted with the stock in a single
`Promise.allSettled`. Serving both would mean adding a mutation-less mode, a
multi-instance mode and a second layout to a component whose value is owning
exactly one flow. What the extraction *does* buy is somewhere for the rule to
live: the visibility state machine becomes a helper next to `AddLotForm`,
imported by both, instead of the same `useState` logic written twice in two
pages.

**Already in place**, and removed from the feature's work:

- The keyboard-accessible dropdown — `Combobox` (T040), which also supplies the `onSelect` channel the expiry inheritance now hangs on, so "picked" versus "typed" is a prop rather than a heuristic.
- The serial in the consumption modals — T042.
- "Guardar y añadir otro" shrank from a flag threaded through `submitLot` and `pendingReconcile` to `resetForm()` without collapsing, entirely inside `AddLotForm`, because of T038's promise-based submit contract.

Partially in place, so still work: the duplicate-serial check exists but fires
only on a successful scan (`AddLotForm.jsx:120`); deriving it from the field
value is what remains.

### DoD 6

`/dev-2-tasks` is user-invoked, so it was not run from here. Its precondition —
that no reference resolves to a moved file — is what evidence 1 and 2 verify:
17 paths and 23 line anchors, all checked against the real tree.
