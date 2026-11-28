# UX audit roadmap — P1 to P8 by priority

## Context

The frontend UX audit (`docs/plans/frontend-ux-audit-report.md`, T132–T137)
found 44 issues and grouped the fixes into eight plans, P1–P8. Some of that
work has already shipped:

- **P7, accessibility in CI (T138–T142, PR #109).** axe now blocks
  serious/critical violations on 42 screen states. It closed UX-001, 002, 025
  and 030 and the light palette contrast.
- **Immediate fixes F (PRs #105, #107).** Closed UX-042, 043 and 044, plus the
  inventory row reasons and the group cards.

This plan covers what is left. P1–P6 and P8 become **six phases ordered by
priority**: what the user notices most on the phone comes first. Each phase
becomes its own task series with `/dev-2-tasks`, so a phase can be planned,
shipped and reviewed on the phone before the next one starts.

Findings already closed are not repeated here. Each phase lists the `UX-0xx`
findings it closes. Evidence and screenshots for each finding are in the audit
report.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Priority | Visible first: **1** colour, type and dark mode (P1+P6) → **2** buttons, nav and actions (P2) → **3** modals, back and keyboard (P3) → **4** forms and language (P5, absorbs T143) → **5** notices and undo (P4, after T128/T129) → **6** desktop and Product layout (P8) |
| Palette | Decision U (2026-11-18). Light = current palette, already corrected in T139. Dark = option A, with the logo yellow also used for warning text. Routine time text in plain grey in both modes |
| Theme | Selector **System / Light / Dark** in Settings, next to language. Default is System |
| Text size | New setting, **Normal / Large / Extra large**, that scales the root `rem` |
| Where the two settings live | **In the user profile**, like the language: backend fields, `PATCH /api/auth/me/`, and they follow the user to every device |
| Bottom nav | Spotify-like V2 (decided 2026-11-18): 26 px icons, all four tabs labelled at 12 px, a pill behind the active icon, translucent background ≥ 88 % opaque with blur |
| Completing a routine (UX-016) | **Swipe stays the fast path.** Add a first-use **hint** that teaches the gesture. No ✓ button on the card |
| Primary actions (UX-018, 034) | In detail screens, the main action is a **button with text** («Consumir 1», «Editar»). Rare actions (delete, deactivate, history) go into a **«Más» menu** with text. The «+» to create stays at the top |
| Install banner (UX-009) | **Superseded in phase 2: a non-closable «pending actions» notice.** Originally: **Dismissible, and it does not come back** on that device (install stays reachable from Settings). One notice slot. **Priority as built in T155 (user decision, 2026-11-21): offline > changes that could not be saved > install > notifications.** Waiting changes stay in the header badge; install goes before notifications because on iPhone push only works once installed, and its × lets the notifications notice through. Supersedes the original offline > pending > notifications > install |
| Deleting from lists (UX-036) | An **«Editar» mode** per section reveals the delete buttons. In Categories the same mode also shows Up/Down, which is T143's reorder **Done in T153 (2026-11-21): overturns the earlier «trash per row» — `useEditMode` + `EditToggle` on a product's lots and on contacts. T154: categories in the same mode with Up/Down; drag-and-drop removed (it never worked with a finger on Android and had no keyboard path), so Up/Down is the only reorder.** |
| Product form (UX-029) | Name, category and scanner at the top. GTIN, national code and default quantity go in a collapsed **«Más datos»** block, open when any of them has a value |
| Desktop (P8) | Fully included, as the last phase |

## Design proposal

### Phase 1 — Colour roles, typography, dark mode and text size (P1 + P6)

Closes UX-004 (rest), 005, 006 (tokens), 007, 008, 010, 011, plus T143 part 2.

**Colour roles.** `index.css` defines 30 tokens. Only five literal colours are
left in the CSS (two overlay scrims, the scanner black and its mask, one
comment). Remaining work:

- **Split overloaded tokens:**
  - `--c-on-primary` (text on the navy button), separate from `--c-surface`;
  - `--c-text-accent` (emphasised text), separate from `--c-primary` (action);
  - `--c-outline` (control border, ≥ 3:1), separate from the decorative
    `--c-border`.
- **Add the missing roles:**
  - `--c-disabled-bg` / `--c-disabled-text`;
  - state containers with their «on-» text, for chips and banners;
  - `--c-scrim` for the overlays.
- **Merge duplicates:**
  - `--c-muted` into `--c-text-3` (same value, same role);
  - `--c-delete` into `--c-danger` (same value).
- **Warning shape cue (T143 part 2):** the warning dot and strip get a dark
  `--c-warning-text` outline, ≥ 3:1, so that warning ≠ success ≠ danger without
  colour. The logo yellow stays the fill.

**Dark theme.**

- **Tokens:** option A's dark values in `palette/options.css` (`@palette u
  dark`), under `:root[data-theme="dark"]`. With «System», `data-theme` follows
  `prefers-color-scheme`.
- **`color-scheme`** is set per theme, so native controls (date and time
  pickers, scrollbars) match.
- **The four breakages measured in `palette/dark-mode.md`:**
  - the card hover in `#fdfdfd`;
  - the `rgba(0,0,0,.03)` fills;
  - shadows, which turn invisible (dark uses three surface levels instead);
  - the native controls (fixed by `color-scheme` above).
- **Browser chrome:** `<meta name="theme-color">` is updated at runtime per
  theme. Today it is `#1a1a2e`, which is not a token. The manifest keeps one
  static value (light), because a manifest cannot switch.

**Typography.**

- **Today:** 22 distinct font sizes in 47 CSS files, 33 of them below 12 px.
- **Scale:** at most eight tokens, roughly `--fs-xs` 12 px, `--fs-sm` 14,
  `--fs-md` 16 (body), `--fs-lg` 18, `--fs-xl` 22 and `--fs-2xl` 28, all in
  `rem`. No text below 12 px.
- **Text size:** the setting changes the `html` font size (100 % / 112.5 % /
  125 %), so the whole scale follows.
- **Reflow at 320 px** in Extra large is verified with the existing scaling
  probe.

**Applying profile preferences.**

- **Current bug:** today the language is only applied when Settings mounts
  (`SettingsPage.jsx`), so a fresh session elsewhere starts in the detected
  language.
- **New `AppearanceProvider`:** applies `theme`, `text_size` and `language`
  from `/api/auth/me/` app-wide.
- **No flash on start:** the provider caches the last values in `localStorage`
  and `main.jsx` applies them before the first render. The production CSP
  forbids inline scripts, so a `<head>` script is not an option. A cold start
  on the login screen then shows the last choice made on that device.

**Backend.**

- Two fields on `User`:
  - `theme`: choices `system` / `light` / `dark`, default `system`;
  - `text_size`: choices `normal` / `large` / `xlarge`, default `normal`.
- One migration. Both fields are added to the settings serializer.
- They do **not** bump `settings_updated_at`: that stamp exists for the
  notification scheduler.

**Settings UI.** Two segmented controls next to Language, with the same
offline rule as Language (disabled with no connection).

**Verification.** The a11y spec gains a dark pass at phone width only.
`colorScheme: 'dark'` plus `data-theme` costs about +1.7 min, against +3.5 min
for both widths.

### Phase 2 — Buttons, touch targets, nav and actions (P2)

**Done 2026-11-23 (T150–T158).** Decisions taken on the way: the pending-actions notice (install, notifications) **cannot be closed** and leads to a panel in Settings, overturning the dismissible banner of UX-009; the bottom bar uses a sliding square tile; categories reorder with Up/Down, no drag; the inventory became one filtered list (`inventory-rework.md`). Moved to phase 3: Android «back» with the «More» menu open leaves the screen instead of closing the menu.

Closes UX-003, 006 (rest), 009, 012, 013, 014, 015 (rest), 017, 018, 032, 034,
035, 036 and 037, plus T143 part 1.

- **Button system** (`styles/buttons.module.css`, 27 classes today, 7 unused):
  - five variants: primary, secondary, text, icon, danger;
  - two sizes, every target ≥ 44 px (the icon itself can stay 20 px);
  - pressed darkens the fill and never uses opacity;
  - disabled uses its own tokens, and the reason is explained;
  - unused classes deleted, the other 20 migrated.
- **Bottom nav V2:**
  - a `--nav-h` variable replaces the hard-coded offsets: `scroll-padding`,
    the fixed toast position and the inventory bar;
  - inactive labels must keep ≥ 4.5:1 over the darkest content scrolling
    behind, which is why the background is ≥ 88 % opaque.
  - **Overturns** the earlier decision in `mobile-routines-visual-polish.md`
    («only the active tab shows a label»).
- **Detail headers:**
  - **Product:** «Consumir 1» and «Editar» as text buttons; Pin stays an icon
    toggle; history and delete go in «Más».
  - **Routine:** «Editar»; history, deactivate and delete go in «Más».
  - **New `OverflowMenu`:** a menu button (`aria-haspopup`, arrow keys, Esc)
    with text items.
- **«Editar» mode** (one shared pattern), in three places:
  - lots of a product, replacing one trash icon per pack;
  - Categories, which also shows Up/Down, so reordering works with the
    keyboard and one tap, including on Android, where HTML5 drag does not
    work with a finger;
  - contacts.
- **One notice slot** under the header, with priority offline > pending >
  notifications > install. The install banner gets a × and is remembered per
  device in `localStorage`; installing is a per-device fact.
- **Smaller fixes:**
  - share and delete icons in their full colours (UX-003);
  - empty states get their action button (UX-035);
  - the scanner's emoji camera switch becomes the app icon with text (UX-037);
  - product names may take two lines at narrow widths instead of an ellipsis
    (UX-013).

### Phase 3 — Modals, back and keyboard (P3)

Closes UX-015 (close buttons), 019, 023, 026, 027, 031 and 038.

- **«More» menu (`OverflowMenu`):** Android back closes it instead of leaving the screen (found on the real phone in T157).
- **`ModalFrame`:**
  - **Android back:** opening pushes a history entry and «back» closes the
    top modal. Nested modals close one by one, and closing normally pops its
    own entry.
  - **Close button:** always visible, ≥ 44 px.
  - **Focus:** trapped while open, returned to the trigger on close.
  - **Keyboard:** the box fits `visualViewport`, so it rises above the
    on-screen keyboard (`interactive-widget=resizes-content` plus `dvh`).
  - **Migrations:** `InstallSheet` and the scanner move onto it. The scanner
    gains its close button (UX-038).
- **One `FormActions` component:** secondary on the left, primary on the
  right, used by every form and modal (UX-031).
- **Focus on the first invalid field** after a failed submit, in every form
  (UX-023), through a shared helper. The lot form already does it.
- **Change password:** visible, persistent labels (UX-026).
- **No autofocus on touch devices** (UX-027): the nine `autoFocus` uses become
  conditional on `(pointer: fine)`.

### Phase 4 — Forms, labels and language (P5)

Closes UX-024, 028, 029, 033 and 040.

- **Document language (UX-040):** `<html lang>` follows the app language. It
  is hard-coded `en` today.
- **Lot modal (UX-033):**
  - dates go through `formatShortDate` (`utils/time.js`); today they show ISO
    in `LotConsumeModal`;
  - i18n plurals («1 disponible»);
  - «Sin número de lote» instead of «Sin ID».
- **Time format (UX-028):** 24 h in Spanish and Galician wherever the app
  renders a time itself. Native pickers follow the system and are left alone.
- **Lot form (UX-028):** a real default quantity of 1 instead of a «0»
  placeholder, and a format hint under the expiry date.
- **Product form (UX-029):** «Más datos» fold, and «código nacional» explained
  in plain words.
- **Login (UX-024):**
  - the password step shows the chosen email, with «Cambiar»;
  - the password is cleared after an error;
  - «Volver» becomes a normal secondary button.

### Phase 5 — One notice system and undo (P4)

Closes UX-016 (hint), 021 and 022. UX-020 itself is delivered by T128/T129,
which should use this system.

- **Toasts:**
  - one at a time, queued: the newest replaces the current one, unless the
    current one holds a pending «Deshacer»;
  - a toast with an action stays ≥ 10 s and does not close while it is
    pressed or focused; plain toasts stay 4 s, as today;
  - one fixed position, above the nav.
- **Routine swipe hint:** shown the first time Today has a completable card.
  The first card nudges sideways once, with a line of text («Desliza para
  marcar como hecha»), and the hint is remembered per device. Respects
  `prefers-reduced-motion`.
- **T130 (swipe to consume):** its plan is reviewed before execution. It needs
  the same hint, plus the one-tap alternative, which already exists: the
  consume button.

### Phase 6 — Desktop and Product layout (P8)

Closes UX-039 and 041.

- **Product page (all widths):** lots and «Añadir lote» come before the
  medicine information. The leaflet is folded by default, with a one-line
  summary.
- **Desktop navigation (≥ 1024 px):** a side navigation rail replaces the
  bottom nav.
- **Two columns where a list opens a detail:** Inventory → Product and Today →
  Routine. The detail renders next to the list and keeps the URL, so deep
  links and «back» still work.

## Scope

### What is included

- **Every open audit finding**, assigned above. One more fix comes with it:
  the language is applied app-wide instead of only from Settings.
- **T143, absorbed:** its reorder part goes to Phase 2 and its warning cue to
  Phase 1.
- **Tests:** E2E and a11y scenes for each new state; the a11y spec gains a
  dark pass.
- **Screenshots** regenerated per phase.

### What is NOT included

- The consumption rules and the swipe/undo series T124–T131. They have their
  own plan (`consume-stock-rules-and-swipe.md`); Phase 5 only sets the
  constraints for them.
- The technical-review tasks T059–T084.
- Changing the light palette (decided), and options B/C.
- Making the bottom nav or toasts themable per user beyond light/dark.
- A dark variant of the PWA manifest, which the platform does not support.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | Phase 1 only: `theme` and `text_size` on `User`, serializer, tests |
| Frontend (React/Vite) | Every phase: tokens, typography, components (buttons, nav, `ModalFrame`, toasts, menus, forms), pages, i18n in es/en/gl |
| Celery/Redis | None |
| Infrastructure (Docker) | None. The CSP stays as is: no inline script, `theme-color` set from JS |
| Database (PostgreSQL) | One additive migration with defaults (Phase 1) |

## Implementation order

1. **Phase 1:**
   1. backend fields and migration;
   2. role tokens and literal cleanup;
   3. typography scale;
   4. dark tokens and dark fixes;
   5. `AppearanceProvider` and the Settings controls;
   6. warning shape cue;
   7. a11y dark pass and screenshots.
2. **Phase 2:**
   1. button system;
   2. bottom nav V2 and `--nav-h`;
   3. `OverflowMenu` and the detail headers;
   4. «Editar» mode (lots, categories with Up/Down, contacts);
   5. notice slot and dismissible install banner;
   6. empty states, scanner icon, two-line names.
3. **Phase 3:**
   1. `ModalFrame`: back, close, focus, viewport;
   2. migrate `InstallSheet` and the scanner;
   3. `FormActions`;
   4. first-invalid-field focus;
   5. change-password labels;
   6. touch autofocus.
4. **Phase 4:**
   1. `lang`, dates, plurals and 24 h;
   2. lot form;
   3. product form fold;
   4. login.
5. **T124–T129**, in their own series, before Phase 5. T129's undo uses
   whatever the toast system is at that point; Phase 5 then upgrades it.
6. **Phase 5:**
   1. toast queue and durations;
   2. routine swipe hint;
   3. review T130's plan.
7. **Phase 6:**
   1. Product section order;
   2. desktop rail;
   3. two-column list + detail.

## Critical files

| File | Changes |
|------|---------|
| `backend/apps/users/models.py`, `serializers.py`, migration, tests | `theme`, `text_size` (Phase 1) |
| `frontend/src/index.css` | Role tokens, dark tokens, type scale, `color-scheme` (Phase 1) |
| 47 `*.module.css` with `font-size` | Move to the scale tokens (Phase 1) |
| `frontend/src/main.jsx`, new `AppearanceProvider` | Apply theme, text size and language before render and on change (Phase 1) |
| `frontend/src/pages/SettingsPage.jsx` | Theme and text-size controls (Phase 1) |
| `frontend/src/styles/cards.module.css`, `RoutineCard.module.css` | Warning shape cue (Phase 1) |
| `frontend/src/styles/buttons.module.css` | Five variants × two sizes (Phase 2) |
| `frontend/src/components/Layout.jsx` / `.module.css` | Nav V2, notice slot (Phase 2), desktop rail (Phase 6) |
| `StockDetailPage.jsx`, `RoutineDetailPage.jsx`, new `OverflowMenu` | Text actions + «Más» (Phase 2) |
| `StockLotsList.jsx`, `StockGroupsPage.jsx`, contacts in `SettingsPage.jsx` | «Editar» mode, Up/Down (Phase 2) |
| `InstallBanner.jsx`, `OfflineBanner.jsx`, `AlertBanner.jsx` | One prioritised slot (Phase 2) |
| `frontend/src/components/ModalFrame.jsx` and its 9 users, `InstallSheet.jsx` | Back, close, focus, viewport (Phase 3) |
| `frontend/index.html`, `i18n/index.js` | Dynamic `lang`; viewport `interactive-widget` (Phases 3–4) |
| `LotConsumeModal.jsx`, `AddLotForm.jsx`, `StockFormPage.jsx`, `LoginPage.jsx` | Phase 4 |
| `frontend/src/components/Toast.jsx` | Queue, durations, pause (Phase 5) |
| `e2e/tests/a11y.spec.js`, `a11y/scenes.js`, `helpers/*`, `e2e/screenshots.js` | New states, dark pass; selectors for the new buttons and menus |

## Risks and considerations

- **E2E selectors.**
  - Phase 2 moves actions into menus and «Editar» modes. `helpers/stocks.js`,
    `screenshots.js` and several specs drive those controls directly.
  - Each Phase 2 task runs the full E2E suite, not only the unit suite
    (MEMORY: T049).
- **Theme flash and stale cache.** The `localStorage` copy can disagree with
  the profile after a change on another device. The profile wins once
  `/api/auth/me/` loads, at the cost of one repaint on that device.
- **Text size against fixed px.** Row heights and icons in px do not scale,
  which is intended (targets stay ≥ 44 px). Text in `rem` grows. Extra large
  at 320 px must still pass the reflow probe; names already move to two lines
  in Phase 2.
- **Android back.** History entries for modals interact with React Router and
  with the scroll restoration (MEMORY: React Query / scroll trap).
  - Closing by route change must not leave orphan entries.
  - Must be checked on the real phone, standalone PWA included.
- **Translucent nav.** Contrast depends on what scrolls behind it. Keep the
  ≥ 88 % opacity rule from UX-012 and cover it with an axe scene with content
  under the bar.
- **CI time.** The dark pass adds about 1.7 min to the E2E job, about 10.5 min
  in total. That is acceptable; it can be split by project if it grows.
- **Earlier decisions overturned:**
  - nav labels and completing by swipe only (`mobile-routines-visual-polish.md`);
  - trash per row.
  - Each is recorded in its phase's plan, so a later reader does not «fix» it
    back.
- **Order with T124–T131.** If T129 ships before Phase 5, its undo toast is
  migrated in Phase 5. Undo durations change, and specs that wait for the
  toast to disappear must use the new timing.

## Open design decisions

None blocking. Details to confirm when each phase's tasks are written:

1. The exact scale values (12/14/16/18/22/28) and text-size steps
   (100/112.5/125 %). Proposed above, and verified against reflow in Phase 1.
2. Two-column desktop for Today → Routine, or only for Inventory → Product
   (Phase 6).
