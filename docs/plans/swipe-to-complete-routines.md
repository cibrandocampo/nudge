# Swipe to complete routines

## Context

The dashboard's main job is "open the app, tick off what I have done, leave".
Today that tick is a 32px icon button inside each due routine card
(`RoutineCard`, `cardActions`), next to the share badge and the chevron. It is
small, it competes with the tap-to-open card body, and it only exists on cards
in **Hoy** — a routine in **Próximas** cannot be completed from the dashboard
at all.

The proposal borrows Gmail's mobile model: **swipe the card to the right to
complete it**. The layer revealed under the card carries the meaning — a green
panel with a check that grows with the finger and confirms when released —
so the gesture feels like acceptance rather than like a button press. An
**Undo** toast (already shipped: "Marcado como hecho · Deshacer", 5 s) replaces
any confirmation step.

On a mouse-driven device the same design is shown *already a little open*:
the green layer peeks out from under the card with its check, and clicking the
check plays the exact same exit animation. One visual language for both.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Gesture | **Swipe right = complete.** Swiping left does nothing (the card resists slightly and springs back) |
| Revealed layer | Green panel with a check under the card. Grows with the drag, confirms past a threshold, then the card leaves |
| Card left edge | **Means the action, not the status**: green = can be completed, red = blocked by stock. The time status stays on the coloured **dot** + time text inside the card |
| How the edge is drawn | The edge is **the action layer peeking out** from under the card, not a CSS border. Dragging widens the same strip |
| Blocked by stock | Red layer with **diagonal hatching** (colour-blind safe), ✕ + "Sin stock disponible". The card resists (rubber band) and springs back |
| Which cards are swipeable | **Both sections, Hoy and Próximas.** Completing an upcoming routine early is allowed (backend already accepts it) |
| Confirmation | **None.** The existing 5 s Undo toast is the safety net |
| Offline | Swipe works; the toast says it will be saved when the connection returns (no Undo — there is no server entry yet) |
| Mouse / desktop | The card rests **shifted ~44px**, exposing the green layer and a real check **button**. Clicking it plays the same exit animation. Hovering it nudges the card a few px further. Mouse drag also works |
| Keyboard / screen readers | The check is a real `<button>` on every device ("Marcar como hecha"). On touch it is mostly covered visually but stays reachable by assistive tech; Tab + Enter plays the same animation |
| Old Done button | **Removed** from `cardActions` |
| Routine detail page | Keeps its "Marcar como hecha" button unchanged |

## Design proposal

### Anatomy of a card

```
┌ action layer (full card size, behind) ─────────────────────────┐
│ ✓                                                              │
│   ┌ card (in front, translateX) ─────────────────────────────┐ │
│   │ Tomar vitamina D                       👥   ›            │ │
│   │ ● Vencida hace 2 días                                    │ │
│   │ 📦 1 × Hidroferol                                        │ │
│   └──────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────┘
```

Two stacked layers inside one wrapper:

- **Action layer** (behind): the full card area, green (`--c-success` family)
  or hatched red (`--c-danger` family) for a blocked routine. It holds the
  check `<button>` at its left edge, plus the "Hecho" / "Sin stock disponible"
  label that appears past the threshold.
- **Card** (in front): today's card content, unchanged except that the done
  button is gone from `cardActions`. It sits translated to the right by a
  **resting offset**, which is what makes the coloured edge visible.

Resting offset by input type (`@media (hover: hover) and (pointer: fine)`
decides; the primary input wins on hybrid devices):

| Input | Resting offset | What is visible |
|-------|----------------|-----------------|
| Touch | ~4px | A coloured strip — the "border" |
| Mouse | ~44px | The strip plus the check button (≥ WCAG 2.5.8's 24px target) |

The card no longer has a status-coloured `border-left`; the dot and time text
keep carrying due / overdue / ok.

### The swipe, frame by frame

| Phase | Card | Action layer |
|-------|------|--------------|
| Resting | Resting offset | Strip only; check dim |
| Dragging, below threshold | Follows the finger 1:1 | Pale green; check scales up and gains opacity with the distance |
| Threshold crossed (~35–40% of width, or a fast flick) | Follows the finger | Saturated green, check "pops", label "Hecho" appears, a short vibration where supported (`navigator.vibrate`, Android; iOS Safari has none) |
| Dragged back under the threshold | — | Everything dims again, so the user always knows whether releasing will commit |
| Released past threshold | Slides fully off to the right | Check stroke draws in; then the row collapses its height |
| Released before threshold | Springs back to rest | Fades back to the strip |

After the exit:

1. The completion is fired **after** the exit animation (~250 ms), not on
   release. The optimistic update in `useLogRoutine` moves the routine to
   Próximas immediately; firing it first would yank the card out of the list
   mid-animation.
2. The routine reappears in **Próximas** (optimistic) and gets a short
   **highlight** there, so the user sees where it went instead of believing it
   was deleted. There is a precedent: `SettingsPage`'s `sectionFlash`.
3. The toast appears: "Marcado como hecho · Deshacer" online, or the offline
   message.

### Special cases

**Blocked by stock.** The action layer is red and hatched with a ✕. A drag
meets resistance (the card moves a fraction of the finger, capped at about a
quarter of the width), the label reads "Sin stock disponible", and on release it
springs back. On mouse, the ✕ button has the same text as a tooltip, and
clicking it plays a short nudge-and-return instead of the exit.

**Routine requires lot selection** (`requires_lot_selection`). On release past
the threshold the card **springs back with the layer still green** and
`LotConsumeModal` opens. Confirm → exit animation → log with the selection.
Cancel → card rests, nothing logged. This keeps today's flow from
`DashboardPage.markDone`, only the trigger changes.

**Completion in flight** (`completing === routine.id`). The card is not
draggable and the button is disabled until the mutation settles.

**Upcoming routine.** Same gesture and same layer as a due one. Completing it
early resets its cycle from now (`next_due_at = now + interval`), which is
what the backend does. A mistaken swipe is covered by Undo.

**Offline.** The mutation is queued (`result.__queued`). The card leaves as
usual, and the toast reads "Hecho — se guardará al recuperar la conexión",
without Undo. The pending entry is still discardable from the PendingBadge
panel, as today.

**Reduced motion** (`prefers-reduced-motion: reduce`). No spring, no pop, no
stroke drawing, no collapse animation: the card is translated and removed
directly. Colours, states and the threshold feedback are kept. The repo has
no `prefers-reduced-motion` handling yet; this introduces it.

### Gesture mechanics

A hand-rolled `useSwipeAction` hook on Pointer Events — no new dependency,
consistent with the repo's own hooks:

- **Axis lock.** The first ~10px of movement decide: mostly vertical → it is a
  scroll, the card ignores the gesture for its whole duration. Mostly
  horizontal → the card captures the pointer (`setPointerCapture`).
  `touch-action: pan-y` on the card keeps native vertical scrolling.
- **Direction.** Only positive X moves the card freely. Negative X is damped
  heavily and springs back.
- **Commit** on release when distance ≥ threshold **or** velocity is a flick
  to the right.
- **Tap vs drag.** Tapping the card still opens the routine detail. If the
  pointer travelled more than the axis-lock slop, the following `click` is
  swallowed so a drag never navigates.
- **Pointer cancel** (system gesture, scroll takeover) → spring back, never
  commit.
- Android's edge back-gesture cannot be disabled by a web page; the list's side
  margin keeps the overlap small.

### Card element and focus

Today a due card is a `<div onClick>` (not keyboard-focusable) and an upcoming
card is a `<Link>`. Both become the same structure: a wrapper with the action
layer and the card in front. Navigation to the detail stays on the card body,
and is made a real link so it is reachable by keyboard in both sections. The
check button is a separate, earlier focus stop.

### Copy

| Key | es | Notes |
|-----|----|-------|
| `card.markDone` | "Marcar como hecha" | Accessible name of the check button |
| `card.swipeDone` | "Hecho" | Label shown past the threshold |
| `card.noStockAvailable` | "Sin stock disponible" | Existing |
| `card.markedDone` / `card.undo` | Existing | Online toast |
| `card.markedDoneQueued` | "Hecho — se guardará al recuperar la conexión" | Offline toast |
| `card.done` | — | Deleted (the old icon button's label) |

All three locales (`en`, `es`, `gl`), flat dotted keys.

## Scope

### What is included
- `RoutineCard`: two-layer structure, resting offset, check button, removal of
  the old done button, status border → action edge, keyboard-reachable link
- `useSwipeAction` hook (pointer events, axis lock, threshold, flick,
  resistance, click suppression, reduced motion)
- `DashboardPage`: completion triggered after the exit animation; lot-selection
  path from the gesture; offline toast; highlight of the moved card; upcoming
  cards wired to `onMarkDone`
- `useLogRoutine` optimistic update extended to routines already in `upcoming`
  (today it only handles `due` — see Risks)
- CSS: layers, hatching, threshold states, resting offsets per input type,
  reduced-motion overrides, dark mode via existing tokens
- i18n ×3
- Unit tests for the hook, the card and the dashboard; E2E helpers and a new
  swipe spec

### What is NOT included
- Swipe left (or any second action)
- Swiping in other lists (inventory, history, routine detail)
- First-run hint animation — the resting strip is the affordance
- Backend changes — `POST /routines/{id}/log/` already accepts non-due routines
- Changing the Undo duration (stays 5 s)

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | None. Logging a non-due routine is already allowed (`views.py` `log` has no `is_due` check) |
| Frontend (React/Vite) | `RoutineCard` + CSS module, new `useSwipeAction` hook, `DashboardPage`, `useLogRoutine` optimistic, i18n ×3, tests |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | None |
| E2E | `helpers/routines.js`, `helpers/assertions.js`, new swipe spec; 6 specs use these helpers |

## Implementation order

1. `useLogRoutine`: optimistic move for a routine already in `upcoming`
   (update `next_due_at`, re-sort), with tests. Independent and safe first.
2. `useSwipeAction` hook with unit tests (axis lock, threshold, flick,
   leftward resistance, blocked resistance, pointercancel, click suppression,
   reduced motion).
3. `RoutineCard`: two-layer structure, action edge colours, check button,
   resting offsets per input type, hatched blocked state, threshold visuals;
   old done button and status `border-left` removed. Tests.
4. `DashboardPage`: exit-then-log sequencing, lot-selection from the gesture,
   upcoming cards completable, offline toast, highlight in Próximas. Tests.
5. i18n ×3 (add / delete keys; parity check).
6. E2E: helpers (`markRoutineDone`, `expectRoutineState`), new
   `routine-swipe.spec.js` (drag to complete, drag below threshold springs
   back, leftward drag does nothing, blocked resists, Undo restores, upcoming
   completes); full `chromium-dev` suite ×3 without retries.
7. Screenshots: regenerate the dashboard ones (`make screenshots`, md5 diff).

## Critical files

| File | Changes |
|------|---------|
| `frontend/src/components/RoutineCard.jsx` | Wrapper + action layer + card; check `<button>` (`card.markDone`); action edge replaces status border; `doneButton` removed from `cardActions`; card body as a real link in both sections; consumes `useSwipeAction` |
| `frontend/src/components/RoutineCard.module.css` | Layers, resting offsets (`hover/pointer` media query), threshold states, hatched blocked layer, exit / collapse / highlight animations, `prefers-reduced-motion` overrides |
| `frontend/src/hooks/useSwipeAction.js` (new) | Pointer-event gesture: axis lock, threshold, flick, resistance, cancel, click suppression |
| `frontend/src/pages/DashboardPage.jsx` | `markDone` called after the exit; lot modal from the gesture; queued toast; highlight state; `onMarkDone` passed to upcoming cards too |
| `frontend/src/hooks/mutations/useLogRoutine.js` | Optimistic branch for a routine found in `upcoming` |
| `frontend/src/styles/cards.module.css` | No change: `cardBorderSuccess/Warning/Danger` stay, `RoutineDetailPage` still uses them |
| `frontend/src/i18n/{en,es,gl}.json` | Keys per the Copy table |
| `frontend/src/components/__tests__/RoutineCard.test.jsx` | Rewritten around the button and the layers |
| `frontend/src/hooks/__tests__/useSwipeAction.test.jsx` (new) | Gesture unit tests |
| `frontend/src/pages/__tests__/DashboardPage.test.jsx` | Sequencing, lot path, offline toast, upcoming completion |
| `frontend/src/hooks/__tests__/useRoutineHooks.test.jsx` | Upcoming optimistic branch of `useLogRoutine` |
| `e2e/tests/helpers/routines.js` | `markRoutineDone` clicks the check (`Mark as done`); `expectBlocked` asserts the blocked state |
| `e2e/tests/helpers/assertions.js` | `expectRoutineState('upcoming')` no longer means "no button" — upcoming cards are completable now |
| `e2e/tests/routine-swipe.spec.js` (new) | Gesture behaviour via mouse drag (pointer events) |

## Risks and considerations

- **Optimistic gap for upcoming routines.** `useLogRoutine`'s optimistic
  update only looks the routine up in `dashboard.due`; for one in `upcoming`
  it returns the cache unchanged, so the card would come back to its old
  position until the refetch lands — and offline, until sync. Step 1 fixes it.
- **Gesture vs scroll on real phones.** Axis lock and `touch-action: pan-y`
  are the standard answer, but they have to be checked on a real iOS Safari and
  Android Chrome. jsdom cannot simulate scroll takeover, and Playwright's mouse
  drag only exercises the pointer path.
- **Accidental early completion.** Upcoming cards are now swipeable, and an
  early completion moves the schedule. Undo covers it online; offline the
  only way back is discarding the queued entry from the PendingBadge panel.
- **Edge meaning changes.** Users used to green/amber/red edges as status
  will now read the edge as "can I complete this". The dot keeps the status;
  the visual change is intentional (user-confirmed).
- **Colour-blind safety.** Green vs red alone is unreliable; the blocked state
  adds hatching on the strip and an ✕ icon + text on the revealed layer.
- **Screen readers on touch.** The check button is visually covered by ~40px
  of the card on touch. Activation by VoiceOver / TalkBack goes to the focused
  element, so it works, but it must be verified on a device: if a platform
  dispatches the activation as a tap at the button's centre it would hit the
  card. Fallback if so: the detail page's "Marcar como hecha".
- **E2E churn.** Six specs go through `markRoutineDone` / `expectRoutineState`.
  Keeping the helpers as the single touch point bounds the change; CI does not
  run E2E, so the suite must be run locally ×3 without retries.
- **Coverage.** Gesture code is branch-heavy; the hook's tests must cover
  every branch to hold the frontend's 93% branch gate.
- **Notification deep link** (`/routines/{id}?action=mark-done`) goes to the
  detail page, not the dashboard; unaffected.

## Open design decisions

None.
