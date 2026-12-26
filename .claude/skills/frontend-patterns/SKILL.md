---
name: frontend-patterns
description: Frontend architecture patterns and conventions for Nudge. Use when creating or modifying React components, pages, API calls, i18n, or CSS modules. Triggers when working on frontend code or when the user asks about frontend conventions.
---

# Frontend Patterns — Nudge

## Reuse first — never define the same thing twice

The single most important rule in this codebase: **if a style, component,
hook, or utility with the same intent already exists, consume it. Do not
re-implement. Do not duplicate.**

The corollary: **when designing something new, think abstract → concrete.**
If the thing has reuse potential (it is a modal frame, a date formatter,
an escape-key handler), build the primitive first and use it from the
concrete consumer. Don't write 5 local copies and "refactor later" — the
"later" never comes, and the drift becomes a full-day sweep (see
`docs/plans/frontend-homogenization.md`).

### Pre-write checklist

Before creating ANY new frontend code, grep the layers below in this order
and extend / consume what matches. If nothing matches, decide whether this
belongs in the shared layer (most things with ≥ 2 future consumers do) or
is a true page-specific one-off.

1. **Design tokens** — `src/index.css` (`--c-*`, `--shadow-*`, `--radius-*`,
   `--transition`). Never hardcode a color, shadow, radius, or transition
   that maps to an existing token.
2. **Shared CSS classes** — `src/styles/{buttons,cards,forms,layout}.module.css`,
   one file per family (T045 split the old `shared.module.css`; no class was
   renamed). Buttons (`.btn` + `.primary`/`.secondary`/`.text`/`.danger`,
   `.icon` + modifiers, `.hit`; T150), cards and status dots, forms (`.input`,
   `.formSection*`, `.formChip*`, `.formToggle*`, `.formFooter`,
   `.lockedInput`, `.error`), layout (overlays, modal boxes, typography:
   `.pageTitle`, `.sectionTitle`, `.helpText`, `.muted`).
   `src/test/cssModuleReferences.test.js` fails the build if a component
   references a class its stylesheet does not define — moving a class
   between these files is otherwise a silent, unstyled failure.
3. **Shared components** — `src/components/`. Notable primitives:
   `ModalFrame`, `Icon`, `AlertBanner`, `OfflineBanner`, `Toast`,
   `SharePopover`, `ShareWithSection`, `IntervalPicker`, `DateRangePicker`, `FormActions`,
   `Combobox`, `PendingBadge`.
4. **Shared hooks** — `src/hooks/`. `useOverlay`, `useKeyboardOpen`, TanStack Query data hooks
   (`useRoutines`, `useStock`, `useMe`…), `useEscapeKey`,
   `useClickOutside`, `useServerReachable`, `usePushStatus`,
   `useOfflineMutation`.
5. **Shared utils** — `src/utils/`. `cx` (classnames), `time`
   (`formatShortDate`, `formatAbsoluteDate`, `formatRelativeTime`,
   `getLocale`), `number` (`parseIntSafe`), `interval` (`hoursToHuman`,
   `toHours`), `push`, `auth`.

When a new helper fits conceptually into an existing module, add it there
(a new date helper joins `utils/time.js`, not a new `utils/date.js`).

### The 1 / 2 / 3 rule

- **1 occurrence**: local code is fine.
- **2 occurrences**: acceptable only if disparate intent. If the intent
  matches, extract before the second lands.
- **3 occurrences**: technical debt. Must extract before merging the third.

This is the concretization of CLAUDE.md's "three similar lines is better
than a premature abstraction" — the third occurrence is where the pattern
has proven itself and the abstraction earns its keep.

### When NOT to abstract

- Single usage with no visible future twin → keep local.
- Superficially similar but semantically different (two buttons that share
  padding but mean different things) → extract **shape**, not **context**.
  The shape goes to shared; the context stays local.
- The abstraction needs to grow 4 props and 3 if-branches to fit every
  consumer → it's the wrong shape. Split it, or inline.

### Concrete examples already applied in this repo

- **`<ModalFrame>`** (`components/ModalFrame.jsx`) replaces 5 copies of
  overlay + modalBox + Escape handler + click-outside that used to live
  in `ConfirmModal`, `ShareModal`, `GroupPickerModal`, `LotSelectionModal`,
  `ChangePasswordModal`. New modals always go through it.
- **`useEscapeKey` / `useClickOutside`** (`hooks/`) — one hook instead of
  the same `useEffect` scaffolding in every modal/popover.
- **`formatShortDate`** (`utils/time.js`) — consolidates the
  `formatDepletionDate` that used to be triple-copied across `StockCard`,
  `StockDetailPage`, `InventoryPage`.
- **`useFieldDisclosure`** (`hooks/`) — the "quantity and expiry always,
  batch and serial behind `+ campos`" rule, owned once and reused by
  `AddLotForm` and `StockFormPage`'s batch rows. `+ campos` reveals
  *whatever is folded at that moment*, one field or two, read at press
  time. A second copy of this state machine is the thing to avoid.
- **Button system** (`styles/buttons.module.css`, T150) — five variants on
  one base: `cx(buttons.btn, buttons.primary | secondary | text | danger)`
  (`danger` + `filled` is the final confirmation in a modal), and
  `buttons.icon` for icon-only buttons with modifiers `outlined`,
  `iconFilled` (the «+» and «Consume 1»), `iconDanger`, `iconSuccess`.
  Every target is ≥ 44×44: text buttons by `min-height`, icon buttons by
  their 44 px box. A page control that is small on purpose (chip, close ×,
  password eye) keeps its size and takes `buttons.hit`, an invisible 44×44
  area — keep its neighbours far enough that the areas do not overlap, and
  remember an `overflow` ancestor clips it. Disabled is `buttons.disabled`
  (or `disabledText` for non-buttons); pressed never uses opacity. No page
  defines its own button look: modals, forms and headers all use these.
- **`IconChip`** (`components/IconChip.jsx`) — a status chip that shows only
  its icon and unfolds its text on tap, hover (devices that can hover) or
  keyboard focus; the text stays in the DOM as its accessible name. The tone
  class comes from the caller: green good, amber warning, red problem.
- **`--shadow-sm/md/lg` and `--radius-sm/lg/xl/xxl`** tokens in
  `index.css` — no more raw `0 6px 20px rgba(...)` or `border-radius:
  12px` in module CSS.

These are the kind of wins to protect. If you find yourself writing
something that could be one of these — stop, find the existing primitive
or propose it first.

## Architecture

- **Vite + React** SPA with CSS Modules (`.module.css`)
- **PWA** via `vite-plugin-pwa` with `injectManifest` strategy
- **Routing**: React Router v6 (`frontend/src/App.jsx`)
- **Auth**: JWT stored in `localStorage`, managed by `AuthContext`
- **i18n**: `react-i18next` with JSON translation files in `src/i18n/`
- **API client**: custom fetch wrapper in `src/api/client.js`
- **Icons**: `lucide-react` — use named imports: `import { Plus, X, ChevronDown } from 'lucide-react'`

## API client

All API calls go through `src/api/client.js`:

```js
import { api } from '../api/client'

const res = await api.get('/auth/me/')
const res = await api.post('/push/subscribe/', { endpoint, keys })
const res = await api.patch('/auth/me/', { timezone: 'Europe/Madrid' })
const res = await api.delete('/push/unsubscribe/', { endpoint })
```

- `BASE_URL` defaults to `/api` — paths are relative (e.g., `/auth/me/` becomes `/api/auth/me/`)
- Auto-refreshes JWT on 401 using a mutex to prevent duplicate refresh requests
- Always include trailing slashes in paths (Django requires them)
- **Queries and the server being down**: TanStack's online state follows `offline/reachability.js`.
  Leave `networkMode` unset on a new query: `NudgeQueryClient` keeps one that has data from
  refetching while the server is unreachable (the service worker's copy would overwrite queued
  changes) and lets one with nothing fetch. Set `networkMode: 'always'` only for what boot needs
  (`['me']`). A screen whose data may be missing offline renders through `QueryHandler`, or shows
  `OfflineLockedPlaceholder` itself. An optimistic update must patch every cache that shows the
  item (list, detail, dashboard): nothing refetches them until the server answers.
- Backend refusals with a `code` (`insufficient_stock`, …) map to i18n keys in
  `ERROR_CODE_I18N_KEYS` (`src/utils/errors.js`). Show them through
  `errorToastMessage(err, t, fallbackKey)` (toasts and inline errors) or
  `queueErrorMessage(entry, t)` (offline-queue entries). A new code that can come
  back from a queueable mutation needs an entry there, otherwise PendingBadge
  shows the raw code.

## CSS conventions

- Use CSS Modules: `import s from './MyComponent.module.css'`
- Shared styles in `src/styles/{buttons,cards,forms,layout}.module.css`
- Design tokens as CSS custom properties in `src/index.css` (values and roles: "Visual system" below).
- Use `cx()` utility (`src/utils/cx.js`) for conditional classes
- **Never use `--c-accent`, `--c-muted`, `--c-delete` or `--c-radius-md`**: they are not defined.

### Layout

- All page containers: `max-width: 600px` (enforced in `Layout.module.css`)
- Page top bar: use `shared.topBar` (flex, space-between, `margin-bottom: 1.5rem`)

## Visual system

Nudge's own system, written in its tokens (`src/index.css`). It follows the same principles as the
template the project shares its palette with (`fastapi-react-template`), and keeps a few
exceptions of its own for now. Built up in T145 (colour roles), T146 (type scale), T147 (dark theme),
T150 (buttons and hit areas) and T153 («Edit» mode).

### Tokens

| Token | Light | Dark | Use |
|-------|-------|------|-----|
| `--c-primary` | `#454961` | `#b9bde0` | Fills and control edges only (buttons, checked controls, the global focus outline), never text |
| `--c-on-primary` | `#ffffff` | `#1d2029` | Text and icons on a primary fill |
| `--c-text-accent` | `#454961` | `#e6e7ef` | Accent text (links, selected labels) |
| `--c-brand` / `--c-brand-text` | `#fcd34d` / `#78350f` | same | The brand: logo and the pending dot (exception, below) |
| `--c-danger` / `--c-on-danger` | `#9f1239` / `#ffffff` | `#f87171` / `#14161d` | Errors, destructive actions |
| `--c-success` / `--c-on-success` | `#0f766e` / `#ffffff` | `#2dd4bf` / `#14161d` | Confirmations, done states |
| `--c-warning`, `--c-warning-text` | `#fcd34d`, `#a16207` | `#fcd34d` (text) | Expiry and low-stock warnings |
| `--c-bg` | `#fafafa` | `#14161d` | Page |
| `--c-surface` | `#ffffff` | `#1d2029` | Cards, inputs, sheets, the bottom bar |
| `--c-text` / `--c-text-2` / `--c-text-3` | `#454961` / `#575c75` / `#63677a` | `#e6e7ef` / `#b8bccc` / `#9a9fb2` | Body, secondary, tertiary text |
| `--c-border` | `#e4e4e7` | `#343849` | Card and divider borders |
| `--c-outline` | `#8a8ea1` | `#6f7590` | Control borders (3:1 against the page) |
| `--c-ring` | `#7d8197` | `#8e93a6` | Focus shadow on inputs (`--shadow-focus` in `forms.module.css` and the login page; the search bar) |
| `--c-pressed` | primary mixed 82 % with black | primary mixed 78 % with white | Pressed state (never opacity) |
| `--c-nav-active` | `#454961` | `#2a2e42` | Dark navy fills that must stay dark in dark mode: notices, the stock row's swipe, pending actions. Not the bottom nav, whose pill is `--c-primary` |

Dark values live in **two identical blocks** (the system-dark media query and
`[data-theme='dark']`); a new light token needs its dark value in both, or
`src/test/darkTheme.test.js` fails.

**Type**: every `font-size` is a `--fs-*` token in rem: `--fs-xs` 0.75, `--fs-sm` 0.875, `--fs-md` 1,
`--fs-lg` 1.125, `--fs-xl` 1.375. Never a literal size, never below 12 px; widths that hold text are in
rem too, so «Text size» scales them.

**Buttons** (T150): `cx(buttons.btn, buttons.primary | secondary | text | danger [+ filled])`; icon
buttons `buttons.icon` (44 × 44) with `outlined | iconFilled | iconDanger | iconSuccess`; a control
that is small on purpose takes `buttons.hit` (an invisible 44 × 44 `::after`). Disabled =
`buttons.disabled` (own fill), or `buttons.disabledText` for non-buttons.

### Rules nudge follows

- **Contrast**: 4.5:1 for text and 3:1 for controls and focus indicators, in light and dark. A new
  token pair is checked in both schemes.
- **Focus**: always visible: the global `:focus-visible` is a 2 px `--c-primary` outline with a 2 px
  offset (`index.css`); inputs add the `--shadow-focus` ring. Never removed without a replacement.
- **Targets**: 44 × 44 px minimum (`buttons.icon`, `buttons.hit`); neighbours never overlap their
  areas.
- **Copy**: sentence case; a button says what happens and the toast echoes it; errors say what
  happened and what to do; no all-caps labels in new UI.
- **Progressive disclosure**: pages show content read-only; per-row destructive actions only exist
  in «Edit» mode (`useEditMode` + `EditToggle`); rare actions live in the «More» menu
  (`OverflowMenu`); forms open in `ModalFrame`.
- **Motion**: only in answer to an action (opening, swiping, confirming); `prefers-reduced-motion`
  respected everywhere. Every CSS `animation` needs a twin with `animation: none` in a
  `@media (prefers-reduced-motion: reduce)` block of the same file (the spinner excepted);
  `src/test/reducedMotion.test.js` fails otherwise (#168).
- **Headings**: one h1 per page and per state that replaces it (error, not found, offline
  placeholder, login while loading); section titles are h2, never `<p>` (#169).
- **Reflow**: every screen fits 320 px with Extra large text, with nothing truncated (check a
  contact sheet, not only `scrollWidth`).

### Exceptions kept for now

- **The fuel-gauge dial's labels** (`FuelGauge`, T242: R ¼ ½ ¾ F) are SVG text sized by the
  dial's viewBox, not `--fs-*` tokens: they scale with the dial (max 16 rem), not with «Text size».
  The level is also the slider's `aria-valuetext`; checked readable at 320 px with Extra large text.

Decided with the user on 2026-11-28: these depart from the template's system and stay until a future
redesign. The full inventory is `docs/design/template-differences.md` (phase 3, 2026-12-05). It
lists every departure with its location and count, marked "keep for now" or "problem", plus the
impact verdict. The problems are issues #163–#173: read the document before touching any of these
areas.

- **Amber beyond the brand mark**: `--c-brand` on the pending dot (`cards.dotBrand`), including the
  bottom nav's Routines icon when another tab is current, and its Settings icon for administrators
  while somebody waits for approval. Also kept, after the screen pass:
  - the «View» CTA and its icons on the dark navy notices (`Notice`, `PendingActions`), where a
    primary button would vanish;
  - amber as "consume one unit" (the consume arrow, the armed swipe, History's consumption border);
  - the install sheet's step numbers.

  Warning surfaces take `--c-warning`, not `--c-brand` (#173).
- **Card shadows**: `--shadow-card` (and the `--shadow-*` scale) on surfaces; the template separates
  surfaces with borders and keeps shadows for floating layers.
- **Radius scale**: `--radius-sm` 4 px to `--radius-xxl` 12 px; the template uses 6 px for controls
  and 8 px for surfaces.

### Bottom nav

`Layout.jsx` (T229, the template's `BottomNav` mechanics): `nav[aria-label] > ul > li > (a | button)`.
The current tab (`data-current`, `aria-current="page"`) is a pill with icon and label; the others show
only their icon, and their label stays in the DOM as the accessible name. One pill for the bar: the
list's `::before`, anchored to the current tab (`anchor-name: --current-tab`), slid by
`useSlidingPill` with the Web Animations API (`pseudoElement: '::before'`, 200 ms `ease`, the same as
the labels). Without anchor support the current tab paints its own pill. Colours: pill `--c-primary`,
icon and label on it `--c-on-primary`, inactive icons `--c-text-2`; the filled icons' cut-outs
(`.icon-cut`) follow the pill. Reduced motion: no slide, no transitions. Forced colours: a `CanvasText`
border on the current tab. Sizes in rem: four tabs fit at 320 px with Extra large text, checked in
`e2e/tests/bottomnav-visual.spec.js`.

### New screens and visual changes

Follow this section and the `frontend-design` skill's process (plan → review → build → critique), and
read the matching `modern-web-guidance` guides first. Critique with screenshots of the dev stack in
light, dark and at 320 px with Extra large text before calling the work done. The a11y gate
(`e2e/tests/a11y-<pass>.spec.js`, three passes: m412, d1280, m412dark) must stay green.

### Inputs

- Always use `background: var(--c-surface)` (never `var(--c-bg)` or `white`)
- Use `shared.input` for standard text inputs

### Spinner (loading state)

Use `shared.spinner` div with `data-testid="spinner"`:

```jsx
<div className={shared.spinner} data-testid="spinner" />
```

Tests must query by `data-testid="spinner"`, NOT by "Loading…" text.

## i18n

Three languages: `en`, `es`, `gl`. Translation files in `src/i18n/`.
Always use translation keys, never hardcode user-facing strings:

```jsx
const { t } = useTranslation()
<button>{t('settings.saveChanges')}</button>
```

When adding a feature, add keys to ALL three JSON files.

## Component patterns

### Pages

Pages live in `src/pages/`. Each page is a default export function component.
Tests in `src/pages/__tests__/`.

### Shared components

In `src/components/`. Each has its own `.module.css`.
Tests in `src/components/__tests__/`.

### Modal pattern

Every modal goes through `ModalFrame`. It owns the scrim, the box, the close
button, focus, Escape and Android «back»:

```jsx
<ModalFrame onClose={onClose} title={t('...')} subtitle={t('...')} dirty={hasTypedText}>
  {/* content */}
  <FormActions>
    <button type="button" className={cx(buttons.btn, buttons.secondary)}>…</button>
    <button type="submit" className={cx(buttons.btn, buttons.primary)}>…</button>
  </FormActions>
</ModalFrame>
```

- **`showClose={false}`** only where a visible «Cancel» is already the way out
  (`ConfirmModal`). Everywhere else the frame draws a 44 px ✕. Never draw your own.
- **`dirty`**: the modal holds typed content, so a tap on the scrim does not
  close it. Back, ✕ and Escape still do.
- **`variant`**: `box` (default), `framed` (the children draw header and footer;
  pass `labelledBy`) or `sheet` (anchored to the bottom).
- Focus enters the dialog, Tab cycles inside it, and it returns to the trigger.

### Overlays and Android back (`useOverlay`)

Anything that floats over a page registers with `useOverlay({ open, onClose })`:
only the top overlay answers Escape and «back». `ModalFrame` already does it.
Each overlay adds one history entry at the same URL, so:

- effects must key on `location.pathname`, never on `location.key`;
- anything rendering a modal needs a router, in tests too;
- `OverlayHistory` (in `App.jsx`) skips the entries of closed overlays.

### Form actions, errors and autofocus

- **`FormActions`**: secondary on the left, primary on the right, written in that
  order. `fill` for equal widths, `inset` for page forms under `.formSection`.
- **Failed submit**: `showInvalid(formEl, () => setErrors(err))` (`utils/forms.js`)
  renders the errors and moves focus to the first `data-invalid="true"`.
  `FormField` marks itself when it has an `error`; an error with no single field
  marks its message with `tabIndex={-1}`.
- **Autofocus**: `autoFocus={shouldAutoFocus()}`, so a touch screen does not open
  the keyboard over the buttons. A bare `autoFocus` is only for a field the user
  has just asked to edit (inline rename, note editor).
- **Keyboard**: `useKeyboardOpen` hides the bottom bar and sets `--nav-h` to 0.

### Selectable list items (radio / multi-select)

Used in LotSelectionModal, GroupPickerModal, ShareModal. Standard row:

```css
.item {
  display: flex; align-items: center; gap: 0.6rem;
  padding: 0.55rem 0.75rem;
  border: 1px solid var(--c-border); border-radius: 8px;
  cursor: pointer; user-select: none;
  transition: border-color 0.12s, background 0.12s;
}
.item:hover { border-color: var(--c-primary); }

/* Radio (single-select): tinted background */
.itemSelected { border-color: var(--c-primary); background: color-mix(in srgb, var(--c-primary) 8%, transparent); }

/* Toggle (multi-select): full primary fill */
.itemSelected { border-color: var(--c-primary); background: var(--c-primary); }
.itemSelected .name { color: var(--c-surface); font-weight: 600; }
```

Radio indicator dot:

```css
.radio {
  width: 1.75rem; height: 1.75rem;
  border: 2px solid var(--c-border); border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: 1.1rem; color: var(--c-primary); flex-shrink: 0;
}
.itemSelected .radio { border-color: var(--c-primary); }
```

### Active-state buttons (share / group tag)

Buttons that reflect an active/assigned state use opacity:

```css
.btn { opacity: 0.3; }
.btnActive { opacity: 1; }
```

### Testing

- **Vitest** + **React Testing Library** + **MSW** (Mock Service Worker)
- Render helper: `renderWithProviders()` from `src/test/helpers.jsx`
  (wraps with Router, AuthContext, i18n)
- MSW handlers in `src/test/mocks/handlers.js`
- Mock user has `timezone: 'Europe/Madrid'`, `language: 'en'`

### Required for every new frontend feature

1. **Add MSW handlers** for any new API endpoints in `src/test/mocks/handlers.js`.
2. **Write new tests** in the relevant `__tests__/` file covering: renders correctly,
   user interactions (clicks, form submits), error states, loading states, and any
   conditional rendering logic.
3. **Run the full suite** and confirm no regressions.
4. **Update `frontend-patterns` SKILL.md** if a new pattern or convention is introduced.

### Native `<select>` scroll quirk

Safari and some browsers don't auto-scroll a `<select size=N>` to show the
selected `<option>`. Fix with a `useEffect` + `useRef`:

```jsx
useEffect(() => {
  const el = selectRef.current
  if (!el) return
  const raf = requestAnimationFrame(() => {
    const idx = options.indexOf(selectedValue)
    if (idx >= 0) el.selectedIndex = idx
  })
  return () => cancelAnimationFrame(raf)
}, [selectedValue, options])
```

`requestAnimationFrame` is needed for client-side navigation timing.

## Testing caveats

- jsdom (used by Vitest) does NOT implement `scrollIntoView`, `IntersectionObserver`,
  or other layout APIs. Guard these calls or use `requestAnimationFrame` wrappers.
- Push notification tests mock `navigator.serviceWorker.ready` — the real SW is not
  available in jsdom.
- Frontend test helpers are in `frontend/src/test/helpers.jsx` with MSW handlers in
  `frontend/src/test/mocks/handlers.js`.

## Service Worker

`src/sw.js` handles push notification events (`push`, `notificationclick`).
In dev mode, VitePWA serves it as a module at `/dev-sw.js?dev-sw`.
`devOptions` in `vite.config.js` must be `enabled: true` for push to work in dev.
In production, it's bundled as a classic script at `/sw.js`.
