# T146 — Escala tipográfica

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 1,
«Typography». Hallazgos UX-010 y la base de UX-011.

Hoy hay **22 tamaños distintos** en 47 ficheros CSS, y **33 usos por debajo de
12 px** (0.7 rem = 11.2 px ×21, 0.65 rem ×6, 0.625 rem ×1, 0.6 rem = 9.6 px
×2, 0.72 rem…). Recuento actual:
`grep -rhoE "font-size:\s*[^;]+" frontend/src --include=*.css | sort | uniq -c | sort -rn`.

T148 añadirá el ajuste «Tamaño del texto», que cambia el tamaño de `html`;
para que toda la app lo siga, todos los tamaños tienen que estar en `rem` y
salir de la escala.

**Dependencies**: None.

## Objective

Todos los `font-size` de la app salen de una escala de tokens en `rem`, con
ningún texto por debajo de 12 px y el texto de cuerpo a 16 px.

## Step 1 — Tokens

En `index.css`, `:root`:

| Token | Valor | Uso típico |
|-------|-------|-----------|
| `--fs-xs` | `0.75rem` (12 px) | Metadatos, etiquetas de la barra inferior, contadores |
| `--fs-sm` | `0.875rem` (14 px) | Texto secundario, filas compactas, ayudas |
| `--fs-md` | `1rem` (16 px) | Cuerpo, campos, botones |
| `--fs-lg` | `1.125rem` (18 px) | Títulos de tarjeta y de sección |
| `--fs-xl` | `1.375rem` (22 px) | Títulos de página |
| `--fs-2xl` | `1.75rem` (28 px) | Título de login / pantallas vacías grandes |

Seis tamaños (el plan permite hasta ocho; no añadir más sin justificarlo en
las decisiones de diseño). `body` a `var(--fs-md)`.

## Step 2 — Migrar los 47 ficheros

Regla de mapeo (redondear al token más cercano, nunca por debajo de 12 px):

| Hoy | Token |
|-----|-------|
| 0.6–0.78 rem | `--fs-xs` |
| 0.8–0.9 rem | `--fs-sm` |
| 0.95–1.05 rem | `--fs-md` |
| 1.1–1.25 rem | `--fs-lg` |
| 1.5 rem | `--fs-xl` |

Excepciones permitidas:
- `max(1rem, 1em)` de los campos (evita el zoom de iOS): queda igual.
- `inherit`.

Donde un salto de 0.8 → 0.875 rem rompa una fila compacta (inventario,
historial, lotes) por altura o ancho, ajustar el espaciado del componente, no
el tamaño. Las filas siguen a 44 px de objetivo táctil.

## Step 3 — Comprobar reflujo

1. Capturas de las pantallas principales a 412 y 320 px (`make screenshots` y
   el script de capturas del informe,
   `docs/plans/frontend-ux-audit/tools/capture.mjs`).
2. A 320 px, sin scroll horizontal en Hoy, Inventario, Producto, Historial y
   Ajustes (`document.documentElement.scrollWidth <= innerWidth`).
3. Comparar con las capturas anteriores: los textos crecen un poco; nada debe
   cortarse ni solaparse. Los nombres de producto pueden seguir con elipsis
   (las dos líneas son de la fase 2, UX-013).

## Step 4 — Tests

Los tests unitarios no miden tamaños; ejecutar la suite y la E2E completa de
`chromium-dev` (un cambio de altura de fila puede romper specs que dependen de
posiciones o de `scrollIntoView`: MEMORY, contratos de la fila de stock).

## DoD — Definition of Done

1. `grep -rhoE "font-size:\s*[^;]+" frontend/src --include=*.css | grep -v "var(--fs-" ` solo devuelve las excepciones del Step 2.
2. Ningún tamaño por debajo de 12 px: 0 resultados de `grep -rnE "font-size:\s*0\.(6|7)[0-9]*rem" frontend/src --include=*.css`.
3. Sin scroll horizontal a 320 px en las 5 pantallas.
4. E2E de `chromium-dev` completa en verde, incluido el spec a11y.
5. Suite unitaria, ESLint y Prettier en verde.
6. Capturas regeneradas y revisadas.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tamaños fuera de escala | greps del DoD 1–2 | `evidence/T146/font_sizes.txt` | solo excepciones; 0 < 12 px |
| 2 | Reflujo 320 px | script de capturas con medición de `scrollWidth` | `evidence/T146/reflow320.txt` + capturas | 5 × sin scroll |
| 3 | E2E | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev --retries=0` | `evidence/T146/e2e.txt` | 0 fallos |
| 4 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` + eslint + prettier | `evidence/T146/vitest.txt` | 0 fallos |
| 5 | Capturas | `make screenshots` | `evidence/T146/screenshots.txt` | revisadas |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/index.css` | MODIFY |
| Los 47 `*.module.css` con `font-size` (`grep -rlE "font-size" frontend/src --include=*.css`) | MODIFY |
| `docs/screenshots/*.png` | MODIFY |

## Execution evidence

**Date**: 2026-11-19
**Branch**: `feat/appearance-phase1`
**Modified files**:
- `frontend/src/index.css` — five scale tokens (`--fs-xs` 12 px, `--fs-sm` 14, `--fs-md` 16, `--fs-lg` 18, `--fs-xl` 22, all rem); `body` at `--fs-md`.
- 46 `*.module.css` — every `font-size` in rem mapped to the scale (192 rules: 56 xs, 104 sm, 23 md, 5 lg, 4 xl).
- `frontend/src/styles/buttons.module.css` — `.formSecondaryBtn` min width 128 px → 9.5 rem (see decisions).
- `frontend/src/pages/StockDetailPage.jsx` / `.module.css` — the product header wraps: name and total keep the first line, and category, pin and consume move together (`headerActions`) to a second one, on the right.
- `docs/screenshots/*.png` — regenerated.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Only scale tokens; nothing under 12 px | `docs/tasks/evidence/T146/font_sizes.txt` | PASS (only `inherit` and `max(1rem, 1em)` left; 0 sizes < 0.8 rem) |
| 2 | No horizontal scroll at 320 px (and 412) on Today, Inventory, Product, History, Settings | `docs/tasks/evidence/T146/reflow320.txt`, `product_header_320_412.png` | PASS (10/10) |
| 3 | Full `chromium-dev` E2E incl. a11y | `docs/tasks/evidence/T146/e2e.txt` | PASS (196 passed, 0 backend reloads). First run: `e2e_first_run_fail.txt` (1 real failure, fixed) |
| 4 | Unit suite, ESLint, Prettier | `docs/tasks/evidence/T146/vitest.txt` | PASS (2146) |
| 5 | Screenshots | `docs/tasks/evidence/T146/screenshots.txt` | PASS (regenerated, reviewed) |

### Design decisions

- **Five sizes, not six.** The task listed `--fs-2xl` (28 px) for the login title, but nothing in the app maps to it (the largest rule was 1.5 rem, the OTP input). An unused token was left out; the plan allows up to eight.
- **Page titles and OTP digits to `--fs-xl`, not the mapping table's `--fs-lg`.** The only 1.25 rem rules are `.pageTitle`, the routine detail title and the OTP slots: the task's usage column puts page titles at 22 px, and mapping 20 px down to 18 would have flattened the hierarchy against 18 px card titles. 1.5 rem (the invisible OTP input) also to `--fs-xl`, so it matches its slots.
- **The secondary form button width failed a real check** (`stockform-buttons-visual.spec`, first run): at 14 px, «Share with…» (icon + text) measured 128.95 px and outgrew a fixed `min-width: 128px`, so it was no longer the same width as «Add batch» and «Cancel». Now `9.5rem`: wide enough at 14 px, and it grows with the text-size setting (T148). Re-run 3× green before the full suite.
- **Product header**: at 320 px the larger type cut the name to «Metfo» and broke «18 total» over three lines (`reflow320_before_header_fix.png`). There was no horizontal scroll, so the probe alone would not have caught it — only the contact sheet did. Fixed locally (`headerRow`, `headerActions`) rather than in the shared `cardHeader`, which other cards use. At 412 px the actions also wrap now, which keeps the full name visible.
