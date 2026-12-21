# Empty a bottle from its gauge

**Status**: implemented on `feat/empty-from-the-gauge` (T275–T279, 2026-12-21). Deviations: the
E2E rewrite of the emptying test moved into T277 (the button it clicked was removed there); the gauge
is centred in its card (seen on the phone once the button was gone); the cancel-on-`disabled` guard
was not built (only a bottle still being opened offline is disabled, and it cannot start emptying);
the narrow cases where a reopen leaves a reading without the bottle are #269.

## Context

An open bottle (a container stock: eye drops, a cream) shows a fuel-gauge dial (`FuelGauge`) from R
(reserve) to F (full), and beside it a text button, «Empty», that finishes the bottle. On the phone
(2026-12-20) the button read as the bottle's state, not as an action: «why does it always say
Empty?». The gauge explains itself; a word beside it only confuses. The user wants the gauge alone
to do it: move the needle to the bottom and the bottle is finished.

## Decisions confirmed with the user

| Topic | Decision | Why |
|-------|----------|-----|
| The «Empty» button | Removed. No text replaces it. | The gauge is self-explanatory: that is its point. |
| How to empty | The reserve (yellow) segment has two stops: its centre is *reserve* (level 0, as today) and its very bottom is *empty*. | The reserve already sits at the bottom of the dial; empty is just below it. |
| A slip of the finger | Releasing on *empty* does not finish at once: for **2 seconds** the reserve segment turns red and pulses (fade in / fade out). Moving the needle up in that time cancels, nothing is sent. | A finger that slips past reserve must not throw a bottle away. |
| After the 2 s | The bottle is finished, leaves the list, and a toast offers **Undo** (5 s). | A second safety net, the pattern of consumptions and openings. |
| «Open another?» dialog | Removed. The card's «Open a bottle» button stays. | It would cover the Undo toast; the button already offers the same. |
| Offline | Emptying keeps queueing as today. Its toast has no Undo (no server answer yet); the queued entry can be discarded from the pending panel. | Same rule as consuming offline. |

## Design

### The dial

```
        ½
   ¼         ¾
 R ●           F       R = reserve stop: centre of the yellow segment (new place)
 ▼                     ▼ = empty stop: the bottom end of the yellow segment
```

- Stops, left to right: **empty**, reserve, ¼, ½, ¾, full. *Empty* is not a level: the API keeps
  0–4 and *empty* maps to the existing «finish» action.
- The reserve stop moves from the dial's end to the centre of the yellow segment (`180° − STEP/4`);
  the empty stop takes the end (`180°`). The read-only small dial (inventory rows) draws reserve at
  the same new place, for consistency.
- No new label: R, ¼, ½, ¾, F stay as they are.
- Dragging onto *empty* turns the reserve segment red (the danger colour) with one vibration, so
  the finger feels the edge before letting go.
- Released on *empty*: the gauge enters an *emptying* state, the red segment pulses (opacity fade,
  `prefers-reduced-motion` → steady red), a 2 s timer runs. Dragging or a key moves the needle away
  → the timer is cleared and the needle stays where it was left (a level change is reported as
  usual if it differs). The timer ends → `onEmpty()`. Leaving the page (unmount) clears the timer:
  nothing is finished.
- Keyboard and screen readers (`role="slider"`): the value range gains one step below reserve, with
  the accessible value text «Empty» / «Vacío» / «Baleiro» (not shown on screen). ArrowLeft/Down from
  reserve → emptying; ArrowRight/Up during the 2 s → back to reserve. Home goes to reserve, never
  to empty (a bottle is not finished by a jump key).
- `FuelGauge` gets an optional `onEmpty` prop; without it (a stock that is not a bottle, the small
  dial) there is no empty stop.

### The bottle list (`OpenContainers`)

- The «Empty» button, `finish()`'s dialog flow and the «Open another?» `ModalFrame` go, with their
  i18n keys (`container.empty`, `container.emptyNamed`, `container.askAnotherTitle`,
  `container.askAnotherBody`, `container.notYet`, `container.openToday`) in en/es/gl.
- `onEmpty` calls `useEmptyContainer` (unchanged: optimistic removal, queueable). Online, the
  success toast «{{name}}: bottle finished» carries **Undo**; queued (`__queued`), an info toast
  without it, like `container.openedQueued`.

### Undo: reopen a finished bottle (backend)

- New action `POST /api/stock/{id}/containers/{cid}/reopen/`: sets `finished_at` back to null.
  Same access as the other container actions (owner and guests of a shared stock). Idempotent: a
  bottle that is open answers the stock as it is. 404 for a bottle of another stock.
- The run-out estimate reads `LevelReading`s and adds up every drop between consecutive readings.
  Finishing a bottle writes a reading (`record_level(user, at)` with `at = finished_at`); left in
  place after an Undo, that drop would count as consumption that never happened. Reopen deletes the
  stock's reading recorded at exactly `finished_at` (the one the finish wrote), then clears
  `finished_at`. No new reading: the level is what it was before the finish.
- Frontend: `useReopenContainer`, queueable like `useUndoConsumeStock` (an undo is part of the
  consumption family that queues, #258; reopen is idempotent, so a replay is harmless). Undo is only
  offered once the finish was answered online, but the connection may drop within the toast's 5 s.
  `onSuccess` stores the returned stock, so the bottle comes back on its level.

## Scope

### Included
- The empty stop, the 2 s red pulse, cancel by moving, Undo toast, reopen endpoint and hook.
- Removing the button and the «Open another?» dialog, and their keys.
- Tests (backend, frontend, E2E), a11y scene, screenshots and docs that show or describe them.

### Not included
- Any change to the levels stored by the API (still 0–4) or to the offline queue.
- Undo for an emptying queued offline (no server answer to undo; the pending panel discards it).

## Affected areas

| Area | Impact |
|------|--------|
| backend/ (Django/DRF) | `reopen_container` action in `StockViewSet` (`views.py`), its tests |
| Celery / Redis | None |
| frontend/ (React, offline queue, Service Worker) | `FuelGauge` (+ CSS), `OpenContainers` (+ CSS), `useReopenContainer` (new, queueable, registered for rollback), i18n en/es/gl, unit tests |
| database (migrations) | None |
| e2e/ (specs, a11y scenes, screenshots) | `containers.spec.js` (the empty test rewritten: drag to the bottom, red, Undo, cancel), a11y scene for the emptying state, `make screenshots` (bottles) |
| site/ | Screenshots it uses refresh with `make screenshots`; no text describes the button |
| Docker / CI | None |
| docs | `docs/ARCHITECTURE.md` (endpoint table, `finished_at` «set by "Empty"»), `frontend-patterns` if it names the button |

## Implementation order

1. Backend: the reopen action and its tests.
2. Frontend gauge: the empty stop, the emptying state, keyboard and a11y, unit tests.
3. `OpenContainers`: wire `onEmpty`, the Undo toast with `useReopenContainer`, remove the button and
   the dialog and their keys, unit tests.
4. E2E, a11y scene, screenshots.
5. Docs.

## Testing strategy

- **Backend**: reopen clears `finished_at` and deletes only the finish's reading (another reading at
  a different time stays; the run-out estimate is the same as before the finish); idempotent on an
  open bottle; 404 for another stock's bottle; a guest of a shared stock can reopen; a stranger
  cannot.
- **Frontend unit**: the gauge's stops by pointer position (empty at the end, reserve at the
  centre of the segment); released on empty → red + `onEmpty` after 2 s (fake timers), not before;
  moving away within 2 s cancels; unmount cancels; keyboard path; aria value text; no empty stop
  without `onEmpty`. `OpenContainers`: online toast with Undo calls reopen; queued toast without
  Undo; no «Empty» button and no «Open another?» dialog any more.
- **E2E**: drag a bottle's needle to the bottom → red segment → after 2 s the bottle is gone and
  the toast's Undo brings it back on its level; drag to the bottom and back up within 2 s → nothing
  sent. Each test proven to fail on `main` where it applies.
- **Phone** (`PHONE_QA_PENDING.md`): the drag to the bottom feels right with a finger (the red, the
  vibration, the 2 s), at 320 px and in light and dark.

## Refuting

- *Is «empty» a level?* No: the API's `level` is 0–4 (`ContainerUpdateSerializer`), and finishing
  is a separate action (`POST …/empty/`, `views.py` `empty_container`). The empty stop maps to it; no
  migration.
- *Does Undo need the backend?* Yes: no endpoint clears `finished_at` today (`views.py` container
  actions: open, update, empty). A client-only delay (send «empty» after the toast) was rejected: the
  2 s pulse already is the delay before sending, and a second, 5 s, client-side wait would be lost
  if the app is closed.
- *The run-out estimate*: `_container_consumption_data` (`serializers.py` ~648) sums drops between
  readings and ignores rises, so a reopen without deleting the finish's reading would leave a false
  drop. `empty_container` records with `at` = the `finished_at` it sets (`views.py` 436–443), so the
  reading is found by that exact time.
- *Who can reopen*: container actions are not in `get_permissions`' owner-only list
  (`views.py` 150–160): guests of a shared stock may act on bottles; reopen follows.
- *What else used the removed keys*: each one is only in `OpenContainers.jsx` (grep, 2026-12-20).
  The only E2E using the button or the dialog is `containers.spec.js` «emptying the bottle on
  Reserve asks to open another…»; it is rewritten.
- *Undo offline*: `useUndoConsumeStock` queues (no `queueable: false`), and `docs/ARCHITECTURE.md`
  lists undos among the actions that queue; the first draft made reopen online-only, corrected to
  queueable for the same rule.
- *Simpler alternative*: keep a confirmation dialog instead of the 2 s + Undo. Rejected by the user.

## Risks

- **Touch precision at 320 px**: the empty and reserve stops share one segment (half a step). Their
  hit areas must stay usable with a finger; the phone check covers it.
- **Closing the app during the 2 s** leaves the bottle open: intended (nothing sent yet).
- **Shared stock**: another member may reopen or empty at the same time; both actions are
  idempotent and the latest server state is stored.
- **Existing data**: none changes; a bottle stored at level 0 shows at the new reserve stop.
