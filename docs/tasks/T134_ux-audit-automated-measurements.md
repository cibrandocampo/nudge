# T134 — Auditoría UX: mediciones automáticas

## Context

Plan: [docs/plans/frontend-ux-audit.md](../plans/frontend-ux-audit.md),
sección «Pass 3 — Automated measurements».

Las capturas (T133) muestran la app; esta tarea la **mide**, para que los
hallazgos lleven números y no impresiones: violaciones WCAG, contraste,
tamaño de los objetivos táctiles, cuántos tamaños de letra o variantes de
botón usa realmente el CSS, y qué pasa con el texto ampliado.

Igual que T133: nada cambia en el repositorio. `@axe-core/playwright` se
instala **dentro del contenedor desechable**, nunca en `e2e/package.json`.

**Dependencies**: T133 (reutiliza `docs/plans/frontend-ux-audit/tools/capture.mjs` para llegar a cada estado).

## Objective

Dejar en `docs/plans/frontend-ux-audit/measurements/` los datos en bruto
(JSON) y un `SUMMARY.md` en español con las cifras clave de las cinco
mediciones.

## Step 1 — axe-core en cada pantalla

Script `tools/measure.mjs` que reutiliza la navegación de `capture.mjs` (los
mismos estados, solo en `m412` y `d1280`) y, en cada estado, ejecuta axe con
las etiquetas `wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa`.

Ejecutar con axe instalado en el contenedor:

```bash
docker run --rm --network host \
  -v "$PWD/docs/plans/frontend-ux-audit/tools":/e2e/tools \
  -v "$PWD/docs/plans/frontend-ux-audit/measurements":/work/out \
  -w /e2e nudge-e2e sh -c "npm i --no-save @axe-core/playwright@4 >/dev/null 2>&1 && node /e2e/tools/measure.mjs"
```

Salida: `measurements/axe.json` (por estado: id de regla, impacto, número de
nodos, selector del primer nodo). Deduplicar por regla en el resumen.

## Step 2 — Matriz de contraste de los tokens

Con un pequeño script Node (en el contenedor `frontend` o en `nudge-e2e`), la
relación de contraste WCAG de cada token de color de
`frontend/src/index.css` frente a `--c-surface` y `--c-bg`, y de las parejas
reales de texto/fondo que se usen en el CSS (p. ej. `--c-surface` sobre
`--c-primary`, `--c-brand-text` sobre `--c-brand`, los colores de estado sobre
sus fondos `rgba` compuestos sobre blanco). Marcar cada pareja con su umbral:
4.5 (texto), 3.0 (texto grande / no textual). Salida: `measurements/contrast.json`.

El plan ya trae la medición del 2026-11-18 (`--c-text-3` 2.56, `--c-success`
2.28, `--c-warning` 2.94, `--c-delete` 1.90…): la tarea la confirma y la
amplía a las parejas reales.

## Step 3 — Objetivos táctiles

En cada estado (`s360` y `m412`), recoger todos los elementos interactivos
(`a[href], button, input, select, textarea, [role=button], [role=tab],
[role=checkbox], [tabindex]:not([tabindex="-1"])`) visibles, con su caja
(`getBoundingClientRect`), su texto o `aria-label` y su selector. Marcar:

- **< 24×24 px** sin el espaciado que permite la excepción de 2.5.8 → fallo AA;
- **< 44×44 px** → por debajo de la meta de usabilidad.

Salida: `measurements/targets.json` y, en el resumen, el recuento por
componente (agrupar por clase CSS de módulo, p. ej. `btnIcon`).

## Step 4 — Inventario del sistema de diseño desde el CSS

Sobre `frontend/src/**/*.css`, contar valores distintos y usos de:
`font-size`, `color`/`background`/`border-color` literales (hex, `rgb[a]`)
fuera de `index.css`, `border-radius`, `padding`/`gap` (en rem/px), tamaños de
icono (`size=` en JSX: `sm`/`md`/`lg`), y clases de `styles/buttons.module.css`
con sus usos en JSX (`grep -rn "buttons\.<clase>"`). Salida:
`measurements/css_inventory.json`.

Referencia de partida (2026-11-18): 20 tamaños de letra, 27 clases de botón,
25 literales `rgba()`. Explicar cualquier diferencia.

## Step 5 — Texto ampliado

Para `today`, `inventory`, `product__detail`, `product__add-lot-form` y
`settings`:
- **zoom 200 %** a 1280 px de ancho (equivale a reflow a 640 CSS px) y
  **reflow a 320 CSS px** (WCAG 1.4.10): capturar y detectar scroll horizontal
  (`document.documentElement.scrollWidth > clientWidth`);
- **text spacing** (WCAG 1.4.12): inyectar el CSS de prueba de W3C
  (line-height 1.5, letter-spacing 0.12em, word-spacing 0.16em, párrafos 2em)
  y detectar texto recortado (`scrollHeight > clientHeight` en elementos con
  `overflow: hidden`).

Capturas en `measurements/scaling/`; resultados en `measurements/scaling.json`.

## Step 6 — Resumen

`measurements/SUMMARY.md`, en español: una sección por medición con las cifras
clave, las 10 peores violaciones axe por número de pantallas afectadas, los 10
componentes con más objetivos por debajo de 44 px, la tabla de contraste
(✅/❌ por umbral) y el inventario del CSS. Sin propuestas de solución (eso es
T137), solo datos y dónde ocurren.

## DoD — Definition of Done

1. Existen los cinco JSON: `ls docs/plans/frontend-ux-audit/measurements/{axe,contrast,targets,css_inventory,scaling}.json` sin errores, y cada uno es JSON válido (`node -e "JSON.parse(require('fs').readFileSync(f))"` por fichero).
2. axe se ejecutó en todos los estados de T133 en `m412` y `d1280`: el número de entradas de `axe.json` = número de estados de `screens/INDEX.md` × 2 (descontando los «no alcanzable»).
3. `contrast.json` incluye todos los tokens de color de `index.css`: `grep -oE "^\s*--c-[a-z0-9-]+:\s*#" frontend/src/index.css | wc -l` ≤ número de tokens en el JSON.
4. `targets.json` cubre `s360` y `m412` en todos los estados.
5. `SUMMARY.md` tiene las cinco secciones (`grep -cE "^## " …` ≥ 5).
6. `e2e/package.json` y `e2e/package-lock.json` sin cambios: `git diff --quiet e2e/` → código 0.
7. `git status --short` sin ficheros nuevos de esta tarea.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Ejecución de mediciones | `docker run … node /e2e/tools/measure.mjs` | `evidence/T134/measure_run.txt` | sin errores no controlados |
| 2 | JSON válidos | validación del DoD 1 | `evidence/T134/json_valid.txt` | 5 × OK |
| 3 | Cobertura axe y objetivos | recuentos del DoD 2 y 4 | `evidence/T134/coverage.txt` | iguales a lo esperado |
| 4 | Tokens cubiertos | comparación del DoD 3 | `evidence/T134/tokens.txt` | ningún token sin medir |
| 5 | Repo intacto | `git diff --stat e2e/; git status --short` | `evidence/T134/git_status.txt` | vacío para esta tarea |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/plans/frontend-ux-audit/tools/measure.mjs` | CREATE |
| `docs/plans/frontend-ux-audit/measurements/*.json` | CREATE |
| `docs/plans/frontend-ux-audit/measurements/scaling/*.png` | CREATE |
| `docs/plans/frontend-ux-audit/measurements/SUMMARY.md` | CREATE |

## Execution evidence

**Date**: 2026-11-18
**Branch**: `feat/add-lot-entry-modes` (uncommitted PR #105 `/fix` changes present; this task adds nothing to the repo tree)
**Modified files** (all gitignored):
- `docs/plans/frontend-ux-audit/tools/measure.mjs` — CREATED: the five measurements.
- `docs/plans/frontend-ux-audit/tools/capture.mjs` — MODIFIED: exports `SCENES`, `WIDTHS`, `KNOWN_UNREACHABLE` and the helpers, and runs `main()` only when executed directly, so `measure.mjs` (and T136) walk exactly the same states.
- `docs/plans/frontend-ux-audit/measurements/{axe,contrast,targets,css_inventory,scaling}.json`, `scaling/*.png`, `SUMMARY.md` — CREATED.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Run without unhandled errors | `docs/tasks/evidence/T134/measure_run.txt` | PASS (exit 0, 137 `ok`, 0 `FAIL`) |
| 2 | Five valid JSON files | `docs/tasks/evidence/T134/json_valid.txt` | PASS (5 × OK) |
| 3 | axe on every T133 state at m412 + d1280 | `docs/tasks/evidence/T134/coverage.txt` | PASS (84 = 43 + 41, same as INDEX) |
| 4 | Every `--c-*` token measured | `docs/tasks/evidence/T134/tokens.txt` | PASS (20 hex tokens ≤ 24 measured = all 24 `--c-*`) |
| 5 | targets.json covers s360 and m412 | `docs/tasks/evidence/T134/coverage.txt` | PASS (43 + 43) |
| 6 | SUMMARY.md has the five sections | `docs/tasks/evidence/T134/summary_sections.txt` | PASS (5) |
| 7 | `e2e/` untouched, no new repo files | `docs/tasks/evidence/T134/git_status.txt` | PASS (`git diff --quiet e2e/` = 0; only the 9 pre-existing `/fix` files) |
| 8 | capture.mjs still runs standalone after the export refactor (extra) | `docs/tasks/evidence/T134/capture_still_runs.txt` | PASS |

### Design decisions

- **The state count is 43, not 45.** The task text and the plan were written assuming 45 scenes; capture.mjs has 43. axe therefore runs 43 (m412) + 41 (d1280, no install banner/sheet) = 84 times; DoD 2 compares against INDEX.md, which agrees.
- **Contrast pairs come from the CSS rules**, not a hand-picked list: every rule setting both `color` and `background`, with `var()` resolved and translucent backgrounds composited over white. Real rendered text is covered by axe's `color-contrast`.
- **Own WCAG 2.5.8 probe alongside axe**: implements the 24 px circle spacing exception and also reports the 44 px usability goal, which axe does not.
- **Text-spacing clipping is reported as a diff** (clipped only with the W3C spacing CSS), so intentional ellipsis is not double-counted.
- **Baseline numbers differ from the plan's quick count** and the summary explains why: 22 font-size values (20 numeric + `inherit` + `max()`), 21 literal colours outside `index.css` (the plan's 25 `rgba()` included `index.css`).
- **`otpHiddenInput`** (transparent on transparent, ratio 1) is a deliberately invisible input and is left out of the contrast top list.
