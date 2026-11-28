# T035 — The note at rest: plain text, pencil beside it

## Context

Plan: [docs/plans/history-card-legibility-and-notes-editor.md](../plans/history-card-legibility-and-notes-editor.md)

Two problems share one cause.

**The comment sits too far from the text above it.** Three rules stack to ~0.9rem
of vertical space: `.entryHeader` padding-bottom `0.5rem`, `.notesRow`
padding-bottom `0.5rem`, and `.notesView` padding `0.4rem 0.5rem`. The last is not
decoration — it is the touch target of an invisible button, because the note text
doubles as a way to open the editor (`HistoryEntryCard.jsx:161-164`).

**The edit affordance is not discoverable.** For an existing note there are two
ways in, and the user who reported this found neither: a `notebook-pen` in the
card header, far from the note it edits, and the secretly-clickable text.

Removing the clickable text solves both: the padding loses its reason to exist,
and the action gets a single, visible home next to the thing it acts on.

**Dependencies**: None.

## Objective

A note at rest is plain text with no hidden interactivity, sitting close to the
line above it, with a visible pencil beside it. Creating a note still starts from
the header button.

## Step 1 — Plain text, no hidden button

In `HistoryEntryCard.jsx`, the notes row currently branches three ways: input
when editing, `<button class="notesView notesViewEditable">` when editable, plain
`<span class="notesView">` otherwise.

Drop the middle branch. When not editing, the note is always a plain element.
`notesViewEditable` and its `:hover` rule disappear from the CSS.

## Step 2 — Spacing

With the click target gone, `.notesView`'s `padding: 0.4rem 0.5rem` has no
purpose. Remove it and let `.notesRow` alone govern the gap.

Target: the note reads as belonging to the card above it, not as a detached
block. Judge by eye against the current screenshot, then keep whatever values
achieve it — do not simply copy numbers from this file.

## Step 3 — The pencil moves to the note

Two states, rendered differently:

| State | Where | Icon | Label |
|---|---|---|---|
| No note | Card header, as today | `notebook-pen` | `history.addNote` |
| Note exists | Right of the note, inside the notes row | `pencil` | `history.editNotes` |

When a note exists the **header button is not rendered** — there is exactly one
edit affordance on screen at a time.

Both i18n keys already exist. Both icons exist in `assets/icons.svg`.

Rejected, and worth not re-litigating: always rendering the notes row so the
pencil has a fixed position. That adds an empty row to every card, and most
entries have no note. `HistoryEntryCard.jsx:100-102` states the header keeps a
constant height "to keep the list rhythm consistent" — a permanent empty row is
what that comment guards against.

## Step 4 — Tests

In `frontend/src/components/__tests__/HistoryEntryCard.test.jsx`:

1. A note at rest is **not a button** and clicking it does **not** call
   `onStartEdit`. (This replaces `exposes an editable notes view and calls
   onStartEdit when clicked` at line 124, which asserted the behaviour being
   removed. Rewrite it — do not delete it and leave the case uncovered.)
2. With a note and editable callbacks: a pencil button renders **inside the notes
   row**, and clicking it calls `onStartEdit`.
3. With a note: the header add-note button is **absent**.
4. Without a note: the header button is present and labelled "Add note"; there is
   no notes row.
5. Read-only (no `onStartEdit`/`onSave`): the note renders, and **no** edit button
   appears anywhere.

Give the pencil a stable `data-testid` so T036 can drive it.

## DoD — Definition of Done

1. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/HistoryEntryCard.test.jsx` passes.
2. Full suite passes: `docker compose -f dev/docker-compose.yml exec frontend npx vitest run`.
3. `grep -n "notesViewEditable" frontend/src/` returns nothing — the class is gone
   from both the JSX and the CSS.
4. Test 1 exists and asserts the note is not clickable; the old test asserting the
   opposite is gone.
5. Exactly one edit affordance renders per state (tests 2–4).
6. No new i18n keys; the three files keep identical key sets.
7. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Card tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/HistoryEntryCard.test.jsx 2>&1` | `card_tests.txt` | All pass |
| 2 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 3 | Clickable text removed | `grep -rn "notesViewEditable" frontend/src 2>&1` | `removed.txt` | No matches |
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
- `frontend/src/components/HistoryEntryCard.jsx` — the note is plain text again;
  the header button now renders only when there is no note; a pencil sits inside
  the notes row when there is one; a `notebook-pen` icon marks the note.
- `frontend/src/components/HistoryEntryCard.module.css` — `notesViewEditable`
  removed, `.notesView` stripped of its touch-target padding, `.notesRow` turned
  into a centred flex row, `.notesIcon` / `.notesEdit` added.
- `frontend/src/components/__tests__/HistoryEntryCard.test.jsx` — the test that
  asserted the clickable text was rewritten to assert the opposite, plus four
  new ones for the two states.
- `frontend/src/pages/__tests__/HistoryPage.test.jsx` — five tests opened the
  editor by clicking the note text; they now click the pencil.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Card tests | `docs/tasks/evidence/T035/card_tests.txt` | PASS — 25 passed |
| 2 | Full frontend suite | `docs/tasks/evidence/T035/full_suite.txt` | PASS — 1487 passed, 92 files |
| 3 | Clickable text removed | `docs/tasks/evidence/T035/removed.txt` | PASS — `grep -rn "notesViewEditable" frontend/src` returns nothing |
| 4 | i18n unchanged | `docs/tasks/evidence/T035/i18n_parity.txt` | PASS — 503 keys each, identical, none added |
| 5 | ESLint on `src` | `docs/tasks/evidence/T035/lint.txt` | PASS — no output, exit 0 |
| 6 | Rendered in the running app | Browser automation | PASS — note flush with the lot lines, icon before it, pencil beside it |

### Design decisions

**The padding was a touch target, not decoration.** `.notesView` carried
`0.4rem 0.5rem` purely to make the invisible button tappable, which is why the
note sat half a rem right of everything else in the card. Removing the button
removed the reason, and the note now starts flush at the card's `0.75rem`
gutter, aligned with the title and the lot lines.

**The note icon was added on the user's request.** They asked for an emoji; it
is a `notebook-pen` SVG instead, matching the `tag` and `badge` icons T034 put
on the lot lines and the icon the add-note button already used. An emoji would
have been the only one in a card that had just been unified on the icon set.

**One edit affordance at a time.** With a note, the pencil is in the notes row
and the header button is not rendered; without one, the header button is the
only control. Not a button that moves — the two states look completely
different, since without a note there is no notes row at all.

**The notes row is centred, not top-aligned.** First attempt used
`align-items: flex-start`, which left the 32px button hanging below a
single-line note instead of sharing its band. Caught by looking at it, not by a
test — alignment is not something a unit test can see.

**Five `HistoryPage` tests opened the editor by clicking the note.** That is the
behaviour this task removes, so they were migrated to the pencil. Their
assertions about *saving* are untouched and still pass — T036 is what changes
those.
