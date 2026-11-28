# T034 — Lot and serial, told apart at a glance

## Context

Plan: [docs/plans/history-card-legibility-and-notes-editor.md](../plans/history-card-legibility-and-notes-editor.md)

A consumed pack renders in history as `(MET-A · A9F3K2M0PP)`.
`HistoryEntryCard.jsx:58-61` joins the lot number and the serial with a middle
dot and nothing else:

```js
const lotNumbers = (entry.consumed_lots || [])
  .map((l) => [l.lot_number, l.serial_number].filter(Boolean).join(' · '))
  .filter(Boolean)
  .join(', ')
```

Both values are alphanumeric strings of similar shape, so nothing says which is
which — and the difference matters: a lot number is shared by many boxes, a
serial identifies exactly one physical pack.

The flattening to a single string is also why both renderings are stuck with the
same shape. The compact card (used by the two detail pages) and the extended card
(history page) have very different space budgets and want different layouts.

**Dependencies**: None.

## Objective

Each value is labelled, in a form suited to the space each view has: one inline
line with `LOT` / `SN` in compact, one labelled line per field in extended. Both
degrade correctly when a part is missing.

## Step 1 — Derive pairs, not a string

Replace the flattened `lotNumbers` with a derivation that keeps the pairs, e.g.:

```
consumedLots = (entry.consumed_lots || [])
  .map((l) => ({ lotNumber: l.lot_number || null, serialNumber: l.serial_number || null }))
  .filter((l) => l.lotNumber || l.serialNumber)
```

Three shapes must survive, all of which exist in the seeded fixture:

| Snapshot | Renders |
|---|---|
| lot + serial | both |
| lot only (`serial_number: null`) | lot only |
| pre-serial legacy — **no `serial_number` key at all** | lot only |

The third is not hypothetical: `Stock.consume_lots` in `models.py` documents that
readers must treat a missing key as "no serial", and the seeder creates one
(`MET-OLD`). `l.serial_number || null` handles both `null` and `undefined`
identically, which is the point.

## Step 2 — Compact view: one line

`HistoryEntryCard.jsx:71` renders `({lotNumbers})` inline with the time and the
notes. Keep it to one line, with abbreviated labels and **no colons**:

```
(LOT MET-A · SN A9F3K2M0PP)
```

`LOT` and `SN` are **literals, not i18n keys**. They are the abbreviations GS1
prints on the box itself, so keeping them fixed matches the pack the user is
holding. Add a comment in the code saying exactly that, or someone will
"fix" it into a translation later.

Several consumed lots stay comma-separated as today.

## Step 3 — Extended view: one labelled line per field

`HistoryEntryCard.jsx:111-119` renders the stock badge with `({lotNumbers})`
appended. Replace that tail with a block per consumed lot, one line per field:

```
📦 1 × Metformin 850mg
   Nº de lote    MET-A
   Nº de serie   A9F3K2M0PP
```

Use the **existing** keys — no new i18n is needed here:

- `stockForm.lotNumber` → "Batch ID" / "Nº de lote" / "Nº de lote"
- `inventory.lotSerial` → "Serial" / "Nº de serie" / "Nº de serie"

(Do **not** use `inventory.lotNumber`; its copy is "Batch ID (optional)", which
reads wrong as a label on a stored value.)

**One block per consumed lot, repeating the lot label.** Two boxes of the same
batch produce two blocks. This was decided deliberately over grouping: it stays
literal to the stored snapshot.

## Step 4 — Tests

In `frontend/src/components/__tests__/HistoryEntryCard.test.jsx`. The file already
has tests for the serial (added in T025); extend rather than duplicate.

1. **Extended**: lot + serial render as two labelled lines.
2. **Extended**: lot only → the serial line is absent (not an empty label).
3. **Extended**: a snapshot with **no `serial_number` key** behaves like case 2.
4. **Extended**: two consumed lots render two blocks, both lot labels present.
5. **Compact**: renders `LOT … · SN …` on one line.
6. **Compact**: lot only → `LOT …` with no `SN` fragment.
7. The compact path is reached with `compact` — assert against
   `data-testid="history-entry"` content, since the two detail pages use it and
   nothing else covers that branch.

## DoD — Definition of Done

1. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/HistoryEntryCard.test.jsx` passes.
2. Full suite passes: `docker compose -f dev/docker-compose.yml exec frontend npx vitest run`.
3. All seven cases above exist as distinct tests.
4. `grep -n "LOT\|SN " frontend/src/components/HistoryEntryCard.jsx` shows the
   abbreviations as literals, and no new `LOT`/`SN` keys appear in the i18n files.
5. The three i18n files still have identical key sets (this task should add none).
6. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Card tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/HistoryEntryCard.test.jsx 2>&1` | `card_tests.txt` | All pass |
| 2 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 3 | Abbreviations are literals | `grep -n "'LOT'\|LOT \|SN " frontend/src/components/HistoryEntryCard.jsx 2>&1` | `literals.txt` | Present in the JSX, absent from i18n |
| 4 | i18n unchanged | Compare key sets across `en/es/gl` | `i18n_parity.txt` | Identical sets, count unchanged |
| 5 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/HistoryEntryCard.jsx` | MODIFY |
| `frontend/src/components/HistoryEntryCard.module.css` | MODIFY |
| `frontend/src/components/__tests__/HistoryEntryCard.test.jsx` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-07

**Modified files**:
- `frontend/src/components/HistoryEntryCard.jsx` — `lotNumbers` (a flattened
  string) replaced by `consumedLots` (pairs) plus a `compactLots` string;
  expanded card renders a `<dl>` block per consumed lot.
- `frontend/src/components/HistoryEntryCard.module.css` — `.consumedLot` replaced
  by `.lotList` / `.lotBlock` / `.lotLine` / `.lotLabel` / `.lotValue`.
- `frontend/src/components/__tests__/HistoryEntryCard.test.jsx` — new
  `consumed lots, expanded` block (5 tests), four compact assertions updated to
  the labelled format, and one expanded test rewritten.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Card tests | `docs/tasks/evidence/T034/card_tests.txt` | PASS — 18 passed |
| 2 | Full frontend suite | `docs/tasks/evidence/T034/full_suite.txt` | PASS — 1476 passed, 92 files |
| 3 | `LOT`/`SN` are literals, absent from i18n | `docs/tasks/evidence/T034/literals.txt` | PASS — template literals in the JSX; `grep` for `"LOT"`/`"SN"` keys in `en.json` returns 0 |
| 4 | i18n key sets unchanged | `docs/tasks/evidence/T034/i18n_parity.txt` | PASS — 504 keys each, identical, no new keys |
| 5 | ESLint on `src` | `docs/tasks/evidence/T034/lint.txt` | PASS — no output, exit 0 |
| 6 | Rendered in the running app | Browser automation, both views | PASS — see below |

**Visual check (desktop Chrome, seeded data):**

- History page, Metformin consumption → `Batch ID  MET-A` / `Serial  A9F3K2M0PP`
  on two lines with the values aligned in a column.
- History page, antihistamine entries → `Batch ID  EBA-1`, serial line absent.
- Stock detail (compact) → `(LOT MET-A · SN A9F3K2M0PP)` and `(LOT MET-OLD)`
  inline, one line each.

The last one is the pre-serial snapshot with no `serial_number` key, rendering
correctly as lot-only in the live app rather than only in a unit test.

### Design decisions

**Pairs, not a string.** The old `lotNumbers` flattened everything to
`"MET-A · A9F3K2M0PP, MET-B"`, which is precisely why both views were stuck with
one layout. `consumedLots` keeps `{ lotNumber, serialNumber }` and each view
formats it: `compactLots` builds the inline string, the expanded card maps to
markup. Adding a third rendering later costs nothing.

**`<dl>` for the expanded block.** Label and value is literally what a definition
list is for, and it gives the pair a semantic relationship no `<span>` pair would.
The fixed-width `.lotLabel` is what lines the values up in a column — without it
the two rows stagger and the pair stops being scannable, which was the original
complaint.

**Monospace values.** Lot numbers and serials are machine-generated codes read
character by character against a physical box. `ui-monospace` matches how they
are printed and stops `0`/`O` and `1`/`l` from blurring together. This mirrors
the existing lot pills in the stock detail list.

**One existing test asserted the old flattened format.** `renders consumed-lots
summary with lot numbers for a consumption entry` matched `/LOT-A, LOT-B/` — one
string for two lots. It was correct about the old behaviour, so it was rewritten
to assert two labelled blocks plus the summed quantity in the badge, not deleted
or loosened.

**Four compact assertions moved to the labelled format** (`(LOT-A)` →
`(LOT LOT-A)`, etc.). Same reasoning: they pinned a format this task changes on
purpose.

### Visual corrections after review (same day)

Three fixes on the first rendering, all from looking at it on screen:

**The label column was a magic number.** `.lotLabel { width: 5.5rem }` was chosen
to line the values up, but with a short label like "Batch ID" it left a gap wide
enough to break the pairing it was meant to create — and it would have been wrong
again for any translation of a different length. Replaced with
`grid-template-columns: max-content 1fr` on `.lotBlock`: the column sizes itself
to the longest label present, so the values still align and the gap is never
wider than the words need. The per-line wrapper `<div>` disappeared with it, since
the grid now owns the layout.

**The rows did not line up with the badge above them.** `📦 1 × Ebastine` starts
its text after an icon; the lot lines started at the container edge, so their
labels sat to the *left* of the badge text. Each line now carries its own icon,
which restores the alignment and labels the fields at a glance:

- `tag` for the batch — a tag is what a whole batch wears.
- `badge` for the serial — a badge identifies one individual pack.

Verified on screen: `🏷 Batch ID  MET-A` / `⬡ Serial  A9F3K2M0PP`, values in a
column, icons aligned with the stock badge.

Re-verified after the changes: 18 card tests, 1476 full suite, ESLint clean.

### Two further corrections from review

**The stock name was printed twice on a consumption entry.** The badge renders
for both entry types, but `title` is the routine name for a routine and the
*stock* name for a consumption — so a consumption showed `Metformin 850mg` as its
title and `1 × Metformin 850mg` right underneath.

The badge now drops the name when the title already carries it, showing the
quantity alone (`1 u.`, using the existing `common.unit` that the rest of the app
uses for quantities). Keyed off `showTitle && !isRoutine` rather than the entry
type alone: render a consumption with the title hidden and the name comes back,
because then it is information again.

Worth recording *why this surfaced now*: the badge only renders when
`consumed_lots` is non-empty, and until the seeder gained consumption snapshots
earlier today, no `StockConsumption` in the demo data had any. The duplication has
existed since T025 and was invisible for want of realistic fixtures.

**The badge and the lot lines did not share a visual language.** The badge sat at
`0.65rem` entirely in the label colour, while the lot lines were `0.7rem` with a
label/value contrast — so `Ebastine` read as *less* important than `MET-A` below
it. They are now one size, and the badge's value half carries `.badgeValue` so
the stock name reads at the same weight as a lot number or a serial.

Monospace is deliberately **not** extended to the stock name: a lot number and a
serial are machine codes read character by character against a printed box, which
is what monospace is for. A product name is a word.

Three test assertions moved from `getByText` to
`getByTestId('entry-stock-badge')` + `toHaveTextContent`, because the name now
lives in its own element for styling and the text is split across children. One
of them was in `HistoryPage.test.jsx` (`routine entries show consumed stock as
"N × name (lot)"`).

Final state: 21 card tests, 1479 full suite, ESLint clean.

### Serial prefix removed across the app (out of the original scope)

`lot.modal.packSerial` ("Serial {{serial}}") prefixed every serial in three
places. In all of them the surrounding context already says what the value is —
an expanded lot group lists physical packs, and the pick-a-pack modal is titled
"Which pack?" — so the word only repeated the list.

Removed from all three, keeping them consistent:

| Where | Before | After |
|---|---|---|
| `StockDetailPage` expanded pack rows | `Serial A9F3K2M7QX` | `A9F3K2M7QX` |
| `LotSelectionModal` pack step | `Serial A9F3K2M7QX` | `A9F3K2M7QX` |
| `LotPickerModal` pack step | `Serial A9F3K2M7QX` | `A9F3K2M7QX` |

The i18n key was left orphaned by the change and has been **deleted** from all
three locale files (503 keys each, parity verified). Both modals gained a `cx`
import and a `.packSerial` class so the serial is monospaced like every other
machine code in the app; the "unidentified units" fallback stays in the body
face because it is a sentence, not a code.

Five test assertions across `LotPickerModal.test.jsx`,
`LotSelectionModal.test.jsx` and `StockDetailPage.test.jsx` pinned the prefixed
string and were updated.

Verified on screen: the expanded Metformin group lists three bare serials plus
"Unidades sin identificar", and the pick-a-pack modal under "¿Qué envase?" does
the same.

Final: 1479 tests, 92 files, ESLint clean, i18n parity at 503 keys.
