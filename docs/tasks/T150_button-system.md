# T150 — Sistema de botones: cinco variantes, dos tamaños, objetivos de 44 px

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 2,
«Button system». Hallazgos UX-003, 006 (resto), 014, 015 y 032 del informe
(`docs/plans/frontend-ux-audit-report.md`).

`frontend/src/styles/buttons.module.css` (356 líneas) tiene **27 clases**
acumuladas por capas: `.btn` + `.btnPrimary/.btnSecondary/.btnDanger/.btnGhost`,
`.btnIcon` (32×32) con siete modificadores, la familia `.btnAdd*` (el «+» y sus
variantes de color usadas como botones de icono en las cabeceras),
`.btnConfirm/.btnCancel` de los modales, `.formSecondaryBtn`, `.disabled` y
`.disabledText`. Uso real en 24 `.jsx` (sin contar tests):

| Sin uso (borrar) | `btnGhost`, `btnIconDone`, `btnIconLg`, `btnIconMd`, `btnIconShare`, `btnIconShared`, `btnSm` |
|---|---|
| En uso (migrar) | `btn` 23, `btnAdd` 17, `btnAddDanger` 4, `btnAddSecondary` 3, `btnAddSuccess` 1, `btnCancel` 5, `btnConfirm` 5, `btnConfirmDanger` 1, `btnDanger` 1, `btnIcon` 15, `btnIconConsume` 2, `btnIconDelete` 4, `btnIconOutline` 4, `btnPrimary` 9, `btnSecondary` 12, `consumeArrow`/`consumeBox` 2, `disabled` 21, `disabledText` 2, `formSecondaryBtn` 6 |

(Recuento con `grep -rn "buttons\.<clase>\b" frontend/src --include=*.jsx | grep -v __tests__`;
repetirlo al empezar, puede haber cambiado.)

Problemas que cierra:

- **UX-003**: los iconos de borrar y compartir en gris (`btnIcon` +
  `--c-text-3`) parecen deshabilitados.
- **UX-006 (resto)**: T145 ya separó pulsado (`--c-pressed`) y deshabilitado
  (`--c-disabled-*`) en los rellenos; quedan variantes que no los aplican igual.
- **UX-014 / UX-015**: `btnIcon` mide 32×32 y hay controles por debajo de
  24 px; el objetivo de uso es ≥ 44 px (WCAG 2.5.8 pide 24; el roadmap fija 44).
- **UX-032**: demasiadas clases que hacen lo mismo con nombres distintos.

Restricciones de fases anteriores (memoria del proyecto):
- Colores por función (T145): relleno `--c-primary`, texto sobre relleno
  `--c-on-primary`/`--c-on-success`/`--c-on-danger`, bordes de control
  `--c-outline`, pulsado `--c-pressed` (nunca `opacity`), deshabilitado con su
  bloque propio declarado al final con clase doblada.
- Tipografía (T146): `font-size` solo con tokens `--fs-*`; anchos que contienen
  texto en `rem`.
- Modo oscuro (T147): cualquier token claro nuevo necesita su valor en los
  **dos** bloques oscuros de `index.css` o `src/test/darkTheme.test.js` falla.
- Tamaño de texto (T148): con «Extra grande» los botones crecen; la altura
  mínima es en px (no escala) y el texto en rem (sí escala).

**Dependencies**: None.

## Objective

Un sistema de botones con **cinco variantes** (primary, secondary, text, icon,
danger) y **dos tamaños** (`md`, por defecto, y `sm`), en el que toda zona
tocable mide ≥ 44 px aunque el icono siga siendo de 20 px. Las 7 clases sin uso
desaparecen y las 20 en uso se migran a las nuevas. El aspecto en reposo apenas
cambia salvo: iconos de acción a todo color (UX-003) y objetivos más grandes.

## Step 1 — Definir las variantes

En `styles/buttons.module.css`, reescrito por secciones:

| Clase | Uso | Reposo | Pulsado | Deshabilitado |
|-------|-----|--------|---------|---------------|
| `.btn` | Base: `inline-flex`, `gap`, `min-height: 44px`, `padding` en rem, `--fs-sm`, radio | — | — | bloque final |
| `.primary` | Acción principal de la pantalla o del modal | `--c-primary` / `--c-on-primary` | `--c-pressed` | `--c-disabled-bg` / `--c-disabled-text` |
| `.secondary` | Acción secundaria con borde | `--c-surface`, borde `--c-outline`, texto `--c-text` | tinte de `--c-text` | ídem |
| `.text` | Acción terciaria sin caja («Cancelar» en línea, «Ver todo») | transparente, `--c-text-accent` | tinte | solo `--c-disabled-text` |
| `.icon` | Botón solo icono | 44×44, icono 20 px, `--c-text-2`; con `aria-label` siempre | tinte | `--c-disabled-text` |
| `.danger` | Acción destructiva | borde `--c-outline`, texto `--c-danger`; modificador `.filled` para la confirmación en modal (`--c-danger` / `--c-on-danger`) | `--c-danger-hover` | ídem |

- **Tamaño** `.sm`: `min-height: 36px`, solo dentro de filas densas donde el
  área tocable se completa con el `padding` de la fila hasta 44 px (documentar
  cada uso). El icono `sm` sigue midiendo 44×44 de zona tocable con un icono de
  16 px.
- **Modificadores de acento** para iconos que deben verse activos (UX-003):
  `.iconDanger` (icono en `--c-danger`), `.iconShared` (en `--c-shared`),
  `.iconFilled` (relleno `--c-primary`, para el «Consumir 1» con icono
  compuesto: conserva `consumeBox`/`consumeArrow`).
- **El «+» de crear** (hoy `.btnAdd`): pasa a ser `.btn.primary.iconOnly` o la
  variante equivalente que decidas, siempre ≥ 44×44. Documentar la decisión.
- `.disabled` y `.disabledText` se mantienen con el mismo contrato (clase
  doblada al final del fichero; `.disabledText` para lo que no es botón).
- Cada clase lleva un comentario de una línea: función y «nunca para…».

## Step 2 — Migrar los usos

1. Tabla de equivalencias en la evidencia (clase vieja → nueva) antes de tocar
   ningún `.jsx`.
2. Migrar los 24 ficheros. Los nombres viejos **no** se dejan como alias: se
   borran del CSS, así un uso olvidado falla el guard de clases de T044
   (`src/test/cssModules.test.js` o el que corresponda; comprobar cuál es).
3. Clases de página que componían sobre los botones (`s.controlBtn`,
   `s.batchRemove`, `s.intervalRemove`, `langBtnActive`, `pushBtn`…): revisar que
   no fijan alturas < 44 px ni `opacity` para estados.
4. `formSecondaryBtn`: se mantiene la anchura común en `rem`
   (`stockform-buttons-visual.spec`) sobre la variante `.secondary`.

## Step 3 — Comprobar tamaños y estados

- Script Playwright ad hoc (patrón de la memoria: `-v script.mjs:/e2e/x.mjs`)
  que recorre las pantallas de los 42 estados de `e2e/tests/a11y/scenes.js` a
  412 px y lista todo `button, a[role=button], [role=button]` visible con su
  `getBoundingClientRect()` (tamaño de la zona tocable incluido el padding).
  Resultado: ningún control < 44×44 salvo los `sm` justificados (≥ 36 px de
  alto y fila de ≥ 44 px).
- Captura de cada variante en sus estados (reposo, pulsado con
  `:active` forzado por CDP, deshabilitado, foco) en claro y oscuro: una hoja de
  contacto en la evidencia.

## Step 4 — Tests

- Unitarios de los componentes tocados que aserten clases por nombre: actualizar
  al nombre nuevo (el guard de T044 ya detecta clases inexistentes).
- Suite E2E completa (dev + preview), una pasada: varios helpers localizan
  botones por rol y nombre, que no cambian; si alguno localiza por clase,
  diagnosticarlo según `test-discipline`.

## DoD — Definition of Done

1. `buttons.module.css` define `.btn`, `.primary`, `.secondary`, `.text`, `.icon`, `.danger`, `.sm` y los modificadores del Step 1; ninguna de las 7 clases sin uso existe.
2. Ninguna clase vieja se usa: `grep -rnE "buttons\.(btnPrimary|btnSecondary|btnGhost|btnDanger|btnIcon\w*|btnAdd\w*|btnConfirm\w*|btnCancel|btnSm)\b" frontend/src` → 0.
3. Ningún control por debajo de 44×44 en las 42 escenas a 412 px, salvo `sm` justificados (listado guardado).
4. Ningún `opacity` como estado de botón: `grep -n "opacity" frontend/src/styles/buttons.module.css` → solo comentarios o 0.
5. Suite unitaria con cobertura y umbrales, ESLint y Prettier en verde; `darkTheme.test.js` en verde si se añadió algún token.
6. Spec a11y completo en verde (los tres pases).
7. Suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tabla de equivalencias y greps | `grep` de los DoD 1, 2 y 4 | `evidence/T150/greps.txt` | 0 en cada uno |
| 2 | Tamaños | script ad hoc de Step 3 | `evidence/T150/targets.txt` | ningún control < 44×44 sin justificar |
| 3 | Hoja de variantes | script ad hoc (claro y oscuro) | `evidence/T150/variants_light.png`, `variants_dark.png` | revisada |
| 4 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t150 2>&1` + `npm run lint` + `npm run format:check` | `evidence/T150/unit.txt` | 0 fallos, umbrales |
| 5 | a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test a11y.spec.js --retries=0 2>&1` | `evidence/T150/a11y.txt` | 0 failed |
| 6 | E2E completa | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` (sin `BASE_URL`, `frontend-preview` reiniciado) | `evidence/T150/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/styles/buttons.module.css` | MODIFY (reescritura por secciones) |
| Los 24 `.jsx` que importan `styles/buttons.module.css` | MODIFY |
| `*.module.css` de página que componen sobre los botones | MODIFY (si fijan tamaños o estados) |
| `frontend/src/index.css` | MODIFY (solo si hace falta un token nuevo, en claro y en los dos bloques oscuros) |
| Tests unitarios que asertan clases de botón | MODIFY |

## Execution evidence

**Date**: 2026-11-20
**Branch**: `feat/ux-phase2-buttons` (from `origin/main`, without PR #112)

**Scope decided with the user before starting:**
- DoD 3 covers **every** control in the 42 scenes, not only `buttons.module.css`: page-specific controls too (chips, language/theme buttons, «Back» links, password eye, modal/toast ×, «?»…). Only the bottom bar (T151) and the install banner (T155) are left to their tasks.
- Controls that are small on purpose keep their look and get an **invisible 44×44 tap area** (`buttons.hit`), not a bigger visible box.

**Modified files**:
- `frontend/src/styles/buttons.module.css` — rewritten. `.btn` (min-height 44 px) + `.primary` / `.secondary` / `.text` / `.danger` (+ `.filled`); `.icon` (44×44, transparent, `--c-text-2`) + `.outlined` / `.iconFilled` / `.iconDanger` / `.iconSuccess`; `.consumeBox` / `.consumeArrow` re-centred for 44 px; `.formSecondaryBtn` keeps only the common min-width; `.hit` (zero-specificity `position: relative` + centred `::after` of `max(100%, 44px)`); `.disabled` / `.disabledText` same contract, plus `.text` stays boxless when disabled. Pressed is a fill/tint per variant, never opacity. Every class carries its role and «never for…».
- 24 `.jsx` that used the old classes, migrated (`btnPrimary`→`primary`, `btnConfirm`→`btn primary`, `btnConfirmDanger`→`btn danger filled`, `btnCancel`→`btn secondary`, `btnIcon`→`icon`, `btnIconDelete`→`icon iconDanger`, `btnIconConsume`→`icon iconFilled`, `btnIconOutline`/`btnAddSecondary`→`icon outlined`, `btnAddDanger`→`icon outlined iconDanger`, `btnAddSuccess`→`icon outlined iconSuccess`, `btnAdd`→`icon iconFilled`). Two `btnAdd` were secondary actions and became `icon outlined`: change password (Settings) and rename category.
- `ConflictModal.jsx` / `.module.css` — its own `.btn/.btnPrimary/.btnSecondary` (26 px) replaced by the system.
- «← Back to …» in `StockDetailPage`, `RoutineDetailPage`, `RoutineFormPage`, `StockFormPage`, `StockGroupsPage` — five near-identical page rules replaced by `buttons.btn + buttons.text`; each page class keeps only `margin-left: -0.5rem` to align the text. Colour moves from `--c-text-3` to the accent (`.text`).
- `buttons.hit` on: inventory filter chips and search clear (`InventorySearchBar`), regulatory chips (`IconChip`), password eye (`PasswordInput`), toast close, `PendingBadge` badge and panel close, ×s of `ShareModal`, `GroupPickerModal`, `InstallSheet`, `ConflictModal`, the dynamic-interval «?», the stock link chevron in routine detail, `EmptyCard`'s action, the quiet-hours / routine toggle switch labels.
- Spacing so tap areas do not overlap: `InventorySearchBar .chips` padding 10 px 0 (the scroller clips the area otherwise); `RegulatoryInfoSection .chips` gap 18 px 12 px; `RoutineFormPage .intervalHeaderActions` gap 12 px.
- `min-height: 44px` on text buttons with a box of their own: leaflet section headers, date-range presets / Apply / trigger (40→44), login buttons, `forms.input` (selects were 39 px); `StockLotsList .groupExpander` min-width 44; the create-category input to 44 px to match the «+».
- `.claude/skills/frontend-patterns/SKILL.md` — button system section replaces the old `.btnCancel/.btnConfirm/.btnIcon*` notes.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Classes defined; 7 unused gone; no old name used; no opacity state | `docs/tasks/evidence/T150/greps.txt` | PASS — 0 / no matches / only two comments mention opacity |
| 2 | Tap zones ≥ 44×44 in the 42 scenes | `docs/tasks/evidence/T150/targets.txt` (+ `hit.js`, `hitprobe.spec.js`, `runprobe.sh`) | PASS — m412 light 0, m412 dark 0; d1280: 2 justified (notice banner → T155; last chip cut by its scroller). Before: 350 failing scene-instances at m412 |
| 3 | Variant sheet, light and dark (rest / hover / active / focus / disabled, forced by CDP) | `docs/tasks/evidence/T150/variants_light.png`, `variants_dark.png` | PASS — pressed ≠ disabled in every variant |
| 4 | Unit suite + coverage thresholds, ESLint, Prettier | `docs/tasks/evidence/T150/unit.txt` | PASS — 116 files, 2156 tests; 98.89 / 97.51 / 98.67 / 99.57; lint and format exit 0 |
| 5 | a11y spec (three passes) | `docs/tasks/evidence/T150/a11y.txt` | PASS — 124 passed |
| 6 | Full E2E (dev + preview, no `BASE_URL`, `frontend-preview` restarted, fresh seed) | `docs/tasks/evidence/T150/e2e.txt`, `backend_reloads.txt` | PASS — 269 passed, 0 failed; reloads 28 → 28 |
| — | Screens after the change (m412) | `docs/tasks/evidence/T150/shots/*.png` | reviewed |

### Design decisions

- **No `.sm`, no `.iconShared`** (both in the task's Step 1). Once every text button could be 44 px and still fit, nothing needed a compact size, and nothing shares through an icon button today (`btnIconShare`/`Shared` were unused). Defining them anyway would recreate UX-032's unused classes. `.text` was kept because it has a real use: the five «Back» links.
- **`.icon` is a real 44×44 box**, transparent: a transparent 44 px button looks like the old 32 px one, so only filled and outlined icons visibly grow (inventory row «Consume 1», page-header icons 40→44).
- **The «+»** is `icon iconFilled`, 44×44 (was a 40×40 `btnAdd`); same fill, same place.
- **`.hit` at zero specificity** (`:where`) so it never overrides a control's own `position: absolute` (password eye, toast close).
- **A probe that measures the real tap zone** (`elementFromPoint` on a 44×44 grid) instead of `getBoundingClientRect`: it sees the invisible areas and also catches neighbours whose areas overlap (that is how the chip and «?» spacing fixes were found).
- **Two remaining at 1280 px are not T150's**: the notifications banner belongs to the notice slot (T155) and the clipped chip is a horizontal-scroll edge.
- No unit test asserted button class names, so no test changed; `cssModuleReferences.test.js` guards that every `buttons.*` used exists.
