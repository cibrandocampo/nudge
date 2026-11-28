# T036 — The note while editing: save explicitly, discard on purpose

## Context

Plan: [docs/plans/history-card-legibility-and-notes-editor.md](../plans/history-card-legibility-and-notes-editor.md)

Opening the notes editor shows a bare input with no save affordance
(`HistoryEntryCard.jsx:150-160`), and clicking away **saves**:

```js
onBlur={(ev) => onSave(ev.target.value)}
```

That is backwards. A form with no buttons discards on click-away by every
convention there is, so the interface promises one thing and does the opposite.
There is also no signposted way to finish — only Enter, which nothing advertises.

**Dependencies**: T035 (rewrites the same notes row; land it first).

## Objective

Three deliberate exits: save, discard-without-changes, and discard-with-changes
behind a confirmation. Nothing is saved or lost by accident.

## Step 1 — A save button, and a value you can read

Add a small icon button (`check`) to the right of the input, inside the notes row.

The input is currently uncontrolled (`defaultValue`), which is why only `blur`
and `keydown` could reach the text. A button needs the value at click time, so
make it controlled with local state (or read it from a ref — either is fine,
controlled is simpler to test).

Save closes the editor via the existing `onSave(value)` contract. `HistoryPage`
is **not** modified: it already owns the mutation and clears `editingNote`.

## Step 2 — Exits

| Action | Text unchanged | Text changed |
|---|---|---|
| Save button, or Enter | saves, closes | saves, closes |
| Escape | closes, no prompt | **confirmation** |
| Click outside | closes, no prompt | **confirmation** |

"Changed" means the current value differs from `entry.notes || ''`. An entry whose
note is `null` with an empty editor counts as **unchanged** — otherwise every
accidental open would prompt.

Escape follows the same rule as click-outside deliberately: Escape is easier to
hit by accident, so protecting only the click would be theatre.

`onBlur` no longer saves. Note that a click on the **save button itself** blurs
the input first — make sure that path saves rather than prompting to discard.
This is the single most likely bug in this task.

## Step 3 — The confirmation

Reuse `ConfirmModal` (`message`, `onConfirm`, `onCancel`, `confirmLabel`).
Render it **from `HistoryEntryCard`**, not from the page: the card owns the
input value, so it is the only component that knows whether anything changed.
Lifting the live value to the page just to render a modal would be worse.

- Confirm → discard: call `onCancelEdit()`, editor closes, text is lost.
- Cancel → keep editing: the modal closes and the editor stays open with the
  text intact.

Danger styling **is** appropriate here (unlike `StockValuesConfirmModal`):
discarding a written comment destroys work.

New i18n keys in all three files (`en`, `es`, `gl`) for the message and the
confirm label. Check for a reusable `common.*` key before adding new ones.

For click-outside, the project already has `useClickOutside`
(`hooks/useClickOutside.js`) — used by `StockDetailPage` for the lot-suggestion
dropdown. Reuse it rather than wiring a bare document listener.

## Step 4 — Tests

In `frontend/src/components/__tests__/HistoryEntryCard.test.jsx`:

1. Save button fires `onSave` with the typed text and does not prompt.
2. Enter still saves (keep the existing test at line 137 passing).
3. Escape with **no** changes → `onCancelEdit`, no modal.
4. Escape **with** changes → modal appears, `onCancelEdit` **not** called yet.
5. Confirming the modal → `onCancelEdit` fires.
6. Cancelling the modal → editor still open, text preserved, `onCancelEdit` never
   called.
7. Click outside with changes → modal (same contract as Escape).
8. Blur alone never calls `onSave` — the regression this task exists for.
9. Clicking the save button after typing saves; it must not be mistaken for a
   click-outside discard.

Then rewrite the tests in `frontend/src/pages/__tests__/HistoryPage.test.jsx`
that assert the old contract. They are correct about today's behaviour, so they
must state the new one — **not** be loosened or deleted:

- line 346 `edit notes on routine entry via click and blur`
- line 407 `edit notes on consumption entry`
- line 467 `cancels note editing on Escape key`
- line 482 `queues the note edit offline when the PATCH hits a network error`
- line 510 (blur inside another test)

Each currently ends with `input.blur()` expecting a save. They should drive the
save button instead. The offline-queue test matters most: it asserts the mutation
still queues, which is orthogonal to how saving is triggered — keep that
assertion, change only the trigger.

## DoD — Definition of Done

1. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/HistoryEntryCard.test.jsx` passes.
2. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/HistoryPage.test.jsx` passes.
3. Full suite passes: `docker compose -f dev/docker-compose.yml exec frontend npx vitest run`.
4. `grep -n "onBlur" frontend/src/components/HistoryEntryCard.jsx` shows no save
   on blur.
5. Test 8 exists: blur alone never saves.
6. Test 9 exists: the save button works even though clicking it blurs the input.
7. All five `HistoryPage` tests listed above still assert a successful save (or
   queue) — verified by reading them, not just by the suite being green.
8. The three i18n files have identical key sets, including the new ones.
9. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Card tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/HistoryEntryCard.test.jsx 2>&1` | `card_tests.txt` | All pass |
| 2 | History page tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/HistoryPage.test.jsx 2>&1` | `page_tests.txt` | All pass |
| 3 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 4 | Blur no longer saves | `grep -n "onBlur" frontend/src/components/HistoryEntryCard.jsx 2>&1` | `no_blur_save.txt` | No `onSave` in an `onBlur` handler |
| 5 | i18n parity | Compare key sets across `en/es/gl` | `i18n_parity.txt` | Identical sets |
| 6 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/HistoryEntryCard.jsx` | MODIFY |
| `frontend/src/components/HistoryEntryCard.module.css` | MODIFY |
| `frontend/src/components/__tests__/HistoryEntryCard.test.jsx` | MODIFY |
| `frontend/src/pages/__tests__/HistoryPage.test.jsx` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-07

**Modified files**:
- `frontend/src/components/HistoryEntryCard.jsx` — the input is controlled by a
  local `draft`, a `check` save button sits beside it inside a wrapper the
  click-outside guard covers, `onBlur` is gone entirely, and Escape /
  click-outside route through `requestClose()` which prompts only when the draft
  differs from `entry.notes || ''`. The `ConfirmModal` renders from the card.
- `frontend/src/components/HistoryEntryCard.module.css` — `.notesEditor` flex row
  so the input and the save button move together.
- `frontend/src/components/__tests__/HistoryEntryCard.test.jsx` — nine new tests
  covering the exit matrix (33 in the file).
- `frontend/src/pages/__tests__/HistoryPage.test.jsx` — the four remaining
  `input.blur()` saves now click the save button; the first test was renamed from
  `edit notes on routine entry via click and blur` to
  `edits a routine entry note and saves it from the button`.
- `frontend/src/i18n/{en,es,gl}.json` — `common.save`,
  `history.discardNoteConfirm`, `history.discardNote`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Card tests | `docs/tasks/evidence/T036/card_tests.txt` | PASS — 33 passed |
| 2 | History page tests | `docs/tasks/evidence/T036/page_tests.txt` | PASS — 39 passed |
| 3 | Full frontend suite | `docs/tasks/evidence/T036/full_suite.txt` | PASS — 1495 passed, 92 files |
| 4 | Blur no longer saves | `docs/tasks/evidence/T036/no_blur_save.txt` | PASS — the only `onBlur` in the component is the word inside a comment; the tests reference it nowhere |
| 5 | i18n parity | `docs/tasks/evidence/T036/i18n_parity.txt` | PASS — 506 keys each, identical sets, all three new keys in all three files |
| 6 | ESLint on `src` | `docs/tasks/evidence/T036/lint.txt` | PASS — no output, exit 0 |
| 7 | The five `HistoryPage` tests still assert a save/queue | Read, not just green | PASS — see below |
| 8 | Exercised in the running app | Browser automation | PASS — see below |

**DoD 7, by reading.** `grep -n` on `HistoryPage.test.jsx` shows every migrated
test reaching `await user.click(screen.getByTestId('save-note'))`:
lines 377 (`edits a routine entry note and saves it from the button`), 441
(`edit notes on consumption entry`), 504 and 521 (`queues the note edit offline
when the PATCH hits a network error`). Their assertions were read individually —
the offline test still asserts the mutation is queued, only the trigger changed.
`cancels note editing on Escape key` (line 473) has no save by design: it opens
the editor and presses Escape **without typing**, which is the unchanged-draft
path, so it must close silently and still does.

**DoD 8, in the browser** (`http://localhost:15173/history`, seeded
`Take antihistamine` entry whose note is `morning dose`):

| Step | Observed |
|---|---|
| Pencil → editor | Input pre-filled with `morning dose`, check button beside it |
| Type ` extra`, click outside | `¿Descartar los cambios de esta nota?` with `Cancelar` / `Descartar` (danger) |
| `Cancelar` | Modal closes, editor still open, draft still `morning dose extra` |
| Escape with changes | Same confirmation — not a silent discard |
| `Descartar` | Editor closes, card reads `morning dose` again; nothing persisted |

### Design decisions

**The draft lives in the card, not the page.** `HistoryPage` owns *which* entry
is being edited; the card owns *what is typed*. Lifting the live value to the
page purely so the page could render the modal would have made every keystroke a
page re-render, and the page has no other use for the text.

**Escape prompts too.** The task called for it and it is right: Escape is the
easier of the two exits to hit by accident, so guarding only the click would
protect the safer path and leave the dangerous one open.

**The save button is inside the click-outside ref, not outside it.** This is the
bug the task predicted. Clicking the button blurs the input and registers as a
document click; had the ref wrapped only the input, pressing save would have
asked whether to discard the very text it was about to save. The `.notesEditor`
wrapper exists for that reason and no other.

**No `onBlur` at all, rather than an `onBlur` that discards.** Tabbing out of the
input is not an exit — the editor stays open and the guard handles genuine
click-aways. A discarding `onBlur` would have thrown the draft away when focus
moved to the save button.

**Unchanged means unchanged against `entry.notes || ''`.** Opening the editor on
an entry with no note and closing it immediately must not prompt; `null` and `''`
are the same state to the user, so they are the same string here.
