# T139 — Accesibilidad en CI: contraste en claro con la paleta elegida

## Context

Plan: [docs/plans/a11y-ci.md](../plans/a11y-ci.md), «Contrast (light, palette U)».

`color-contrast` falla en 78 de 82 análisis. El usuario eligió el 2026-11-18 la
paleta «U» (`docs/plans/frontend-ux-audit/palette/options.css`, bloques
`@palette u light` y `@css u light`): en claro, el aspecto actual con el
amarillo del logo como relleno de «aviso», textos de aviso en amarillo oscuro y
el tiempo de las rutinas en gris normal. Esta tarea aplica esa elección y
oscurece **solo** los tokens que fallan, con los valores ya verificados de la
opción A. El modo oscuro es P6: no se toca.

**Dependencies**: T138 (el spec axe mide el resultado).

## Objective

0 violaciones `color-contrast` en el spec de T138, con el aspecto elegido por
el usuario.

## Step 1 — Tokens (`frontend/src/index.css`)

| Token | Hoy | Nuevo |
|-------|-----|-------|
| `--c-text-2` | #6c7188 | #575c75 |
| `--c-text-3` | #a1a1aa | #63677a |
| `--c-muted` | #d4d4d8 | #63677a |
| `--c-success` | #22c55e | #0f766e |
| `--c-danger` | #ef4444 | #9f1239 |
| `--c-delete` / `--c-delete-hover` | #fca5a5 / #f87171 | #9f1239 / #881337 |
| `--c-shared-light` | #c5c9e3 | #6f79b8 |
| `--c-ring` | rgba(69,73,97,.18) | #7d8197 |
| `--c-warning` | #ca8a04 | #fcd34d (solo relleno) |
| `--c-warning-text` | — (nuevo) | #a16207 |
| `--c-border-success/-warning/-danger` | rgba de los colores viejos | mismo alfa sobre los nuevos (`rgba(15,118,110,.22)`, `rgba(252,211,77,.35)`, `rgba(159,18,57,.22)`) |

## Step 2 — Texto de aviso

Toda regla que colorea **texto** con `--c-warning` pasa a `--c-warning-text`
(los rellenos, franjas, puntos y bordes siguen con `--c-warning`):
`cards.module.css` (`.statusDue`, `.stockDepletionWarn`, `.iconWarning` si es
texto/icono informativo), `StockRow.module.css` (`.depletionWarning`,
`.reasonWarning`), `StockDetailPage.module.css` (`.reasonWarning`),
`InventorySearchBar.module.css` (`.chipAttention`),
`LeafletAccordion.module.css` y `RegulatoryInfoSection.module.css`
(`.stateError`, `.toneWarning`), `PendingBadge.module.css`
(`.status_conflict`), `SyncStatusBadge.module.css` (`.conflict`),
`Toast.module.css` (`.warning .icon`). Localizar con
`grep -rn "color: var(--c-warning)" frontend/src`.

## Step 3 — Tiempo de las rutinas

En la tarjeta de rutina el texto del tiempo («En 1h», «Atrasado 7 días», «En
10 días») va en `--c-text-2` para los tres estados: la franja y el punto ya
dan el estado. Solo en `RoutineCard` (el detalle de rutina no cambia salvo que
axe lo marque).

## Step 4 — Literales

Pasar a tokens los literales de color que fallen en axe (al menos `#60a5fa`
del hover de compartir y los tintes `rgba(239,68,68,…)` / `rgba(37,99,235,…)`
de `buttons.module.css`, `AlertBanner`, `RoutineCard`, `SettingsPage`) usando
los tokens nuevos. `var(--c-error, #e53e3e)` en `RoutineFormPage.module.css`
pasa a `var(--c-danger)`.

## Step 5 — Medir y ajustar

Ejecutar el spec de T138. Si queda algún nodo `color-contrast`, identificar el
par color/fondo del resumen de axe y corregirlo con el token adecuado (nunca
con un literal nuevo ni bajando el umbral).

## DoD — Definition of Done

1. Spec a11y: 0 violaciones `color-contrast` en los 82 tests (las demás reglas pueden seguir fallando hasta T140/T141).
2. `grep -rn "color: var(--c-warning)" frontend/src --include=*.css` solo devuelve rellenos/iconos decorativos justificados en la evidencia; ningún texto.
3. `grep -rn "#60a5fa\|#e53e3e\|--c-error" frontend/src --include=*.css` → 0.
4. Suite unitaria del frontend en verde (`docker compose -f dev/docker-compose.yml exec frontend npx vitest run`), ESLint y Prettier limpios.
5. E2E de rutinas e inventario en verde (los tests no dependen de colores; si alguno lo hace, se corrige su causa).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Contraste | spec a11y, conteo de `color-contrast` | `evidence/T139/a11y_contrast.txt` | 0 |
| 2 | Texto de aviso | grep del DoD 2 | `evidence/T139/warning_text.txt` | sin texto |
| 3 | Literales | grep del DoD 3 | `evidence/T139/literals.txt` | 0 |
| 4 | Unitarios | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `evidence/T139/vitest.txt` | 0 fallos |
| 5 | E2E | rutinas + inventario en `chromium-dev` | `evidence/T139/e2e.txt` | 0 fallos |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/index.css` | MODIFY |
| `frontend/src/styles/cards.module.css`, `frontend/src/styles/buttons.module.css` | MODIFY |
| `frontend/src/components/StockRow.module.css`, `InventorySearchBar.module.css`, `LeafletAccordion.module.css`, `RegulatoryInfoSection.module.css`, `PendingBadge.module.css`, `SyncStatusBadge.module.css`, `Toast.module.css`, `AlertBanner.module.css`, `RoutineCard.module.css` | MODIFY |
| `frontend/src/pages/StockDetailPage.module.css`, `SettingsPage.module.css`, `RoutineFormPage.module.css` | MODIFY |

## Execution evidence

**Date**: 2026-11-19
**Branch**: `feat/a11y-ci`
**Modified files**:
- `frontend/src/index.css` — palette U light: `--c-text-2` #575c75, `--c-text-3`/`--c-muted` #63677a, `--c-ring` #7d8197, `--c-success` #0f766e, `--c-warning` #fcd34d (fill only), new `--c-warning-text` #a16207, `--c-danger`/`--c-delete` #9f1239, `--c-delete-hover` #881337, `--c-shared-light` #6f79b8, status border tints recomputed.
- Every `color: var(--c-warning)` (text and informative icons) → `--c-warning-text`: `cards.module.css`, `StockRow.module.css`, `StockDetailPage.module.css`, `InventorySearchBar.module.css`, `LeafletAccordion.module.css`, `RegulatoryInfoSection.module.css`, `PendingBadge.module.css`, `SyncStatusBadge.module.css`, `Toast.module.css`. The three remaining `var(--c-warning)` are fills (dot, routine strip, toast edge).
- `frontend/src/components/RoutineCard.jsx` / `.module.css` — the time text is plain secondary text (`.timeText`); `statusTokens` no longer returns a text colour.
- Literal tints → `color-mix()` of the tokens (`buttons.module.css`, `SettingsPage.module.css`, `AlertBanner.module.css`, `RoutineCard.module.css`); `#60a5fa` → `--c-shared`; `var(--c-error, #e53e3e)` → `--c-danger`; card hover `#fdfdfd` → `--c-bg`.
- `frontend/src/components/InventorySearchBar.module.css` — chip count: colour instead of `opacity: 0.75` (it fell to 3.65:1).
- `frontend/src/components/__tests__/RoutineCard.test.jsx` — the time text stays plain in the three states.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | 0 `color-contrast` in the a11y spec | `docs/tasks/evidence/T139/a11y_run.txt`, `a11y_contrast.txt` | PASS (0; 44 tests pass, the rest fail only on T140/T141 rules) |
| 2 | No warning text on the fill token | `docs/tasks/evidence/T139/warning_text.txt` | PASS (only 3 fills left) |
| 3 | No `#60a5fa`, `#e53e3e`, `--c-error` | `docs/tasks/evidence/T139/literals.txt` | PASS (0) |
| 4 | Unit suite, ESLint, Prettier | `docs/tasks/evidence/T139/vitest.txt` | PASS (2130 tests) |
| 5 | Routine and inventory E2E | `docs/tasks/evidence/T139/e2e.txt` | PASS (49) |
| 6 | Visual check (extra) | `docs/tasks/evidence/T139/visual_today_inventory_product.png` | matches palette U |

### Design decisions

- **All warning text and informative icons** (low-stock package, regulatory chip icon, toast icon) move to `--c-warning-text`: the logo yellow is 1.44:1 on white, below even the 3:1 for icons. The yellow stays as the fill (dots, strips, chip borders, toast edge), as the user chose.
- **Tints as `color-mix()` of the tokens**, not new rgba literals, so they follow the palette (and dark mode in P6). The app already used `color-mix` in `PendingBadge`.
- **The chip count was the only extra failure** once the tokens changed: its 75 % opacity diluted the grey. Fixed by colour; the active and Atención chips inherit their chip's colour.
- **Black overlays/shadows stay literal** (`layout`, `InstallSheet`, scanner): they are deliberately dark in any theme.
