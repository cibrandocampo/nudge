# Mobile routines: visual polish, bottom bar and sign-out

## Context

A review of the routines screen on a phone (Pixel 7 emulation, after the
swipe-to-complete series T099–T103) found that the routine card says too many
things at once, and says some of them wrong:

- **Two things look like buttons and are not.** The chevron `>` and the
  "shared" badge each sit in a 32 px box with a background — the shape that
  means "tap me" on mobile. The chevron is decoration (the whole card is the
  link) and the shared badge is passive (`cursor: default`, no action).
- **Colour signals contradict each other.** The 4 px strip at the card's left
  edge (the swipe action layer peeking out) is green on every completable card,
  so an overdue routine shows a red dot next to a green edge.
- **Red means "stock" but reads as "time".** When the linked stock cannot cover
  a completion, the *time* text turns red: "Replace glucose sensor — En 10
  días" in red reads as urgent, while the real problem is the empty stock.
  A blocked card can carry four red marks (dot, time text, package icon,
  hatched strip).
- **The package icon is always coloured** (green when fine), one more signal to
  decode on every card.

Outside the card, the same review found:

- **The bottom bar has no labels on phones.** Labels exist but are hidden below
  600 px, and the routines tab uses an exclamation-badge icon whose meaning
  ("something is due") is not guessable. Adding labels to all four tabs would
  make the bar taller, which the user does not want.
- **Sign-out sits in the header**, the most reachable spot of every screen, for
  an action that should be deliberate.
- **Signing out leaves the previous user's data on the device**: the offline
  mutation queue (IndexedDB) and the persisted React Query cache survive a
  sign-out. Whoever signs in next on the same device could see the previous
  user's snapshot until it refetches, and the queue would replay the previous
  user's pending mutations with the new user's token.

**Dependencies**: builds on the swipe series T099–T103 (`RoutineCard` two-layer
card, `useSwipeAction`). That series must be approved by QA and committed first;
this work branches from it.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Chevron | **Kept, without its box**: a bare `›` glyph, light grey, vertically centred at the right edge. Rationale: in a to-do list many users expect a tap to complete; the chevron says "tap opens", and completing is the swipe |
| Chevron animation | **No idle animation.** Horizontal motion means "complete" in this card; a chevron moving right would read as "swipe me". Motion only as a response to the user |
| Press feedback | **The whole card responds to touch**: slight darken + scale to 0.98 for ~100 ms while pressed. On a mouse, hovering the card nudges the chevron 2 px right and darkens it |
| Shared indicator | The existing `users` icon, **14 px, no box, no background**, in `--c-shared`, right after the routine name. **Same icon for owner and recipient**; no names on the card (the detail page already shows who shares it) |
| Shared indicator scope | Same change on the **inventory row** (`StockRow`), which uses the same boxed badge |
| Left strip at rest | On touch layouts, **the time status**: green not due, amber due today, red overdue; **grey** when the stock blocks the completion. It turns green (or red-hatched when blocked) only while dragging. *(Revised 2026-11-06, user decision: the first version was grey on every card and gave no feedback)* |
| Time colour | The time text and dot carry **only the time status** (green not due / amber due / red overdue). Stock never recolours them |
| Stock problem | Shown **on the stock line**: when the stock cannot cover a completion, the line turns red and states the reason — "Sin stock · Insulin pump cannulas" |
| Package icon | **Grey when the stock is fine**, amber when low, red when there is none |
| Routine detail page | **Same criterion** as the card: time colour by time only; stock reason on the stock line |
| Bottom bar on phones (< 600 px) | **Overturned by T151 (UX audit phase 2, 2026-11-20): all four tabs are labelled at 12 px, 26 px icons, a pill behind the active one — see `docs/plans/ux-audit-roadmap.md`, UX-012.** Original decision: **Only the active tab shows its label.** The active icon shrinks (24 → 20 px) and the label (10 px) appears under it, so the bar keeps its current height (~46 px). Inactive tabs: icon only |
| Bottom bar on wide screens (≥ 600 px) | **Labels on all four tabs**, as today |
| Tab icons | Routines: a list-with-checks icon instead of the exclamation badge (the pending dot stays). History: the clock-with-arrow `history` icon instead of the calendar |
| Sign-out location | **Removed from the header**, moved to the **end of Settings** |
| Sign-out offline | **Online only.** Settings stays locked offline (`LOCKED_OFFLINE_ROUTES`); signing out offline would throw away pending changes |
| Clean sign-out | Sign-out **empties the offline queue and the persisted query cache**. If the queue holds changes not yet synced, a confirmation explains they will be lost |

## Design proposal

### 1. Routine card (`RoutineCard`)

**Chevron.** Replace the boxed `btnIcon btnIconAction` span with a bare
`chevron-right` icon: no background, `--c-text-3`, centred vertically. It stays
`aria-hidden` — the card link is the accessible element.

**Press feedback.** An `:active` state on the card link: background one step
darker and `transform: scale(0.98)` with a ~100 ms transition. It must not
fight the swipe: the drag already drives the card's `transform` through the
`--drag` custom property, so the scale applies only while not dragging
(`data-dragging="false"`). Under `prefers-reduced-motion` the scale is dropped
and only the background change remains. On `(hover: hover) and (pointer:
fine)`, hovering the card translates the chevron 2 px right.

**Shared indicator.** The badge moves out of `cardActions` into the title row,
after the name: `users` icon at 14 px, `--c-shared`, no box. It keeps
`data-testid="shared-badge"` and an accessible name (a `role="img"` with the
existing owner/recipient `aria-label` strings), so screen-reader users still
hear who shares it while sighted users see one icon. The `data-variant`
(owner / recipient) attribute stays for tests; the two variants look the same.

**Status colours.** `statusTokens` loses its stock override: the dot and the
time text depend only on `is_due` / `is_overdue`. The stock line takes over
the stock state:

| Stock state | Package icon | Stock line text |
|-------------|--------------|-----------------|
| Enough (severity `ok` or no cache) | grey | `1 × Brita filter cartridges` (grey) |
| Low (severity `low`) | amber | unchanged text |
| Cannot cover a completion (`stockDepleted`) | red | red, `Sin stock · Insulin pump cannulas` (new i18n key) |

`stockDepleted` keeps its current definition (available quantity below
`stock_usage`, from the routine payload). The cached severity still drives the
low/critical tint; `ok` maps to no tint (`iconClassForStock` returns the
neutral class).

**Left strip.** On touch layouts the resting strip repeats the time status
(green not due, amber due today, red overdue), so the list scans at a glance,
and is grey when the stock blocks the completion — the usual "can't be used"
(the stock line explains why). Revised 2026-11-06: it was first grey on every
card, which removed the conflict but also all feedback. The green layer,
or the red hatched one when blocked, shows only while the card is being
dragged. On mouse layouts (`hover: hover` and `pointer: fine`) the 44 px strip
with the check is a real button and keeps its colour: green, or red-hatched
with ✕ when blocked.

### 2. Routine detail page (`RoutineDetailPage`)

The page mirrors the card's old rule (`routineStockDepleted` → red border and
red status). It adopts the new one: the border and status follow the time
status only, and the stock row shows the depleted reason in red. The "Marcar
como hecha" button keeps its blocked behaviour.

### 3. Inventory row (`StockRow`)

Its shared badge becomes the same unboxed 14 px icon after the product name,
with the same accessible names. No other change to the row.

### 4. Bottom bar (`Layout`)

On phones the four tabs share a fixed height. The active tab lays out a 20 px
icon, a 2 px gap and a 10 px label; inactive tabs show a 24 px icon. Paddings
are adjusted so the bar's height stays where it is today (~46 px plus the
safe-area inset). The change animates over ~150 ms (icon scales/moves up,
label fades in); under `prefers-reduced-motion` it is instant. Every tab keeps
its `aria-label`, so assistive tech hears the same as now.

At ≥ 600 px all labels show, as today.

Icons: a new `list-checks` symbol is added to `frontend/src/assets/icons.svg`
(Lucide, ISC, same set as the existing icons) for Routines; the pending state
stays as the existing brand dot instead of switching to the `badge-alert`
icon. History uses the existing `history` symbol.

### 5. Sign-out

The header loses its sign-out button (the admin button and the pending badge
stay). Settings gets a final section with a "Cerrar sesión" button (existing
`settings.signOut` key).

Sign-out becomes one function in the auth layer that:

1. Reads the offline queue. If it holds entries that are not synced, it asks
   for confirmation first ("Tienes N cambios sin sincronizar. Si cierras
   sesión se perderán.") through the existing `ConfirmModal` pattern.
2. Unsubscribes from push (as today).
3. Clears tokens (as today), empties the offline queue, clears the in-memory
   query cache and removes the persisted snapshot (the persister's
   `removeClient`).
4. Navigates to `/login`.

Per-device preferences (scanner camera, inventory group collapse) are not user
data and stay.

## Scope

### What is included
- Routine card: bare chevron, press feedback, unboxed shared icon, grey resting
  strip, time colour by time only, stock reason and tint on the stock line.
- Routine detail page: same colour criterion.
- Inventory row: unboxed shared icon.
- Bottom bar: active-tab label on phones at the same height, new Routines and
  History icons.
- Sign-out moved to the end of Settings, online only, with a clean sign-out
  (queue + persisted cache) and a confirmation when changes are pending.
- Unit tests, E2E helpers/specs that depend on these shapes, regenerated
  `docs/screenshots/`, and a run of the Android-emulation script
  (`docs/tasks/evidence/fix-auth-and-sync/android.mjs`) updated to the new
  shapes.

### What is NOT included
- Any change to the swipe gesture itself (thresholds, exit animation, toasts).
- Showing who shares a routine on the card.
- Signing out while offline.
- Other screens' visual review (inventory beyond the shared icon, history,
  settings layout beyond the new section).
- The header's admin button and pending badge.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | None |
| Frontend (React/Vite) | `RoutineCard`, `RoutineDetailPage`, `StockRow`, `Layout`, `Header`, `SettingsPage`, auth context sign-out, icon sprite, i18n (es/en/gl), CSS modules, unit tests |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | None |
| E2E (Playwright) | `helpers/session.js` `logout` (header button → Settings), specs reading `shared-badge` (still present), screenshots |

## Implementation order

1. **Clean sign-out in Settings**: sign-out function (confirm when pending,
   clear queue and persisted cache), new Settings section, header button
   removed, E2E `logout` helper updated.
2. **Bottom bar**: active-tab label at constant height, new icons, wide-screen
   labels unchanged.
3. **Routine card and detail colours**: `statusTokens` without the stock
   override, stock line reason and tint, resting strip by time status (grey when
   blocked), detail page on
   the same rule.
4. **Card and row chrome**: bare chevron, press feedback, unboxed shared icon
   on the card and on `StockRow`.
5. **Verification**: full unit/E2E suites, regenerated screenshots, Android
   emulation run, visual review at 375 px and on desktop.

Steps 1, 2 and 3–4 are independent of each other; 3 and 4 touch the same card
and go in order.

## Critical files

| File | Changes |
|------|---------|
| `frontend/src/components/RoutineCard.jsx` | `statusTokens` without stock override; stock line reason; bare chevron; shared icon after the name |
| `frontend/src/components/RoutineCard.module.css` | Resting strip by time status on touch (grey when blocked); press feedback; chevron hover nudge; reduced-motion |
| `frontend/src/utils/stockSeverity.js` | `iconClassForStock`: `ok` → neutral |
| `frontend/src/pages/RoutineDetailPage.jsx` | Border/status by time only; stock reason on the stock row |
| `frontend/src/components/StockRow.jsx` (+ CSS) | Unboxed shared icon |
| `frontend/src/styles/cards.module.css` / `buttons.module.css` | Unboxed icon style; remove now-unused shared-badge box classes if nothing else uses them |
| `frontend/src/components/Layout.jsx` + `Layout.module.css` | Active-tab label at constant height; icons |
| `frontend/src/assets/icons.svg` | New `list-checks` symbol |
| `frontend/src/components/Header.jsx` | Sign-out button removed |
| `frontend/src/pages/SettingsPage.jsx` | Final sign-out section |
| `frontend/src/contexts/AuthContext.jsx` | Clean sign-out (queue, persisted cache, in-memory cache) |
| `frontend/src/i18n/{en,es,gl}.json` | Stock-line reason; pending-changes confirmation |
| `e2e/tests/helpers/session.js` | `logout` goes through Settings |
| `e2e/screenshots.js`, `docs/screenshots/*.png` | Regenerated |

## Risks and considerations

- **Press scale vs. drag transform.** Both use `transform` on the card. The
  scale must be off while dragging, or the card jumps when the drag starts.
- **The resting strip loses its swipe hint.** A strip in the time colour
  says *when*, not "swipe me". Mitigated by the green layer appearing at once
  on drag. (The first, all-grey version hinted even less and gave no
  feedback at all; revised 2026-11-06.)
- **Blocked state at rest on touch** now relies on the stock line alone (no
  hatched strip until drag). The red "Sin stock" line must be legible enough
  on its own.
- **Bottom bar label width.** At 10 px, "Inventario" (es/gl) and "Historial"
  must fit the ~100 px tab on a 375 px screen; verified in all three
  languages.
- **Clean sign-out** deletes unsynced changes by design; the confirmation is
  the only guard, so its count must come from the real queue (not a cached
  number).
- **E2E contracts**: `logout` is used by `helpers.smoke.spec.js`; `shared-badge`
  is read by `sharing`, `unshare` and `stock-share-grouped-bug` specs — the
  test id must survive. `e2e/screenshots.js` lives outside `tests/` and also
  locates cards (MEMORY).
- **Coverage gates**: every modified file must end with no uncovered lines
  (QA rule); dead branches are removed, not tested around.

## Open design decisions

None.
