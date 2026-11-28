# History card: readable lot/serial, and a notes editor that behaves

## Context

Three problems, all found by using the history screen after the seeded fixtures
finally gave it serialised data to render (see
[gtin-and-default-lot-quantity.md](gtin-and-default-lot-quantity.md) and
[scan-lot-from-datamatrix.md](scan-lot-from-datamatrix.md)).

**1. Two opaque codes, no way to tell them apart.** A consumed pack renders as
`(MET-A · A9F3K2M0PP)` — `HistoryEntryCard.jsx:58-61` joins lot number and serial
with a middle dot and nothing else. Both are alphanumeric strings of similar
shape. Nothing says which is the batch and which is the pack's serial, and the
distinction matters: a batch is shared by many boxes, a serial identifies exactly
one.

**2. The comment sits too far from the text above it.** Three separate rules
stack up to ~0.9rem of vertical space between the metadata line and the note:
`.entryHeader` padding-bottom `0.5rem`, `.notesRow` padding-bottom `0.5rem`, and
`.notesView` padding `0.4rem 0.5rem`. The last one is not decoration — it is the
click target of the invisible button that opens the editor.

**3. The notes editor saves on blur, which reads as "discard".** Opening the
editor shows a bare input with no save affordance (`HistoryEntryCard.jsx:150-160`).
Clicking away calls `onSave`. Every convention says a form with no buttons
discards on click-away, so the current behaviour does the opposite of what the
interface promises. There is also no obvious way to *finish* — only Enter, which
is not signposted.

The edit affordance for an existing note is a pencil in the card header, far from
the note it edits, plus the note text itself being secretly clickable. Neither is
discoverable: the user who reported this did not find either.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Compact view (detail pages) | One line, abbreviated labels, no colons: `LOT MET-A · SN A9F3K2M0PP` |
| Extended view (history page) | One line per field, full localised labels: `Nº de lote` / `Nº de serie` |
| `LOT` / `SN` translation | **Not translated.** They are the abbreviations GS1 prints on the box itself, so keeping them fixed matches the pack in the user's hand. Only the long labels are localised |
| Multiple consumed lots | **One block per consumed lot**, repeating the lot label. Literal to the stored snapshot rather than grouped — an entry that took two boxes of one batch shows two blocks |
| Clickable note text | **Removed.** Creating and editing both happen through a button, so the text is plain text again and loses its touch-target padding |
| Save affordance | A small icon button to the right of the input |
| Click outside | Opens a **discard confirmation**, but **only when the text differs from the original**. Clicking away without typing just closes |
| Escape | **Same rule as click-outside.** Escape is easier to hit by accident than a click away; protecting one and not the other would be theatre |
| Edit button position | Header when there is no note (`notebook-pen`, "add note"); **beside the note** when there is one (`pencil`, "edit note") |

## Design proposal

### Lot and serial, two renderings of one fact

`lotNumbers` (`HistoryEntryCard.jsx:58-61`) currently flattens everything to a
single string, which is why both views are stuck with the same shape. Replace it
with a small derivation that returns the *pairs* — `[{ lotNumber, serialNumber }]`
— and let each view decide its own layout:

- **Compact** joins each pair inline: `LOT MET-A · SN A9F3K2M0PP`, entries
  separated as today. `LOT` and `SN` are literals, not i18n keys.
- **Extended** renders a two-line block per consumed lot, label and value, using
  the existing keys `stockForm.lotNumber` and `inventory.lotSerial`. No new i18n
  keys are needed for this half of the feature.

Either part can be missing and must degrade: a lot with no serial shows only its
line, and a pre-serial snapshot (no `serial_number` key at all — see
`Stock.consume_lots` in `models.py`) behaves identically to `serial_number: null`.

### The notes row loses its double life

Today the row is a button when editable and a span otherwise. With the click
target gone it is always plain text, and the padding that existed to make it
tappable goes with it. Vertical spacing ends up governed by `.notesRow` alone.

### The editor becomes explicit

The input gains a save button on its right. Its value becomes controlled (or
ref-read) rather than the current uncontrolled `defaultValue`, since a button
needs to read what was typed at click time.

Three exits, all deliberate:

| Action | Behaviour |
|---|---|
| Save button, or Enter | Saves and closes |
| Escape, or click outside — text unchanged | Closes, no prompt |
| Escape, or click outside — text changed | `ConfirmModal`: discard or keep editing |

"Dirty" is a comparison against `entry.notes || ''`. The existing `ConfirmModal`
is reused; no new modal component.

### Where the edit button lives

Not a button that moves — two states that look different:

- **No note**: no notes row exists, so the `notebook-pen` stays in the header
  where it is today, labelled "add note".
- **Note exists**: the row exists, and a `pencil` sits at its right, labelled
  "edit note". The header button is not rendered.

Rejected: always rendering the notes row so the pencil has a fixed home. That
would add an empty row to every card in the list, and most entries have no note.
`HistoryEntryCard.jsx:100-102` states the header keeps a constant height "to keep
the list rhythm consistent"; a permanent empty row is exactly what that comment
is guarding against.

## Scope

### What is included

- Lot/serial pairs derived once, rendered per view (compact inline, extended
  two-line blocks per consumed lot).
- `LOT` / `SN` literals in compact; existing `stockForm.lotNumber` /
  `inventory.lotSerial` keys in extended.
- Removal of the clickable note text and its touch padding; spacing rework.
- Save icon button in the editor; controlled input value.
- Discard confirmation on click-outside and Escape, only when dirty.
- Edit button relocated beside the note when one exists; `pencil` icon there,
  `notebook-pen` for the add case in the header.
- Rewritten tests for every behaviour that genuinely changed.
- New i18n keys only for what the discard confirmation needs.

### What is NOT included

- Any change to what the backend stores or serialises. `consumed_lots` snapshots
  are read exactly as they are.
- Multi-line notes, rich text, or a textarea. The input stays single-line.
- Grouping repeated lots (explicitly decided against — one block per consumed lot).
- Changes to the compact card's other content (time, quantity, author chip).
- Touching `LotSelectionModal` / `LotPickerModal`, which have their own
  lot-and-serial vocabulary.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | None |
| Frontend (React/Vite) | `HistoryEntryCard` markup and CSS, `HistoryPage` editor wiring, i18n, tests |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | None |

## Implementation order

1. **Lot/serial rendering** — derivation + both views + tests. Self-contained and
   visible immediately; no interaction with the editor work.
2. **Notes row cleanup** — remove the clickable text and rebalance the spacing.
   Must land before the editor work, which changes the same markup.
3. **Editor: save button and controlled value** — the explicit exit, without
   touching the discard rules yet.
4. **Discard confirmation** — dirty check, click-outside and Escape, `ConfirmModal`.
5. **Edit button relocation** — header vs inline, per state.
6. **Test rewrite and i18n** — see the risk note below.

Steps 1–2 and 3–5 are independent enough to be separate tasks.

## Critical files

| File | Changes |
|------|---------|
| `frontend/src/components/HistoryEntryCard.jsx` | Lot/serial derivation, both view layouts, notes row, save button, edit-button placement |
| `frontend/src/components/HistoryEntryCard.module.css` | `.notesView` padding removal, `.notesRow` spacing, new lot/serial block and editor-row styles |
| `frontend/src/pages/HistoryPage.jsx` | Discard confirmation state and `ConfirmModal` wiring |
| `frontend/src/components/__tests__/HistoryEntryCard.test.jsx` | 13 tests today; the notes ones change |
| `frontend/src/pages/__tests__/HistoryPage.test.jsx` | 39 tests today; five assert blur-saves |
| `frontend/src/i18n/{en,es,gl}.json` | Discard-confirmation copy only |

## Risks and considerations

- **Five tests currently assert that blur saves**, and they are correct about
  today's behaviour: `HistoryPage.test.jsx` lines 346 (`edit notes on routine
  entry via click and blur`), 407, 467 (`cancels note editing on Escape key`),
  482 and 510. Plus `HistoryEntryCard.test.jsx:124` (`exposes an editable notes
  view and calls onStartEdit when clicked`), which pins the clickable text this
  plan removes. They must be **rewritten to the new contract**, not loosened — a
  test that stops asserting anything is worse than a test that fails.
- **The compact view is used by two detail pages** (`StockDetailPage.jsx:689`,
  `RoutineDetailPage.jsx:471`) and is **not editable** there — neither passes
  `onStartEdit`. All editor work therefore affects `HistoryPage` only, which
  limits the blast radius but also means the compact path needs its own
  lot/serial test.
- **Line length in compact.** `LOT MET-A · SN A9F3K2M0PP` sits inline with the
  time and the note in a card that is already dense on a phone. Worth checking on
  a real device before calling it done; the fallback is labelling the serial only.
- **`ConfirmModal` uses danger styling** (`shared.btnConfirmDanger`). Discarding
  a comment is genuinely destructive, so that is appropriate here — unlike
  `StockValuesConfirmModal`, where it was deliberately avoided.
- **The dirty check compares against `entry.notes || ''`.** An entry whose note
  is `null` and an editor left empty must count as *clean*, or every accidental
  open would prompt.
- **`--c-accent` and `--c-radius-md` do not exist** as CSS tokens (MEMORY.md).
- **Coverage gate**: `vitest run --coverage` fails on a global 95% threshold
  independently of this work (~93.45% on branches). Judge by the per-file table.

## Open design decisions

None. Ready for task breakdown.
