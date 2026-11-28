# UX phase 3 — Modals, back and keyboard

## Context

The frontend UX audit (`frontend-ux-audit-report.md`) and its roadmap
(`ux-audit-roadmap.md`, Phase 3) found that dialogs are the weakest part of the
app on a real Android phone, and the app's users include older people:

- Android «back» with a modal or the «More» menu open leaves the screen and
  loses what was typed (UX-019, confirmed again on the phone in T157).
- The on-screen keyboard covers fields and submit buttons (UX-026, UX-027).
- After a failed submit, focus stays on the button and the error can be off
  screen (UX-023).
- The primary button changes side between forms (UX-031).
- The scanner has no visible way out (UX-038), and modal close buttons are not
  consistent (UX-015).

This phase closes **UX-015 (close buttons), 019, 023, 026, 027, 031 and 038**.

## State of the code (checked on `main`, 2026-11-23)

- Nine modals already use `ModalFrame`, **including the scanner**, so the
  roadmap's scanner migration is done. Only its close button is missing.
  `InstallSheet` is the one real dialog outside `ModalFrame`.
- `ModalFrame` has no focus management and no history handling. Only
  `ConflictModal`, `ShareModal` and `GroupPickerModal` draw their own ✕.
- `useEscapeKey` listens on `document`, so with two modals open **one Escape
  closes both**.
- Modals render inline inside their page, not in a portal, so the background
  cannot simply be made `inert`.
- Several `ConfirmModal`s close and navigate in the same action (delete, then
  leave the page). This is the main trap for the back-button design.
- `PendingBadge`'s panel and `DateRangePicker`'s popover are non-modal overlays
  with the same back-button problem. The roadmap does not mention them.
- Button order: `StockFormPage` and `RoutineFormPage` are `primary | secondary`.
  The modals are already `secondary | primary`.
- There are nine `autoFocus` uses. `AddLotForm` is the only form that focuses
  its invalid field.
- The viewport meta has no `interactive-widget`, and `.overlay` is `inset: 0`
  with no height limit on the box.

## Decisions confirmed with user

Inherited from the roadmap, not reopened here:

| Topic | Decision |
|-------|----------|
| Android back | Closes the top overlay. Nested ones close one by one |
| Close button | Always visible, at least 44 px, except as decided below for simple confirmations |
| Focus | Trapped while open, returned to the trigger on close |
| Keyboard | The box fits the visible viewport (`interactive-widget=resizes-content` plus `dvh`) |
| Button order | Secondary on the left, primary on the right, everywhere, through one `FormActions` |
| Invalid submit | Focus and scroll to the first invalid field, in every form |
| Change password | Visible, persistent labels |
| Autofocus | None on touch devices, only with `(pointer: fine)` |

Decided for this plan (2026-11-23):

| Topic | Decision |
|-------|----------|
| Typed content | Back and ✕ close straight away. **A tap outside does not close a modal with typed content** |
| Non-modal overlays | `PendingBadge`'s panel and `DateRangePicker` **join** the back behaviour |
| ✕ on simple confirmations | `ConfirmModal` has **no ✕**: its visible «Cancel» is the way out |

## Design proposal

### 1. One overlay stack (`useOverlay`)

A small shared module keeps the ordered list of open overlays. `ModalFrame`,
`OverflowMenu`, `PendingBadge`'s panel and `DateRangePicker` register with it.
Only the **top** overlay
reacts to Escape and to back, which also fixes the double-close.

**Back button.** Opening an overlay adds one history entry at the same URL,
through React Router so its own index stays correct. Three ways of closing:

- **Back pressed:** the entry is already gone, so the overlay just closes.
- **Closed normally (✕, Cancel, scrim, Escape):** the overlay removes its own
  entry, so the next «back» does what the user expects.
- **Closed by navigating away (confirm → delete → leave):** the overlay must
  **not** go back, or it would cancel the navigation. Its entry stays behind,
  marked as dead, and a later «back» that lands on a dead entry skips it.

The decision between the last two is taken after the current action settles, by
checking whether the location is still the overlay's own entry.

Reloading with an overlay entry on top shows the page with no overlay, and the
leftover entry counts as dead.

### 2. `ModalFrame`

- Close button in the header, 44 px, through the button system, on every modal
  except `ConfirmModal`. The three modals that draw their own ✕ drop it.
- A modal can declare that it holds typed content. While it does, a tap on the
  scrim does nothing. Back, ✕ and Escape still close it.
- Focus moves into the dialog on open, Tab cycles inside it, and on close focus
  returns to the trigger, or to the page heading if the trigger no longer
  exists.
- The box is limited to the visible height (`dvh`) and scrolls inside, with the
  actions always reachable.
- `InstallSheet` moves onto it as a `sheet` variant.

### 3. Keyboard and the bottom bar

`interactive-widget=resizes-content` makes the page shrink when the keyboard
opens. As a side effect, the **fixed bottom bar would ride up on top of the
keyboard**, so it is hidden while the keyboard is open (detected through
`visualViewport`). A focused field is scrolled clear of it.

### 4. `FormActions`

One component for the action row: secondary on the left, primary on the right,
wrapping cleanly at 320 px with Extra large text. Used by the product and
routine forms, the lot form and every modal with actions.

### 5. Forms

- A shared helper focuses and scrolls to the first invalid field after a failed
  submit. `AddLotForm`'s local version moves onto it.
- Change password gets real labels, and a mismatch focuses the confirm field.
- The nine `autoFocus` uses go through one `(pointer: fine)` check. Inline
  rename keeps focus, since the user has just asked to type.

## Scope

### What is included

- UX-015 (close buttons), 019, 023, 026, 027, 031, 038 and back on «More»,
  the pending-changes panel and the date picker.
- Unit tests for the stack and each close path.
- E2E for back (single, nested, confirm-then-navigate, reload) and new a11y
  scenes for the changed states.
- Regenerated screenshots, and new phone checks in `PHONE_QA_PENDING.md`.

### What is NOT included

- Forms, labels and language beyond change password (Phase 4).
- Toasts and notices (Phase 5). Desktop layout (Phase 6).
- Moving modals into a portal.
- Back handling for the bottom-nav tabs or anything that is not an overlay.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | None |
| Frontend (React/Vite) | Overlay stack, `ModalFrame`, `OverflowMenu`, `InstallSheet`, scanner, `FormActions`, forms, bottom bar, viewport meta, i18n for labels |
| Celery/Redis | None |
| Infrastructure (Docker) | None. The CSP is unaffected |
| Database (PostgreSQL) | None |

## Implementation order

Three PRs, each shippable and checked on the phone:

1. **Overlays:** overlay stack, back and Escape; `ModalFrame` close button,
   focus and protected scrim; `OverflowMenu`, `PendingBadge`, `DateRangePicker`;
   `InstallSheet` and the scanner.
2. **Keyboard and actions:** viewport, modal height, bottom bar with keyboard
   open; `FormActions` and its migrations.
3. **Forms:** first-invalid-field helper, change-password labels, touch
   autofocus, final E2E, a11y, 320 px sweep and screenshots.

## Critical files

| File | Changes |
|------|---------|
| `frontend/src/hooks/useOverlay.js` (new) | Overlay stack, back and Escape |
| `frontend/src/components/ModalFrame.jsx` | Close button, focus, stack, `sheet` variant |
| `frontend/src/components/OverflowMenu.jsx`, `PendingBadge.jsx`, `DateRangePicker.jsx` | Register with the stack |
| `frontend/src/components/InstallSheet.jsx` | Moves onto `ModalFrame` |
| `frontend/src/components/BarcodeScannerModal.jsx` | Visible close |
| `frontend/src/components/FormActions.jsx` (new) | Shared action row |
| `frontend/src/pages/StockFormPage.jsx`, `RoutineFormPage.jsx` | `FormActions`, invalid focus, autofocus |
| `frontend/src/components/ChangePasswordModal.jsx` | Labels, invalid focus |
| `frontend/src/styles/layout.module.css` | Height limit of the modal box |
| `frontend/index.html` | `interactive-widget` |
| `e2e/tests/` and `e2e/tests/a11y/scenes.js` | Back flows and new scenes |

## Risks and considerations

- **History is the riskiest part.** A wrong pop can undo a navigation or trap
  the user. `navigate(-1)` in the forms and the inventory's scroll restoration
  must be covered by E2E. It ships first and alone.
- **The same-URL entry must not re-run page effects or reset scroll.** Effects
  keyed on `location` rather than `pathname` need checking.
- **`ConflictModal` opens without a user gesture**, from the offline queue. Its
  back behaviour must not silently discard a conflict.
- **Android, iOS and desktop differ** in keyboard resizing. Only real-phone
  testing confirms it, and iOS is not available for testing here.
- **Button order flips on two main forms**, so specs and screenshots that rely
  on position need review.
- **E2E helpers click inside modals**, so a new ✕ can make `Close` or `Cancel`
  selectors ambiguous.

## Open design decisions

None. All closed with the user on 2026-11-23.
