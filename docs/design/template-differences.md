# Differences from the template's visual system

Template: cibrandocampo/fastapi-react-template @ a189c44 (2026-11-26), read on 2026-12-05. Its rules:
`.claude/skills/frontend-patterns/SKILL.md` ("Accessibility (WCAG 2.2 AA)", "Visual system (T015)",
"Navigation and app shell (T009)"), `frontend/src/theme.js` and `frontend/src/styles/base.css`.
nudge's own rules and recorded exceptions: `.claude/skills/frontend-patterns/SKILL.md`, "Visual system".

Each departure is marked:
- **keep for now**: a recorded decision, or a difference with no cost to users. It stays until a redesign.
- **problem**: worth fixing. It gets a GitHub issue (see "Issues").
- **open**: to be decided in the screen pass. None is left: each one now says "(screen pass)" next to
  its final mark.

Every count comes from the command quoted with it. The commands run from the repository root.

## Impact verdict

**nudge is close to the template in its tokens and far from it in a few systematic habits.** The palette
is the template's source, and 11 of the 14 colour roles the template defines have the same values (the other three differ by a shade). The departures are
habits applied across the stylesheets. If every "keep for now" exception were dropped, the template's
rules would touch **31 of the 58 stylesheets**, or 45 counting the font-weight sweep, by area (counts from the commands in each section;
`docs/tasks/evidence/T233/impact.txt`, local):

| Area | What would change | Size |
|------|-------------------|------|
| Elevation | `--shadow-card` → borders on surfaces | 12 files, 12 declarations |
| Shape | the 4, 10 and 12 px radii → 6 and 8 px | 9 files, 17 uses, plus 2 literals |
| Brand amber | amber off everything but the logo: the pending dot, the notices' CTA, the consume marker, the install sheet (and the warning fill and flash, already #173, #168) | 10 files, 16 uses |
| Type | page title to 1.75 rem; weights to one heading weight | 1 rule; 90 weight declarations in 40 files (a sweep, not a redesign) |
| Case | sentence case | 3 files, 10 call sites in 7 components (already #170) |
| Tokens | body text to `#2a2e42`, on-filled dark to `#14161d` | 2 values in the 3 token blocks of `index.css` |
| Layout | the 600 px column and 48 px header → 1080 px and 56 px | 2 files, but every screen's composition at desktop width |

**Sizing**: a token pass (one file) plus a mechanical sweep of 31 to 45 stylesheets, with no change to
components or behaviour. The exception is the desktop layout, which is a design decision, not a
sweep. The real work is not visual: **11 issues** (#163–#173) cover what users would notice. Six are
bugs, mostly accessibility: reflow, dialog naming, toast timing, unannounced errors, reduced motion and
headings. They should be fixed before a redesign, whatever it decides.

**A future redesign would have to decide**: borders or shadows for surfaces; whether amber keeps any
role beyond the brand mark (consume, the notices' CTA); the radius scale; the desktop layout (a
phone-first column or the template's 1080 px container); body text in the primary navy or the darker
template colour.

## Departures

### Tokens

nudge's palette is the template's source, so most values match. Where they differ:

| Token | Template (light / dark) | nudge (light / dark) | Mark |
|-------|-------------------------|----------------------|------|
| Body text | `#2a2e42` / `#e6e7ef` | `--c-text` `#454961` / `#e6e7ef` | **keep for now** (screen pass): body text in the primary navy reads as text, not as a control, because controls carry fills, borders or chevrons. Both pass ≥ 8:1 |
| Dimmed text | `#575c75` / `#9a9fb2` | `--c-text-2` `#575c75` / `#b8bccc`, plus `--c-text-3` `#63677a` / `#9a9fb2` | **keep for now**: nudge has three text levels where the template has two; the template's dark dimmed is nudge's tertiary. All pass AA |
| On-filled (dark) | `#14161d` | `--c-on-primary` `#1d2029` | **keep for now**: 8.85:1 vs 9.5:1, no visible difference |
| Warning hue | slate, red, teal, gray only; "Mantine's other colours (yellow, blue…) are not used" | `--c-warning*` (amber) | **keep for now**: status palette U (teal / amber / crimson, chosen 2026-11-18 for deuteranopia, `MEMORY.md`) |
| Shared hue | same rule | `--c-shared` (indigo `#4a56a1` / `#a5b4fc`) | **keep for now** (screen pass): it marks "shared" only (people icon, the routine border in History), next to an icon. Never alone, and it passes AA |
| Extra roles | — | `--c-nav-active`, `--c-text-accent`, the `*-container` pairs, `--c-border-inner` | **keep for now**: roles the template does not need (status containers, dark navy fills); all checked in the a11y gate |

Full side-by-side table: `docs/tasks/evidence/T231/tokens.md` (local).

### Brand amber

> Brand (amber): the brand mark only — never actions or page text.

`grep -rn 'c-brand)' frontend/src --include=*.css` → 17 uses in 11 files. nudge's recorded exception
("Amber beyond the brand mark") covers only the pending dot. Real uses besides the brand mark itself
(`Header.module.css:27`, see "Rules nudge follows"):

| Use | Files | Mark |
|-----|-------|------|
| Pending dot (routines due, nav, pending badge) | `cards.module.css`, `PendingBadge.module.css` | **keep for now** (recorded exception) |
| **Action buttons**: the «View» button of notices and pending actions (amber fill, navy text) | `Notice.module.css:115`, `PendingActions.module.css:88` | **keep for now** (screen pass): the notice is the dark navy fill (`--c-nav-active`), so a primary button would vanish into it, and the amber «View» is the only CTA on it. Record it in the exception (T233) |
| Icons and emphasis inside notices | `Notice.module.css:98`, `PendingActions.module.css:25,79` | **keep for now**, with the action buttons |
| Warning banner fill | `AlertBanner.module.css:14` (Settings, Groups) | **problem** (#173): the meaning is "warning", and `--c-warning` has the same value (`#fcd34d`). Use the warning token, so the brand colour stays the brand. No visual change |
| Consumption marker | `HistoryEntryCard.module.css:22` (left border), `buttons.module.css:249` (the consume arrow), `StockRow.module.css:41,48` (armed swipe) | **keep for now** (screen pass): amber has meant "consume one unit" since the swipe-to-consume work, consistent across the three. Record it in the exception (T233) |
| Install sheet step numbers | `InstallSheet.module.css:27` | **keep for now** (screen pass): decorative step numbers in the install sheet, with brand text on them. Record it in the exception (T233) |
| Attention flash on Settings | `SettingsPage.module.css:40` | **problem** (#168) (see Motion) |

The recorded exception is narrower than the code: whatever the screen pass keeps has to be written
into it.

### Type

> h1 1.75 rem, h2 1.375 rem, h3 1.125 rem, weight 650; sentence case; no all-caps labels.

| Item | nudge | Mark |
|------|-------|------|
| Page title | `layout.pageTitle` at `--fs-xl` (1.375 rem): the template's h2 size | **keep for now** (screen pass): at 320 px with Extra large text, a 1.75 rem title would wrap «Inventory» next to its two buttons |
| Weights | `grep -rn 'font-weight: *[0-9]*' frontend/src --include=*.css \| sed 's/.*font-weight: *//' \| sort \| uniq -c` → 400 ×3, 500 ×28, 600 ×47, 700 ×12. No 650 | **keep for now**: a scale of its own, with no cost to users |
| **All-caps labels** | `grep -rn 'text-transform: *uppercase' frontend/src` → 4 rules. One is the shared `layout.sectionTitle` (`styles/layout.module.css:118`), used at 10 call sites (`grep -rn "layout.sectionTitle" frontend/src --include=*.jsx`; `LeafletAccordion` has a class of its own with the same name): Today's section headers, History's day headers, routine detail, product detail (lots, recent consumption, add batch), Settings' section titles, the regulatory section. The others: `ConflictModal.module.css:63` (`.diffField`) and `:78` (`.diffLabel`), the field and version labels of the conflict comparison, and `RegulatoryAlerts.module.css:37`. None is a badge: the template's "badges are sentence case" has no counterpart to break here | **problem** (#170): the template's rule and nudge's own ("no all-caps labels in new UI") |

### Headings

> Pages start with an h1.

`grep -rL '<h1' frontend/src/pages/*.jsx` → `LoginPage.jsx`, `StockDetailPage.jsx`.

| Page | nudge | Mark |
|------|-------|------|
| Product detail | No heading at all. The product name is a `<span>` inside the header card (`StockDetailPage.jsx:347`), and the first headings are the section titles, which are `<p>` | **problem** (#169): no h1, no way to jump to the product by heading (WCAG 1.3.1, 2.4.6) |
| Login | Starts at h2 (`LoginPage.jsx:183–273`); the brand is the top element | **problem** (#169): no h1 on the first screen |
| Section titles | `layout.sectionTitle` is a heading only on Today (`DashboardPage.jsx:222`, h2) and routine detail (`RoutineDetailPage.jsx:488`, h3). Elsewhere it is plain text: `<p>` on product detail (`StockDetailPage.jsx:480,510`), History (`HistoryPage.jsx:232`), Settings (`SettingsPage.jsx:773`) and the add-batch form (`AddLotForm.jsx:268,302`), and `<span>`/`<p>` in the regulatory section (`RegulatoryInfoSection.jsx:114,118`) | **problem** (#169), with the two above: the same visual title is a heading on two screens and plain text on the rest |

### Layout

> The app uses a 56 px top bar with a bottom border and content in a 1080 px container, left-aligned.

`grep -n -- '--header-h' frontend/src/index.css` → `--header-h: 48px` (line 77);
`grep -n 'max-width' frontend/src/components/Layout.module.css` → the content is `max-width: 600px`,
centred (line 10), and the nav's list `480px` (line 41). **Keep for now**: nudge is a phone-first PWA. A
600 px reading column keeps the cards and rows at a usable width on a desktop, and its 48 px header fits
the same phone screens. The template's 1080 px container serves tables of users, which nudge does not
have. The desktop pass of T232 checks that the narrow column does not look broken at 1280 px.

### Links

> Standalone links are underlined.

`index.css:234` sets `a { color: inherit; }` and no underline. `grep -rn 'text-decoration' frontend/src --include=*.css`
→ underline in 4 places only (`LoginPage.module.css:76`, `StockFormPage.module.css:97`,
`LeafletAccordion.module.css:137`, `AddLotForm.module.css:53`). Most links in nudge are rows, cards or
buttons (`BackLink` is a text button). **Keep for now** (screen pass): no standalone text link reads as plain text. Back links are text
buttons with an arrow, and «Manage» sits in the chip row as a control.

### Shape

> Radius 6 px for controls, 8 px for surfaces.

`grep -rno 'var(--radius[a-z-]*)' frontend/src --include=*.css | sed 's/.*var(//; s/)//' | sort | uniq -c`
→ `--radius-sm` 4 px ×8, `--radius` 6 px ×25, `--radius-lg` 8 px ×30, `--radius-xl` 10 px ×3,
`--radius-xxl` 12 px ×6. Two literals bypass the scale: `LotRow.module.css:153` (4 px) and
`InventorySearchBar.module.css:33` (8 px). **Keep for now** (recorded exception "Radius scale"). The
literals should become tokens whenever those files are touched.

### Elevation

> Borders separate surfaces; shadows only on floating layers (menus, notifications).

`grep -rno 'var(--shadow-[a-z]*)' frontend/src --include=*.css | sed 's/.*var(//; s/)//' | sort | uniq -c`
→ `--shadow-card` ×12, `--shadow-md` ×5, `--shadow-sm` ×2, `--shadow-lg` ×2, `--shadow-xs` ×1,
`--shadow-focus` ×2. Every `--shadow-card` use sits on a surface: routine cards, inventory rows, settings
cards, forms, the login card, empty cards, the regulatory section, pending actions, the add-batch form.
`md`, `sm` and `lg` sit on floating layers (toasts, menus, combobox, date picker, sheets, modal), as
the template does. `--shadow-xs` is the switch thumb. **Keep for now** (recorded exception "Card
shadows"): 12 surfaces would move to borders.

### Motion

> None decorative; transitions only on what the user opened, plus the bottom navigation; reduced
> motion respected.

`grep -rn '@keyframes' frontend/src --include=*.css` → 12 animations. Files with an animation and no
`prefers-reduced-motion` rule (`for f in $(grep -rl 'animation:' frontend/src --include=*.css); do grep -q 'prefers-reduced-motion' $f || echo $f; done`):

| File | Animation | Mark |
|------|-----------|------|
| `pages/SettingsPage.module.css` | `sectionFlash`, 1.2 s amber flash on the card reached from the push banner | **problem** (#168): decorative and not guarded |
| `styles/layout.module.css` | `sheetSlide`, `sheetFade` (modal and sheet opening), `spin` (spinner) | **problem** (#168): what the user opened may animate, but it must honour reduced motion. The spinner is the accepted exception (it shows progress) |
| `components/PendingBadge.module.css`, `components/SyncStatusBadge.module.css` | `pulse` / `syncPulse`, infinite, while a change is syncing | **problem** (#168) (screen pass): no reduced-motion guard, and "syncing" lasts as long as the request, more than 5 s on a slow network. Stop the pulse under `prefers-reduced-motion` |
| `components/Toast.module.css` | `slideUp` on each toast | **problem** (#168): not guarded |

There is no global reduced-motion rule (`grep -rn 'prefers-reduced-motion' frontend/src/index.css` is
empty). JavaScript checks it in the nav, swipes, haptics and form scrolling. The animations in
`RoutineCard` and `StockRow` have a guard and follow the rule. The spring easing of the nav is gone
since phase 2.

**Transitions.** `grep -rn 'transition:' frontend/src --include=*.css | wc -l` → 39 declarations in 16
files. 4 files guard them (`IconChip`, `Layout`, `RoutineCard`, `StockRow`). The other 12 do not
(`for f in $(grep -rl 'transition:' frontend/src --include=*.css); do grep -q 'prefers-reduced-motion' $f || echo $f; done`;
each declaration with its properties: `docs/tasks/evidence/T231/transitions_props.txt`, local):

| Kind | Where | Mark |
|------|-------|------|
| Colour, background, border, focus-ring, opacity or filter fades (hover, pressed, focus, state) | `index.css` (`--transition`), `buttons`, `forms` (track), `RoutineDetailPage`, `LoginPage`, `PendingBadge`, `GroupPickerModal`, `SharePopover`, `LotConsumeModal`, `ShareModal`, `Header` | **keep for now**: 150 ms state feedback, with nothing moving on screen, which reduced motion does not cover |
| Movement: the switch thumb sliding (`forms.module.css:222`) and the date picker's chevron turning (`DateRangePicker.module.css:34`) | 2 declarations | **keep for now**: 150 ms, started by the user on the control they touched, as the template allows for "what the user opened" |

### Scroll

> `scrollbar-gutter: stable` on the root.

`grep -rn 'scrollbar-gutter' frontend/src` → none. **Problem** (#173), a small one: on a desktop with classic
scrollbars, the layout shifts sideways between short and long pages. Phones are not affected.

### Colour literals

> Colours only from the tokens.

`grep -rnE '#[0-9a-fA-F]{3,8}\b' frontend/src --include=*.css --include=*.jsx | grep -v 'index.css\|__tests__'`
→ `BarcodeScannerModal.module.css:7` (`#000`) and `:28` (`#fff`), plus one comment
(`forms.module.css:45`). The plan counted four: phase 2 removed the nav's `#ffffff`. **Keep for now**:
the camera viewfinder is black with a white frame in either scheme, on purpose.

### Copy

> Plain, active, sentence case; errors say what happened and what to do.

| Item | Where | Mark |
|------|-------|------|
| ` · ` meta strings | `grep -n ' · ' frontend/src/i18n/en.json` → `card.stockDepletedLine` (127), `notice.syncErrors_one/_other` (631–632) | **problem** (#172) (screen pass): «Out of stock · Insulin pump cannulas» is metadata and reads fine. «1 change could not be saved · Review» puts a lone action word in a banner that is already a button with a chevron. Drop « · Review» from `notice.syncErrors_*` |
| Generic errors | `grep -niE 'went wrong' frontend/src/i18n/en.json` → `common.actionError` (307) «Something went wrong. Please try again.», `toast.error.generic` (496) «Something went wrong» | **problem** (#172) (screen pass): besides the generic fallback, `utils/errors.js` shows the backend `detail` verbatim (English for es/gl users), and `queueErrorMessage` shows raw text such as "HTTP 400" in the pending-actions panel |

### Progressive disclosure and forms

> Pages show content read-only; rare actions open on demand. A pencil or icon button opens the form in a
> dialog. Row actions go in one "⋯" menu (destructive last, in red, after a divider); secondary filters
> go in "Filters (n)".

| Item | nudge | Mark |
|------|-------|------|
| Row actions | Per-row destructive actions only in «Edit» mode (`useEditMode` + `EditToggle`), and rare actions in «More» (`OverflowMenu`) | **keep for now**: the same principle by another pattern, recorded in nudge's rules |
| Forms | Routine and product forms are full pages (`RoutineFormPage`, `StockFormPage`); the smaller ones open in `ModalFrame` | **keep for now**: long forms with phases, lots and a scanner do not fit a dialog on a phone |
| Filters | Inventory: visible filter chips (`CategoryChips`), not a "Filters (n)" popover | **keep for now** (screen pass): at 320 px with Extra large text the chip row scrolls sideways, a recognised pattern; the «Manage» link stays reachable |

### Dialogs

> Named close button; focus goes back to the trigger; a failed action moves focus to its error.

`ModalFrame.jsx:131,155`: the dialog and its close button are named. Focus return and the error focus
are behaviour: **problem** (#165) (screen pass). `ModalFrame` re-implements a dialog (`role="dialog"`, a manual focus trap, `Escape`, focus restore) instead of the native `<dialog>` with `showModal()`. Measured: with a modal open, scrolling over the backdrop scrolls the page behind it (0 → 600 px), and the page is not inert (`docs/tasks/evidence/T232/modal_scroll.txt`, local). See the screen pass for the confirmation dialog.

### Accessibility tooling and error announcements

> Errors in `role="alert"`, focus moved to them when an action fails. ESLint's jsx-a11y must stay clean.

| Item | nudge | Mark |
|------|-------|------|
| **jsx-a11y** | Not in the lint: `frontend/eslint.config.js` loads `@eslint/js`, `react-hooks` and `react-refresh` only (`grep -n 'jsx-a11y' frontend/eslint.config.js frontend/package.json` is empty). The template has `eslint-plugin-jsx-a11y` | **problem** (#171): missing names, invalid ARIA and click handlers on non-interactive elements are caught only at runtime, by axe on the scenes it visits |
| Form errors | `FormField.jsx:53`: `aria-invalid` + `aria-describedby` on the field, focus to the field or its message (nudge's rules); no `role="alert"` (`grep -rn 'role="alert"' frontend/src --include=*.jsx` is empty) | **problem** (#167) (screen pass): field errors follow the rule (`showInvalid` focuses the field, which carries `aria-describedby`). Submit-level errors do not: `frontend/src/pages/LoginPage.jsx:195,236,261,294` and `errors.submit` in `frontend/src/pages/StockFormPage.jsx:481` and `frontend/src/pages/RoutineFormPage.jsx:595` are a plain `<p>`, neither focused nor announced (WCAG 4.1.3) |
| **Toast region name** | `Toast.jsx:62`: `aria-label="Notifications"`, a literal in English, outside i18n. A Spanish or Galician user hears "Notifications" | **problem** (#166) |

### Icons

> `lucide-react` only; decorative icons `aria-hidden`; icon-only controls carry an `aria-label`.

nudge draws its own sprite (`grep -c '<symbol' frontend/src/assets/icons.svg` → 59 lucide-style
symbols, plus the nav's filled variants), through `Icon.jsx`. **Keep for now**: the same drawings,
inlined for an offline PWA.

### Bottom nav

Done in phase 2 (T229–T230). What is left differs on purpose: the amber pending dot, line/fill icons,
offline-locked tabs, 26 px icons, `--nav-h` in rem. **Keep for now**.

## Rules nudge follows

| Rule | Where in nudge |
|------|----------------|
| Amber on the brand mark | `Header.module.css:27` (the dot of the logo) |
| Contrast 4.5:1 text, 3:1 controls, both schemes | a11y gate (`e2e/tests/a11y.spec.js`, m412, d1280, m412dark) |
| Visible focus, 2 px outline | `index.css` `:focus-visible` (2 px `--c-primary`, 2 px offset) |
| Targets 44–48 px | `buttons.module.css:33,153–154,290–291` (`btn`, `icon`, `hit`) |
| Decorative icons hidden | `Icon.jsx:28` (`aria-hidden="true"`, `focusable="false"`) |
| Dialogs named | `ModalFrame.jsx` |
| Error toasts announced at once | `Toast.jsx:69` (`role` is `alert` for errors, `status` otherwise) |
| Bottom navigation (pill, slide, labels in the DOM, hidden with the keyboard) | `Layout.jsx` (phase 2) |
| Space under the bar, scroll padding | `index.css` (`--nav-h`, `scroll-padding-bottom`) |
| Reduced motion in JS-driven motion | `Layout.jsx`, `useSwipeAction.js`, `haptics.js`, `forms.js` |
| Shadows on floating layers | toasts, menus, combobox, date picker, sheets |

## Screen pass

Every scene of the a11y suite (`e2e/tests/a11y/scenes.js`, 51 at phone widths and 48 at desktop) was
captured at 320 px with Extra large text (light and dark), at 412 px at Normal (light and dark) and at
1280 px (light). The captures are local, in `docs/tasks/evidence/T232/` (`shots_<scheme>_<width>/`,
`sheet_*.png`). The sweep's own probe found no clipped text, overlaps or page overflow. It skips form
fields and the nav, so those were judged on the captures and measured separately. The guides read
(modern-web-guidance 1.0.2): `dialog`, `prevent-page-scroll-under-modal-dialog`, `forms`,
`accessible-error-announcement`, `navbar`, `content-first-noise-reduction`, `responsive-table`,
`persistent-toast-notifications`, `state-aware-sticky-headers`, `accessibility`, `swipe-to-remove`.

Severity: **a11y** (fails a WCAG criterion or locks someone out), **interaction** (a pattern the
guides call fragile), **copy**, **visual**. Only findings marked problem are listed with the file to
change; what looks right is not listed screen by screen.

### Settings

| Finding | Capture | Rule or guide | Severity | Mark | File |
|---------|---------|---------------|----------|------|------|
| The quiet-hours time fields cut their value at 320 px with Extra large text: 22:00, which shows as «10:00 PM», reads «10:0» | `settings__main` (320, both schemes); `time_320.png` | WCAG 1.4.10 Reflow, 1.4.4 | a11y | **problem** (#163) | `frontend/src/pages/SettingsPage.module.css` (the two-column time row) |
| The profile email overflows its box at 320 px with Extra large text (`scrollWidth` 147 > `clientWidth` 118) and runs under the edit button | `settings__main` (320); `settings_probe.txt` | WCAG 1.4.10 | a11y | **problem** (#163) | `frontend/src/pages/SettingsPage.jsx` (profile card), `SettingsPage.module.css` |

### Dialogs (`ModalFrame` and every modal)

| Finding | Capture | Rule or guide | Severity | Mark | File |
|---------|---------|---------------|----------|------|------|
| The confirmation dialog has no title, so `ModalFrame` names it `t('common.close')`: a screen reader announces "Close, dialog" for «Delete "Hidroferol drops"?». It is used by every delete confirmation (9 call sites). The initial focus goes to the box, not to the safe action | `global__confirm-modal`, `product__delete-lot-confirm` | `dialog`: name every dialog after its heading; `autofocus` on the safe action of a destructive confirmation | a11y | **problem** (#164) | `frontend/src/components/ConfirmModal.jsx`, `frontend/src/components/ModalFrame.jsx:131` |
| A hand-made dialog (`role="dialog"`, `aria-modal`, a manual focus trap, `Escape`, focus restore). The page behind scrolls under the backdrop and is not inert | `modal_scroll.txt` | `dialog` rule 1 (native `<dialog>` + `showModal()`), `prevent-page-scroll-under-modal-dialog` (mandatory `overscroll-behavior: contain`) | interaction | **problem** (#165) | `frontend/src/components/ModalFrame.jsx`, `frontend/src/styles/layout.module.css` (`.overlay`) |
| The sheet and modal entry animations ignore reduced motion | `global__install-sheet` | template's motion rule | a11y | **problem** (#168) (Motion entry) | `frontend/src/styles/layout.module.css:63,78` |

### Toasts

| Finding | Capture | Rule or guide | Severity | Mark | File |
|---------|---------|---------------|----------|------|------|
| «Undo» toasts (after confirming a routine or consuming a unit) close after 5 s with no pause on focus or hover. A keyboard, switch or screen-reader user may not reach «Undo» in time | `global__toast-success` | WCAG 2.2.1 Timing adjustable; `persistent-toast-notifications` (pause dismissal while focus is inside) | a11y | **problem** (#166) | `frontend/src/components/Toast.jsx` (`showToast` timers), `pages/DashboardPage.jsx:87`, `hooks/useConsumeOne.js:51` |
| The region and close button are named in English literals («Notifications», «Dismiss notification») for every language | `global__toast-error` | template: every control named, i18n | a11y | **problem** (#166) | `frontend/src/components/Toast.jsx:62,90` |
| `slideUp` ignores reduced motion | `global__toast-success` | `persistent-toast-notifications`: a non-animated version under `prefers-reduced-motion` | a11y | **problem** (#168) (Motion entry) | `frontend/src/components/Toast.module.css:29` |

### Login and forms

| Finding | Capture | Rule or guide | Severity | Mark | File |
|---------|---------|---------------|----------|------|------|
| «Invalid email or password.» and the other login errors are a plain `<p>`, neither announced nor focused. Submit-level form errors behave the same | `login__error` (submit-level form errors: read in the code, no scene shows one) | WCAG 4.1.3 Status messages; `accessible-error-announcement` | a11y | **problem** (#167) (Form errors entry) | `frontend/src/pages/LoginPage.jsx:195,236,261,294`, `frontend/src/pages/StockFormPage.jsx:481`, `frontend/src/pages/RoutineFormPage.jsx:595` |
| Field errors focus the field and are described by it | `stock-form__invalid` | `forms` | — | follows the rule | — |

### Today, routine detail, History

| Finding | Capture | Rule or guide | Severity | Mark | File |
|---------|---------|---------------|----------|------|------|
| Section titles in capitals (TODAY, UPCOMING, the day headers, RECENT HISTORY) | `today__main`, `history__main`, `routine__detail` | template: no all-caps labels | visual | **problem** (#170) (all-caps entry) | `frontend/src/styles/layout.module.css:118` |
| The sync-error banner «1 change could not be saved · Review» | `global__sync-errors` | template: copy | copy | **problem** (#172) (` · ` entry) | `frontend/src/i18n/{en,es,gl}.json` (`notice.syncErrors_*`) |

### Product detail and inventory

| Finding | Capture | Rule or guide | Severity | Mark | File |
|---------|---------|---------------|----------|------|------|
| No heading: the product name is a `<span>` | `product__detail` | WCAG 1.3.1, 2.4.6 | a11y | **problem** (#169) (Headings entry) | `frontend/src/pages/StockDetailPage.jsx:347` |
| The regulatory titles and the official name come in capitals from the AEMPS data, not from CSS | `product__detail` | — | — | **keep for now**: source data, shown as received | — |
| The chip row scrolls sideways at 320 px with Extra large text | `inventory__main` (320) | `content-first-noise-reduction` | — | **keep for now** (Filters entry) | — |

### Desktop (1280 px)

| Finding | Capture | Rule or guide | Severity | Mark | File |
|---------|---------|---------------|----------|------|------|
| The brand sits at the window's left edge while the content is a centred 600 px column, so the header and the page do not line up | `shots_light_1280/today__main` | template: the top bar shares the content's container | visual | **problem** (#173) | `frontend/src/components/Header.module.css`, `frontend/src/components/Layout.module.css:10` |
| The nav bar spans the window, with its tabs in a centred 480 px list | `shots_light_1280/*` | template: the same | — | follows the rule | — |

## Issues

One issue per fix, opened on 2026-12-05. Problems that one change fixes share an issue.

| Issue | Title | Label | Entries it covers |
|-------|-------|-------|-------------------|
| #163 | Settings overflows at 320 px with Extra large text: time fields and profile email | bug | Screen pass › Settings |
| #164 | Confirmation dialog is named "Close" and does not focus the safe action | bug | Screen pass › Dialogs (confirmation) |
| #165 | Use the native `<dialog>` in ModalFrame: the page scrolls and stays interactive behind modals | enhancement | Dialogs; Screen pass › Dialogs (hand-made dialog) |
| #166 | Undo toasts close in 5 s without pausing, and toast names are not translated | bug | Toast region name; Screen pass › Toasts |
| #167 | Login and form submit errors are not announced to screen readers | bug | Form errors; Screen pass › Login and forms |
| #168 | Animations ignore prefers-reduced-motion: settings flash, sheets, toasts, sync pulse | bug | Motion (animation table); Brand › Settings flash; Screen pass › Dialogs, Toasts |
| #169 | Product detail and login have no h1; section titles are not headings on most screens | bug | Headings; Screen pass › Product detail |
| #170 | All-caps section titles and labels: switch to sentence case | enhancement | Type › All-caps; Screen pass › Today |
| #171 | Add eslint-plugin-jsx-a11y to the frontend lint | enhancement | Accessibility tooling › jsx-a11y |
| #172 | Error messages: untranslated backend detail, raw HTTP codes, generic fallback, «· Review» | enhancement | Copy (both rows); Screen pass › sync banner |
| #173 | Desktop header alignment, scrollbar gutter and the warning token on AlertBanner | enhancement | Brand › Warning banner fill; Scroll; Screen pass › Desktop |

Related, already open: #154 (stale sections of `frontend-patterns` that contradict the visual
system). Whoever fixes #170 or #173 should check the matching sections there.
