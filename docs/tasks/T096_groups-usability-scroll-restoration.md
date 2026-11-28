# T096 — Grupos utilizables y restauración de scroll

## Context

Los grupos existen, se pintan y se pliegan, pero el estado de plegado es
estado local del componente (`InventoryPage.jsx:53`, `useState({})`): abres un
producto, vuelves y todo está desplegado otra vez. Plegar nunca compensa, así
que la función que ya resolvería medio problema está muerta. Además los
productos sin grupo se pintan tras todas las secciones sin cabecera propia
(:232), colgando visualmente del último grupo.

Y volver del detalle aterriza arriba del todo.

Plan: `docs/plans/inventory-at-scale.md`, fase 5.

**Dependencies**: T093.

## Objective

Que plegar un grupo compense, que se sepa siempre en qué sección estás, que
«Sin grupo» sea una sección de verdad, y que volver del detalle te deje donde
estabas.

## Step 1 — Persistir el plegado

`collapsed` pasa a `localStorage`, con una clave por grupo. Sigue el patrón de
`utils/scannerCamera.js`, que ya persiste una preferencia pequeña de UI con
lectura tolerante a fallos.

- Clave única para la app, con el id de grupo dentro del valor (un objeto
  `{ [groupId]: true }` serializado, no una clave por grupo suelta).
- Lectura defensiva: si el JSON está corrupto o ausente, todo desplegado.
- Los ids de grupos que ya no existen se ignoran al leer y se limpian al
  escribir.

## Step 2 — Cabeceras pegajosas

Las cabeceras de sección pasan a `position: sticky`.

**Coordina con la barra de búsqueda de T093**, que también es pegajosa. Las
dos capas necesitan `top` y `z-index` definidos explícitamente:

- La barra de búsqueda + chips es la capa superior y su altura define el `top`
  de las cabeceras.
- Si la altura de la barra es variable (los chips hacen wrap en pantallas
  estrechas), mide con una variable CSS o un `ResizeObserver` — no la
  codifiques a mano en dos sitios.

Verifica en un viewport estrecho (360 px) que las cabeceras no se meten por
debajo de la barra al desplazar.

## Step 3 — Sección «Sin grupo»

Los productos sin grupo efectivo pasan a tener su propia cabecera, con
recuento y plegado, idéntica a las demás. Se pinta la última.

Recuerda que el grupo es por usuario (`effectiveGroupId`, `my_group ?? group`):
en productos compartidos es normal que esté vacío, así que esta sección tiene
contenido real, no residual.

Si no hay ningún producto sin grupo, la sección no se pinta.

## Step 4 — Punto de severidad agregado en la cabecera

Cada cabecera de grupo lleva un punto que resume lo peor que hay dentro:
`danger` si algún producto del grupo es `critical` o tiene caducidad
`reached`; `warning` si alguno es `low` o `soon`; nada si todos están bien.

Así un grupo plegado sigue avisando de que dentro hay algo rojo, que es lo que
hace que plegar sea seguro.

Reutiliza el predicado de atención que T093 dejó en `utils/stockAlerts.js`.

## Step 5 — Restauración de scroll

**No uses `navigate(-1)`.** Hay tres puntos de entrada al detalle y desde uno
de ellos un *back* es incorrecto:

| Origen | Fichero |
|--------|---------|
| La lista | `StockRow` (antes `StockCard.jsx:32`) |
| El detalle de rutina | `RoutineDetailPage.jsx:190` |
| El formulario, tras guardar | `StockFormPage.jsx:175` y `:230` |

Desde el formulario, un *back* devolvería al formulario de edición recién
enviado. Desde el detalle de rutina, el *back* es correcto pero la etiqueta
«Volver al inventario» mentiría.

En su lugar: `InventoryPage` guarda `window.scrollY` al desmontarse y lo
restaura al montarse. El enlace de vuelta (`StockDetailPage.jsx:228`) se queda
como está. Esto funciona desde cualquier origen y también para los enlaces
nuevos del banner de alertas.

Guarda la posición en `sessionStorage` o en un ref de módulo — no en el estado
de React Router, que se pierde igual. Restaura solo si la lista no está
filtrada, o guarda también el filtro: decide y documéntalo.

## Step 6 — Tests

- `pages/__tests__/InventoryPage.test.jsx`: el plegado sobrevive a un
  desmontaje y remontaje; un `localStorage` corrupto no rompe la página; la
  sección «Sin grupo» aparece solo con contenido; el punto agregado refleja lo
  peor del grupo; el scroll se restaura al remontar.
- E2E: extiende `inventory.spec.js` (o crea `inventory-groups.spec.js` si
  queda más limpio) con plegar un grupo, navegar a un detalle, volver y
  comprobar que sigue plegado **y** que la posición de scroll se conservó.

## DoD — Definition of Done

1. Plegar un grupo, navegar al detalle de un producto y volver: el grupo sigue plegado (test unitario y e2e).
2. Un `localStorage` con JSON inválido en la clave de plegado no rompe la página: se renderiza todo desplegado (test explícito).
3. En un viewport de 360 px, las cabeceras de grupo no quedan tapadas por la barra de búsqueda al desplazar (evidencia con captura o assert de posición).
4. «Sin grupo» tiene cabecera con recuento, y no se pinta si está vacía.
5. La cabecera de un grupo plegado que contiene un producto crítico muestra punto `danger`.
6. Volver del detalle conserva la posición de scroll, y **no** se ha introducido `navigate(-1)` en `StockDetailPage` (`rg` explícito).
7. `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage` con gates PASS.
8. La spec de grupos en verde en `chromium-dev`, 3 pasadas sin `--retries`.
9. `npm run lint -- --max-warnings 0` y `npm run format:check` limpios.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Sin `navigate(-1)` | `rg -n "navigate\(-1\)" frontend/src/pages/StockDetailPage.jsx ; rg -n "backToInventory" frontend/src/pages/StockDetailPage.jsx` | `back_link.txt` | Sin `navigate(-1)`; el `<Link>` sigue |
| 2 | Tests de grupos | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run InventoryPage 2>&1 \| tail -25` | `groups_tests.txt` | 0 failed |
| 3 | Sticky a 360 px | Captura manual del viewport estrecho desplazado | `sticky_360.png` | Cabecera visible bajo la barra, no tapada |
| 4 | Cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1 \| tail -15` | `coverage.txt` | Gates PASS |
| 5 | E2E grupos ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test inventory --project=chromium-dev 2>&1 \| tail -5` | `e2e_groups.txt` | 3/3 con 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/InventoryPage.jsx` | MODIFY |
| `frontend/src/pages/InventoryPage.module.css` | MODIFY |
| `frontend/src/utils/inventoryPrefs.js` | CREATE (plegado + scroll persistidos) |
| `frontend/src/utils/__tests__/inventoryPrefs.test.js` | CREATE |
| `frontend/src/pages/__tests__/InventoryPage.test.jsx` | MODIFY |
| `frontend/src/styles/cards.module.css` | MODIFY (si la cabecera sticky lo necesita) |
| `e2e/tests/inventory.spec.js` | MODIFY |

## Execution evidence

**Date**: 2026-08-11

**Modified files**:
- `frontend/src/utils/inventoryPrefs.js` — CREATE. Collapse map in `localStorage`, scroll
  offset in `sessionStorage`, both read defensively.
- `frontend/src/utils/__tests__/inventoryPrefs.test.js` — CREATE (21 tests).
- `frontend/src/pages/InventoryPage.jsx` — MODIFY. Persisted collapse, unified sections
  including a real "No category" one, aggregated severity dot, measured sticky offset,
  scroll save/restore.
- `frontend/src/pages/InventoryPage.module.css` — MODIFY. `.groupHeaderSticky`, `.groupDot`.
- `frontend/src/components/InventorySearchBar.jsx` + `.module.css` — MODIFY. Accepts
  `barRef`; the hardcoded height token is gone.
- `frontend/src/utils/stockAlerts.js` — MODIFY. `worstSeverity` added.
- `frontend/src/pages/__tests__/InventoryPage.test.jsx` — MODIFY (+14 tests, 3 fixed).
- `frontend/src/test/setup.js` — MODIFY. `sessionStorage` was never cleared between tests.
- `e2e/tests/inventory-groups.spec.js` — CREATE (6 tests).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | A folded section is still folded after visiting a product | `evidence/T096/e2e_groups.txt` | PASS |
| 2 | Corrupt stored preference renders everything expanded | `evidence/T096/groups_tests.txt` | PASS |
| 3 | At 360 px a pinned header sits at 136 px, exactly under the bar | `evidence/T096/sticky_360.png` | PASS |
| 4 | "No category" has a header with a count, absent when empty | `evidence/T096/groups_tests.txt` | PASS |
| 5 | A folded section still shows its danger dot | `evidence/T096/e2e_groups.txt` | PASS |
| 6 | Scroll restored; no `navigate(-1)`, the `<Link>` stands | `evidence/T096/back_link.txt` | PASS |
| 7 | Coverage gates 97.46 / 95.14 / 96.49 / 98.48 vs 95 / 93 / 95 / 95 | `evidence/T096/coverage.txt` | PASS |
| 8 | `inventory-groups.spec.js` 6/6, three consecutive runs, `--retries=0` | `evidence/T096/e2e_groups.txt` | PASS |
| 9 | `lint --max-warnings 0` + `format:check` clean | `evidence/T096/lint_format.txt` | PASS |
| 10 | Full e2e suite 98/98 | `evidence/T096/e2e_full.txt` | PASS |

Unit suite: **1781 tests, 104 files, all passing**. The spec also survives
`--repeat-each=3 --retries=0`: 18/18.

### Design decisions

- **Saving the scroll offset took three attempts, and the first two were wrong.** Reading
  `window.scrollY` in an effect cleanup records 0, and so does a scroll listener: navigating
  away fires a reset-to-0 scroll that lands *after* `location.pathname` has become the new
  route but *before* React tears the page down. Traced in a real browser rather than
  reasoned about. The fix tracks the offset into a ref and ignores scroll events that arrive
  once `window.location.pathname` no longer matches the route captured at mount — an exact
  signal, not a guess about intent. The pathname is captured from `window.location` rather
  than compared with the router's, so the guard is inert under a MemoryRouter instead of
  always-false in tests.
- **The restore also seeds the tracker.** Without it, returning and then leaving again
  without touching the scroll would save 0 and lose the position the user was just given.
- **The sticky offset is measured with `getBoundingClientRect`, not `contentRect`.** The
  first version used the ResizeObserver's `contentRect`, which excludes the bar's ~18px of
  padding — enough for a pinned header to sit *under* the bar. Caught by measuring positions
  in the browser at 360 px, not by reading the code.
- **Valid section keys come from `groups`, not from the sections on screen.** A group with
  nothing visible under the current filter still exists, and its folded state should outlive
  the search; only a deleted group is pruned.
- **Grouped and ungrouped render through one code path.** "No category" being a section like
  any other is what gives it a header, a count and folding for free, instead of a second
  rendering branch to keep in step.
- **All of the e2e flakiness was mine, and had one root cause.** The stock list and the group
  list are two queries; until the groups land, every product is ungrouped and the page
  renders a single "No category" section which even carries a severity dot. Tests were
  asserting on that intermediate frame. A `settled()` helper waits for a real group section
  before any structural read. Two further bugs fell out of the same investigation: a
  `.filter({ has: ... }).first()` locator re-evaluates on every use and can silently point at
  a different section, and one test folded the section containing the product it then tried
  to click. None of it was latency — the `--repeat-each` runs reproduced it 5/10 and 3/3.
- **`setup.js` never cleared `sessionStorage`**, which only started to matter now that the
  page stores something there. Fixed at that layer rather than per test file.
