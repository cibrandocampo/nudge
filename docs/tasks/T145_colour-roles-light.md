# T145 — Funciones de color en claro y pista de forma para «aviso»

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 1,
«Colour roles». Hallazgos UX-004 (resto), 005, 006 (tokens) y 007 del informe
(`docs/plans/frontend-ux-audit-report.md`). Absorbe la parte 2 de T143.

T139 dejó la paleta clara elegida con contraste correcto, pero varios tokens
tienen más de una función, y eso rompe el modo oscuro (T147):

- `--c-primary` (#454961) es «acción» (rellenos de botón) **y** «texto
  destacado» (32 reglas `color: var(--c-primary)`). En oscuro el primario es un
  lila claro (#b9bde0): como texto se lee, pero como relleno de botón con texto
  `--c-surface` encima, no.
- `--c-surface` (blanco) es fondo de tarjeta **y** texto sobre el botón
  principal (21 reglas `color: var(--c-surface)`). En oscuro la superficie es
  #1d2029: el texto de los botones quedaría oscuro sobre lila… por casualidad,
  no por diseño.
- `--c-border` (#e4e4e7, 1.27:1) es borde decorativo de tarjeta **y** borde de
  los campos (`styles/forms.module.css`), que debe llegar a 3:1.
- `--c-muted` y `--c-text-3` tienen el mismo valor y función; `--c-delete` y
  `--c-danger` también.
- Deshabilitado y pulsado son `opacity` (7 reglas `opacity: 0.6/0.7`), y se
  confunden (UX-006).

Y la pista de forma (T143, parte 2): el amarillo del logo (#fcd34d) como relleno
del punto y la franja de «aviso» tiene 1.44:1 sobre blanco; el estado no puede
depender solo de ese color (WCAG 1.4.1, 1.4.11).

**Dependencies**: None.

## Objective

Cada color con una sola función, los tokens que faltan definidos, y el estado
«aviso» distinguible sin color. Sin cambiar el aspecto en claro salvo el borde
de los campos (más visible) y la pista de aviso.

## Step 1 — Tokens nuevos en `index.css` (claro)

Valores de la opción A (`docs/plans/frontend-ux-audit/palette/options.css`,
bloque `@ext a light`), que coinciden con la paleta U en claro:

| Token | Valor | Uso |
|-------|-------|-----|
| `--c-on-primary` | `#ffffff` | Texto e iconos sobre `--c-primary` |
| `--c-text-accent` | `#454961` | Texto destacado (títulos, nombres, enlaces de texto) |
| `--c-outline` | `#8a8ea1` | Borde de controles: `input`, `select`, `textarea`, botones con borde |
| `--c-disabled-bg` | `#f0f0f2` | Relleno de control deshabilitado |
| `--c-disabled-text` | `#8d91a0` | Texto e icono de control deshabilitado |
| `--c-success-container` / `--c-on-success-container` | `#ccfbf1` / `#134e4a` | Chips y avisos de éxito |
| `--c-warning-container` / `--c-on-warning-container` | `#fef3c7` / `#78350f` | Chips y avisos de aviso |
| `--c-danger-container` / `--c-on-danger-container` | `#ffe4e6` / `#881337` | Chips y avisos de peligro |
| `--c-scrim` | `rgba(0, 0, 0, 0.4)` | Fondo de los modales y hojas |
| `--c-pressed` | `color-mix(in srgb, var(--c-primary) 85%, black)` | Relleno pulsado del botón principal |

Documentar cada token en un comentario de una línea (función y «nunca para…»),
siguiendo `palette/PALETTE.md`.

## Step 2 — Migrar los usos

1. `color: var(--c-primary)` → `--c-text-accent` (los 32). Los rellenos,
   bordes e iconos de acción siguen en `--c-primary`.
2. `color: var(--c-surface)` sobre un relleno primario → `--c-on-primary` (los
   21; revisar uno a uno que el fondo es `--c-primary`, `--c-shared` o
   `--c-danger`; si es otro relleno, usar su «on-»).
3. Bordes de `input`, `select`, `textarea` y botones con borde
   (`forms.module.css`, `buttons.module.css`, `Combobox`, `PasswordInput`,
   `InventorySearchBar`) → `--c-outline`. Tarjetas y separadores siguen en
   `--c-border` / `--c-border-inner`.
4. `--c-muted` → `--c-text-3`; `--c-delete` → `--c-danger`;
   `--c-delete-hover` → un `color-mix` oscurecido de `--c-danger`. Borrar los
   tokens viejos.
5. Los dos `rgba(0, 0, 0, 0.4)` (`layout.module.css`, `InstallSheet.module.css`)
   → `--c-scrim`. El negro del escáner (`BarcodeScannerModal`) es intencional
   (vídeo): dejarlo con un comentario.
6. Las 7 reglas de `opacity` para deshabilitado/pulsado:
   - deshabilitado → `background: var(--c-disabled-bg); color: var(--c-disabled-text)`;
   - pulsado (`:active`) del botón principal → `background: var(--c-pressed)`.
   Si alguna `opacity` es una animación o un estado distinto, dejarla y
   justificarlo en la evidencia.

Comprobar que no quedan usos de los tokens borrados:
`grep -rn "c-muted\|c-delete" frontend/src --include=*.css --include=*.jsx`.

## Step 3 — Pista de forma para «aviso»

El punto de estado (`styles/cards.module.css`, `.dotWarning` y los puntos de
severidad de `StockRow` y de la cabecera de grupo) y la franja en reposo de la
tarjeta de rutina (`RoutineCard.module.css`) en estado «aviso»:

- El relleno sigue siendo `--c-warning` (amarillo del logo).
- Se añade un borde/anillo de `--c-warning-text` (#a16207, 4.92:1 sobre
  blanco) — p. ej. `box-shadow: inset 0 0 0 1.5px var(--c-warning-text)` en el
  punto, y un borde interior de 1 px en la franja.
- Al día (verde) y peligro (carmesí) no cambian: ya pasan 3:1.

Verificar el contraste del anillo con un cálculo (script en el scratchpad vía
`docker run --rm --entrypoint python … nudge-dev-backend`) y guardar el
resultado. Captura de Hoy e Inventario con
`Emulation.setEmulatedVisionDeficiency({ type: 'achromatopsia' })` (CDP) en la
que se distinga aviso de al día y de peligro.

## Step 4 — Comprobar que el aspecto no cambia

`make screenshots` y comparar con las de `docs/screenshots` actuales: solo
deben cambiar el borde de los campos, la pista de aviso y los estados
deshabilitado/pulsado. Cualquier otro cambio es un error de migración.

## DoD — Definition of Done

1. Los tokens del Step 1 existen en `index.css`; `--c-muted`, `--c-delete` y `--c-delete-hover` ya no existen ni se usan.
2. `grep -rn "color: var(--c-primary)" frontend/src --include=*.css` → 0; `grep -rn "color: var(--c-surface)" frontend/src --include=*.css` → 0.
3. Ningún `rgba(0, 0, 0, 0.4)` fuera de `index.css`; ningún `opacity` usado como deshabilitado o pulsado en botones.
4. Anillo de aviso ≥ 3:1 contra la superficie (cálculo guardado) y captura en acromatopsia donde aviso se distingue.
5. Spec a11y completo en verde (82 tests).
6. Suite unitaria, ESLint y Prettier en verde.
7. Capturas regeneradas y revisadas: solo cambian los elementos del Step 4.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tokens viejos y usos | `grep -rnc` de los Steps 2 y DoD 2–3 | `evidence/T145/greps.txt` | 0 en cada uno |
| 2 | Contraste del anillo | script de contraste | `evidence/T145/warning_ring_contrast.txt` | ≥ 3:1 |
| 3 | Acromatopsia | captura CDP | `evidence/T145/achromatopsia_today.png`, `achromatopsia_inventory.png` | aviso distinguible |
| 4 | a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev a11y.spec.js` | `evidence/T145/a11y.txt` | 82 passed |
| 5 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` + `npx eslint src/` + `npx prettier --check src` | `evidence/T145/vitest.txt` | 0 fallos |
| 6 | Capturas | `make screenshots` + `git status --short docs/screenshots` | `evidence/T145/screenshots.txt` | revisadas |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/index.css` | MODIFY |
| `frontend/src/styles/{buttons,forms,cards,layout}.module.css` | MODIFY |
| `frontend/src/components/*.module.css` y `frontend/src/pages/*.module.css` con los usos del Step 2 | MODIFY |
| `frontend/src/components/RoutineCard.module.css`, `StockRow.module.css`, `pages/InventoryPage.module.css` | MODIFY (pista de aviso) |
| `docs/screenshots/*.png` | MODIFY |

## Execution evidence

**Date**: 2026-11-19
**Branch**: `feat/appearance-phase1`
**Modified files**:
- `frontend/src/index.css` — new role tokens: `--c-on-primary`, `--c-pressed`, `--c-text-accent`, `--c-outline`, `--c-disabled-bg/-text`, `--c-scrim`, `--c-danger-hover`, `--c-on-success`, `--c-on-danger`, and the three state containers with their «on-»; `--c-muted`, `--c-delete` and `--c-delete-hover` removed. Each token has a one-line comment on its role.
- Text uses of the navy (`color: var(--c-primary)`, 11 rules) → `--c-text-accent`; text on a fill (`color: var(--c-surface)`, 21 rules) → `--c-on-primary`. Two of those were on other fills: the swipe layer (`--c-on-success`) and the destructive confirm (`--c-on-danger`, it inherited white).
- `--c-muted` → `--c-text-3`, `--c-delete*` → `--c-danger`/`--c-danger-hover` everywhere.
- 23 control borders → `--c-outline`: inputs (forms, log date, date range, search, OTP slots), radios, the toggle track, and every bordered button (secondary, danger, outline icon, add variants, cancel, language, push ghost, routine mode/interval chips, filter chips, admin and «more» buttons). Cards, popovers and separators keep `--c-border`.
- Scrims → `--c-scrim` (`layout.module.css`, `InstallSheet.module.css`).
- `styles/buttons.module.css` — pressed darkens the fill (`--c-pressed` on filled buttons, a tint on `.btnIcon`); disabled is one block at the end of the file (`.disabled.disabled`, `.btn:disabled`, `.btnConfirm:disabled`) with its own fill and text; a new `.disabledText` for the two non-buttons that used `.disabled` (the offline nav link in `Layout.jsx`, the drag handle in `StockGroupsPage.jsx`), so they do not gain a fill. `LoginPage.module.css` and the toggle in `forms.module.css` follow the same tokens.
- Warning cue: `cards.module.css` `.dotWarning` (shared by routine cards, inventory rows, group headers, product header and Settings) gets an inset ring of `--c-warning-text`; the routine card's resting warning strip (`RoutineCard.module.css`) gets the same 1 px ring.
- `docs/screenshots/*.png` — regenerated.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Removed tokens unused; no navy/white as text; no literal scrim; new tokens present | `docs/tasks/evidence/T145/greps.txt` | PASS (0 / 0 / 0 / 0; 16 tokens) |
| 2 | Warning ring ≥ 3:1 | `docs/tasks/evidence/T145/warning_ring_contrast.txt` | PASS (4.92 on surface, 4.72 on bg, 4.48 on row hover, 3.41 against the yellow fill; outline 3.25 / 3.11) |
| 3 | Warning distinguishable without colour | `docs/tasks/evidence/T145/achromatopsia_today.png`, `achromatopsia_inventory.png`, `sheet.png` | PASS (hollow-looking warning dot and light outlined strip against solid dark success/danger) |
| 4 | a11y spec | `docs/tasks/evidence/T145/a11y.txt` | PASS (82 passed) |
| 5 | Unit suite, ESLint, Prettier | `docs/tasks/evidence/T145/vitest.txt` | PASS (2146) |
| 6 | Screenshots | `docs/tasks/evidence/T145/screenshots.txt`, `screenshots_old_new.png` | PASS — only field/control borders, the toggle track, the disabled «+» and the warning ring change; the rest of the diff is seeded times |

### Design decisions

- **DoD 2's grep had to be anchored.** `grep "color: var(--c-primary)"` also matches `border-color`/`accent-color`, which are action uses and stay on `--c-primary`; the check is `^\s*color: var(--c-primary)`.
- **Two «on-» tokens beyond the task's table** (`--c-on-success`, `--c-on-danger`): the swipe layer is green and the delete confirm is red, both with white text. With only `--c-on-primary`, dark mode (light green/red fills) would have kept white text on them.
- **`--c-danger-hover` as a token** rather than a `color-mix` of `--c-danger`: in dark the hover goes lighter, not darker, so it needs its own value in T147.
- **Disabled is declared last with a doubled class.** Variants (`.btnAdd`, a page's `.langBtnActive`, `.pushBtn`) set their own background with the same specificity; the earlier `.disabled { opacity }` only worked because opacity does not compete with them.
- **Opacity rules left in place** (none is a button's disabled or pressed state): drag ghost (`.rowDragging`), the native time-picker icon, the date-range chevron, two pulse animations, two hover tints (`statusIconBtn`, `shareBtn`), and the quiet-hours group whose inputs are disabled.
- **What achromatopsia still does not separate**: success (teal) and danger (crimson) dots both read dark grey. That is outside this task (warning only); in the inventory the state is also said in text (`0 u.` in red, the reason line), and in Today by the time text.
