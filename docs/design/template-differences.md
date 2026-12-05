# Differences from the template's visual system

Template: cibrandocampo/fastapi-react-template @ a189c44 (2026-11-26), read on 2026-12-05. Its rules:
`.claude/skills/frontend-patterns/SKILL.md` ("Accessibility (WCAG 2.2 AA)", "Visual system (T015)",
"Navigation and app shell (T009)"), `frontend/src/theme.js` and `frontend/src/styles/base.css`.
nudge's own rules and recorded exceptions: `.claude/skills/frontend-patterns/SKILL.md`, "Visual system".

Each departure is marked:
- **keep for now**: a recorded decision, or a difference with no cost to users. It stays until a redesign.
- **problem**: worth fixing. It gets a GitHub issue (see "Issues").
- **open**: decided in the screen pass, by how it looks and behaves on screen.

Every count comes from the command quoted with it. The commands run from the repository root.

## Impact verdict

Filled by T233.

## Departures

### Tokens

nudge's palette is the template's source, so most values match. Where they differ:

| Token | Template (light / dark) | nudge (light / dark) | Mark |
|-------|-------------------------|----------------------|------|
| Body text | `#2a2e42` / `#e6e7ef` | `--c-text` `#454961` / `#e6e7ef` | **open**: the template darkened body text away from the primary navy; nudge's body text is the primary colour. Both pass (≥ 8:1). Decide on screen whether text and controls read as the same thing |
| Dimmed text | `#575c75` / `#9a9fb2` | `--c-text-2` `#575c75` / `#b8bccc`, plus `--c-text-3` `#63677a` / `#9a9fb2` | **keep for now**: nudge has three text levels where the template has two; the template's dark dimmed is nudge's tertiary. All pass AA |
| On-filled (dark) | `#14161d` | `--c-on-primary` `#1d2029` | **keep for now**: 8.85:1 vs 9.5:1, no visible difference |
| Warning hue | slate, red, teal, gray only; "Mantine's other colours (yellow, blue…) are not used" | `--c-warning*` (amber) | **keep for now**: status palette U (teal / amber / crimson, chosen 2026-11-18 for deuteranopia, `MEMORY.md`) |
| Shared hue | same rule | `--c-shared` (indigo `#4a56a1` / `#a5b4fc`) | **open**: a fourth hue for "shared with others" |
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
| **Action buttons**: the «View» button of notices and pending actions (amber fill, navy text) | `Notice.module.css:115`, `PendingActions.module.css:88` | **open**: a call to action in the brand colour, which the template forbids. Judge on screen against the navy notice |
| Icons and emphasis inside notices | `Notice.module.css:98`, `PendingActions.module.css:25,79` | **open**, together with the action buttons |
| Warning banner fill | `AlertBanner.module.css:14` (Settings, Groups) | **open**: amber as the warning surface, where the status palette has `--c-warning-container` |
| Consumption marker | `HistoryEntryCard.module.css:22` (left border), `buttons.module.css:249` (the consume arrow), `StockRow.module.css:41,48` (armed swipe) | **open**: amber as the "consume" colour, a meaning the palette does not give it |
| Install sheet step numbers | `InstallSheet.module.css:27` | **open** |
| Attention flash on Settings | `SettingsPage.module.css:40` | **open** (see Motion) |

The recorded exception is narrower than the code: whatever the screen pass keeps has to be written
into it.

### Type

> h1 1.75 rem, h2 1.375 rem, h3 1.125 rem, weight 650; sentence case; no all-caps labels.

| Item | nudge | Mark |
|------|-------|------|
| Page title | `layout.pageTitle` at `--fs-xl` (1.375 rem): the template's h2 size | **open** |
| Weights | `grep -rn 'font-weight: *[0-9]*' frontend/src --include=*.css \| sed 's/.*font-weight: *//' \| sort \| uniq -c` → 400 ×3, 500 ×28, 600 ×47, 700 ×12. No 650 | **keep for now**: a scale of its own, with no cost to users |
| **All-caps labels** | `grep -rn 'text-transform: *uppercase' frontend/src` → 4 rules. One is the shared `layout.sectionTitle` (`styles/layout.module.css:118`), used at 10 call sites (`grep -rn "layout.sectionTitle" frontend/src --include=*.jsx`; `LeafletAccordion` has a class of its own with the same name): Today's section headers, History's day headers, routine detail, product detail (lots, recent consumption, add batch), Settings' section titles, the regulatory section. The others: `ConflictModal.module.css:63` (`.diffField`) and `:78` (`.diffLabel`), the field and version labels of the conflict comparison, and `RegulatoryAlerts.module.css:37`. None is a badge: the template's "badges are sentence case" has no counterpart to break here | **problem**: the template's rule and nudge's own ("no all-caps labels in new UI") |

### Headings

> Pages start with an h1.

`grep -rL '<h1' frontend/src/pages/*.jsx` → `LoginPage.jsx`, `StockDetailPage.jsx`.

| Page | nudge | Mark |
|------|-------|------|
| Product detail | No heading at all. The product name is a `<span>` inside the header card (`StockDetailPage.jsx:347`), and the first headings are the section titles, which are `<p>` | **problem**: no h1, no way to jump to the product by heading (WCAG 1.3.1, 2.4.6) |
| Login | Starts at h2 (`LoginPage.jsx:183–273`); the brand is the top element | **problem**: no h1 on the first screen |
| Section titles | `layout.sectionTitle` is a heading only on Today (`DashboardPage.jsx:222`, h2) and routine detail (`RoutineDetailPage.jsx:488`, h3). Elsewhere it is plain text: `<p>` on product detail (`StockDetailPage.jsx:480,510`), History (`HistoryPage.jsx:232`), Settings (`SettingsPage.jsx:773`) and the add-batch form (`AddLotForm.jsx:268,302`), and `<span>`/`<p>` in the regulatory section (`RegulatoryInfoSection.jsx:114,118`) | **problem**, with the two above: the same visual title is a heading on two screens and plain text on the rest |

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
buttons (`BackLink` is a text button). **Open**: decide which ones read as a standalone text link (the
«Manage» link of the category chips, back links) and so need the underline.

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
| `pages/SettingsPage.module.css` | `sectionFlash`, 1.2 s amber flash on the card reached from the push banner | **problem**: decorative and not guarded |
| `styles/layout.module.css` | `sheetSlide`, `sheetFade` (modal and sheet opening), `spin` (spinner) | **problem**: what the user opened may animate, but it must honour reduced motion. The spinner is the accepted exception (it shows progress) |
| `components/PendingBadge.module.css`, `components/SyncStatusBadge.module.css` | `pulse` / `syncPulse`, infinite, while a change is syncing | **open**: an endless pulse is motion that does not stop by itself (WCAG 2.2.2 once it lasts more than 5 s). Check how long "syncing" lasts on a slow network |
| `components/Toast.module.css` | `slideUp` on each toast | **problem**: not guarded |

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

`grep -rn 'scrollbar-gutter' frontend/src` → none. **Problem**, a small one: on a desktop with classic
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
| ` · ` meta strings | `grep -n ' · ' frontend/src/i18n/en.json` → `card.stockDepletedLine` (127), `notice.syncErrors_one/_other` (631–632) | **open**: «1 change could not be saved · Review» puts an action word after a separator. Judge on screen |
| Generic errors | `grep -niE 'went wrong' frontend/src/i18n/en.json` → `common.actionError` (307) «Something went wrong. Please try again.», `toast.error.generic` (496) «Something went wrong» | **open**: they say what to do (or not even that) but not what happened. The screen pass checks where they show and whether a specific message is possible |

### Progressive disclosure and forms

> Pages show content read-only; rare actions open on demand. A pencil or icon button opens the form in a
> dialog. Row actions go in one "⋯" menu (destructive last, in red, after a divider); secondary filters
> go in "Filters (n)".

| Item | nudge | Mark |
|------|-------|------|
| Row actions | Per-row destructive actions only in «Edit» mode (`useEditMode` + `EditToggle`), and rare actions in «More» (`OverflowMenu`) | **keep for now**: the same principle by another pattern, recorded in nudge's rules |
| Forms | Routine and product forms are full pages (`RoutineFormPage`, `StockFormPage`); the smaller ones open in `ModalFrame` | **keep for now**: long forms with phases, lots and a scanner do not fit a dialog on a phone |
| Filters | Inventory: visible filter chips (`CategoryChips`), not a "Filters (n)" popover | **open**: check at 320 px with Extra large text and many categories |

### Dialogs

> Named close button; focus goes back to the trigger; a failed action moves focus to its error.

`ModalFrame.jsx:131,155`: the dialog and its close button are named. Focus return and the error focus
are behaviour: **open**, checked in the screen pass.

### Accessibility tooling and error announcements

> Errors in `role="alert"`, focus moved to them when an action fails. ESLint's jsx-a11y must stay clean.

| Item | nudge | Mark |
|------|-------|------|
| **jsx-a11y** | Not in the lint: `frontend/eslint.config.js` loads `@eslint/js`, `react-hooks` and `react-refresh` only (`grep -n 'jsx-a11y' frontend/eslint.config.js frontend/package.json` is empty). The template has `eslint-plugin-jsx-a11y` | **problem**: missing names, invalid ARIA and click handlers on non-interactive elements are caught only at runtime, by axe on the scenes it visits |
| Form errors | `FormField.jsx:53`: `aria-invalid` + `aria-describedby` on the field, focus to the field or its message (nudge's rules); no `role="alert"` (`grep -rn 'role="alert"' frontend/src --include=*.jsx` is empty) | **open**: check that a failed submit is announced with a screen reader's focus model |
| **Toast region name** | `Toast.jsx:62`: `aria-label="Notifications"`, a literal in English, outside i18n. A Spanish or Galician user hears "Notifications" | **problem** |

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

Filled by T232.

## Issues

Filled by T233.
