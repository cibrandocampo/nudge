# T093 — Buscador y chips de filtro

## Context

La pantalla de inventario no tiene ningún control de búsqueda, filtro u orden.
El orden es alfabético desde el servidor (`views.py:76`) pero es invisible: no
hay cabeceras pegajosas ni índice. Para llegar a un producto concreto hay que
bajar y leer.

Es la capa cuyo valor no deja de crecer con el inventario: un buscador
convierte una lista de cualquier tamaño en una lista de un elemento.

Todo se resuelve en cliente. `useStockList` se trae la colección entera sin
paginación (`useStock.js:15`) y la caché está persistida, así que la búsqueda
es instantánea, funciona offline y no toca el backend.

Plan: `docs/plans/inventory-at-scale.md`, fase 3.

**Dependencies**: T092.

## Objective

Una barra de búsqueda y una fila de chips de filtro, ambas pegajosas bajo el
título, que filtren la lista en cliente sin latencia y sin conexión.

## Step 1 — `utils/stockSearch.js`

Módulo nuevo con la normalización y el emparejamiento, para que la página no
contenga lógica de matching.

```js
// normalise(s) → minúsculas, NFD, sin diacríticos
//   'Hidroferol' y 'hidroferól' emparejan; 'Gasas' y 'gasas' también.
// matchesStock(stock, query, groupName) → boolean
```

Campos sobre los que busca: `stock.name`, el **nombre del grupo efectivo** y
cualquier `lot.lot_number` de sus lotes.

**No busca por `gtin`** — decisión cerrada con el usuario: son 14 dígitos que
solo emparejarían pegándolos, nunca escribiéndolos.

El grupo efectivo sale de `effectiveGroupId(stock)` (`utils/stockGroup.js`),
que ya centraliza el fallback `my_group ?? group`. No reimplementes esa regla.

## Step 2 — `InventorySearchBar.jsx`

Componente nuevo con su `.module.css`, que contiene el input y los chips.

**Input**: testid `stock-search`, con `type="search"`, placeholder desde i18n,
botón de limpiar cuando hay texto. Filtra según se escribe (sin debounce: es
en memoria).

**Chips**: fila desplazable horizontalmente, selección única, cada uno con su
recuento:

| Chip | Predicado |
|------|-----------|
| `Todo` | todos los productos |
| `⚠ Atención` | `stock_severity` en `critical`/`low` **o** `expiry_severity` en `reached`/`soon` |
| Uno por grupo | `effectiveGroupId(stock) === group.id` |
| `Sin grupo` | sin grupo efectivo, o con uno que no está en la lista de grupos |

El predicado de `Atención` es exactamente el mismo que usa el banner de T090.
Extrae ese predicado a `utils/stockAlerts.js` y consúmelo desde los dos sitios
en lugar de escribirlo dos veces.

Los chips con recuento 0 no se pintan. `Todo` es el estado inicial.

Testids: `stock-filter-chip` con `data-chip` (`all` / `attention` /
`group-<id>` / `ungrouped`) y `data-active`.

## Step 3 — Cablear en `InventoryPage`

Estado de página: `query` y `activeChip`. La lista visible se deriva de
`stocks` aplicando primero el chip y luego la búsqueda.

**Cuando hay búsqueda con texto o un chip distinto de `Todo`:**

- Las secciones de grupo **se aplanan** en una sola lista de resultados.
  Agrupar mientras filtras es ruido.
- El banner de alertas de T090 **se oculta**.
- La sección de Destacados **se ocultará** (la introduce T095 — deja el punto
  de enganche preparado, no la implementes aquí).

**Estado vacío**: si el filtro no deja nada, un `EmptyCard` con mensaje propio
y un botón para limpiar el filtro. No reutilices el `inventory.emptyTitle`
actual, que significa «no tienes productos» y es otra cosa.

La barra es `position: sticky` bajo el título. Ojo con el paso 1 de T096: las
cabeceras de grupo también serán pegajosas y las dos capas tienen que tener
sus `top` y su `z-index` definidos explícitamente, o las cabeceras se meten
por debajo de la barra.

## Step 4 — i18n

Claves nuevas en los tres locales: placeholder del buscador, etiquetas de los
cuatro tipos de chip, mensaje de estado vacío filtrado, aria-label del botón
de limpiar. Paridad verificada.

## Step 5 — Tests

- `utils/__tests__/stockSearch.test.js` **nuevo**: emparejamiento por nombre,
  por grupo y por número de lote; insensibilidad a mayúsculas y a tildes en
  ambos sentidos (query con tilde contra dato sin tilde y viceversa); que
  `gtin` **no** empareja; query vacía devuelve todo.
- `components/__tests__/InventorySearchBar.test.jsx` **nuevo**: recuentos
  correctos, chip activo, chips con recuento 0 ausentes, limpiar.
- `pages/__tests__/InventoryPage.test.jsx`: aplanado con filtro activo, banner
  oculto con filtro activo, estado vacío filtrado.
- E2E **nueva** `e2e/tests/inventory-search.spec.js`: buscar un producto por
  nombre parcial y comprobar que la lista se reduce; activar el chip de un
  grupo y comprobar el recuento; limpiar y volver al estado inicial.

## DoD — Definition of Done

1. Buscar por un fragmento de nombre reduce la lista sin petición de red (verificable en el test unitario: el mock de `api` no recibe llamadas nuevas).
2. La búsqueda empareja con y sin tildes en ambos sentidos (test unitario explícito).
3. `gtin` no es campo de búsqueda: buscar un GTIN de la seed no devuelve el producto (test unitario explícito).
4. Con filtro activo, los grupos se aplanan y el banner de alertas no se renderiza.
5. El predicado de `Atención` está definido en un solo sitio y lo consumen el banner y el chip (`rg` sobre la definición devuelve una sola).
6. Paridad i18n en los tres locales.
7. `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage` con gates PASS.
8. `inventory-search.spec.js` en verde en `chromium-dev`, 3 pasadas sin `--retries`.
9. `npm run lint -- --max-warnings 0` y `npm run format:check` limpios.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Predicado único | `rg -n "critical.*low\|attention" frontend/src/utils/stockAlerts.js frontend/src/components/InventorySearchBar.jsx frontend/src/pages/InventoryPage.jsx` | `predicate.txt` | Una sola definición, dos consumidores |
| 2 | Tests de búsqueda | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run stockSearch InventorySearchBar 2>&1 \| tail -20` | `search_tests.txt` | 0 failed |
| 3 | Paridad i18n | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const f=['en','es','gl'].map(l=>Object.keys(require('./src/i18n/'+l+'.json')).sort()); console.log(JSON.stringify(f[0])===JSON.stringify(f[1]) && JSON.stringify(f[1])===JSON.stringify(f[2]), f[0].length)"` | `i18n_parity.txt` | `true` + nº de claves |
| 4 | Cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1 \| tail -15` | `coverage.txt` | Gates PASS |
| 5 | E2E búsqueda ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test inventory-search --project=chromium-dev 2>&1 \| tail -5` | `e2e_search.txt` | 3/3 con 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/utils/stockSearch.js` | CREATE |
| `frontend/src/utils/__tests__/stockSearch.test.js` | CREATE |
| `frontend/src/components/InventorySearchBar.jsx` | CREATE |
| `frontend/src/components/InventorySearchBar.module.css` | CREATE |
| `frontend/src/components/__tests__/InventorySearchBar.test.jsx` | CREATE |
| `frontend/src/utils/stockAlerts.js` | MODIFY (exportar el predicado de atención) |
| `frontend/src/pages/InventoryPage.jsx` | MODIFY |
| `frontend/src/pages/InventoryPage.module.css` | MODIFY |
| `frontend/src/pages/__tests__/InventoryPage.test.jsx` | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| `e2e/tests/inventory-search.spec.js` | CREATE |

## Execution evidence

**Date**: 2026-08-11

**Modified files**:
- `frontend/src/utils/stockSearch.js` — CREATE. `normalise`, `matchesStock`, `filterStocks`,
  `buildFilterChips`.
- `frontend/src/utils/__tests__/stockSearch.test.js` — CREATE (24 tests).
- `frontend/src/components/InventorySearchBar.jsx` + `.module.css` — CREATE.
- `frontend/src/components/__tests__/InventorySearchBar.test.jsx` — CREATE (9 tests).
- `frontend/src/utils/stockAlerts.js` — MODIFY. `needsAttention` exported and now gates
  `buildStockAlerts`, so banner and chip share one definition rather than agreeing by luck.
- `frontend/src/utils/stockGroup.js` — MODIFY. `effectiveGroupName` added beside
  `effectiveGroupId`, so search resolves the group the same way the list does.
- `frontend/src/utils/__tests__/stockGroup.test.js` — MODIFY (+6 tests).
- `frontend/src/pages/InventoryPage.jsx` — MODIFY. `query` / `activeChip` state, flattening,
  banner hidden while filtering, filtered empty state.
- `frontend/src/components/EmptyCard.jsx` + `.module.css` — MODIFY. `action` now accepts
  `{ label, onClick }` as well as `{ label, to }`.
- `frontend/src/assets/icons.svg` — MODIFY. `i-search` added (the sprite had no magnifier).
- `frontend/src/pages/__tests__/InventoryPage.test.jsx` — MODIFY (+10 tests, 1 fixed).
- `frontend/src/i18n/{en,es,gl}.json` — MODIFY. 8 keys per locale (520 each).
- `e2e/tests/inventory-search.spec.js` — CREATE (6 tests).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Query narrows the list with no refetch (request counter in the test) | `evidence/T093/coverage.txt` | PASS |
| 2 | Accent-insensitive both ways, case-insensitive | `evidence/T093/search_tests.txt` | PASS |
| 3 | `gtin` is not searchable (explicit negative test) | `evidence/T093/search_tests.txt` | PASS |
| 4 | Groups flatten and the banner hides while filtering | `evidence/T093/search-typed.png` | PASS |
| 5 | One `needsAttention` definition, three consumers | `evidence/T093/predicate.txt` | PASS |
| 6 | i18n parity across en/es/gl — 520 keys each | `evidence/T093/i18n_parity.txt` | PASS |
| 7 | Coverage gates 97.58 / 95.15 / 96.67 / 98.54 vs 95 / 93 / 95 / 95 | `evidence/T093/coverage.txt` | PASS |
| 8 | `inventory-search.spec.js` 6/6, three consecutive runs, no `--retries` | `evidence/T093/e2e_search.txt` | PASS |
| 9 | `lint --max-warnings 0` + `format:check` clean | `evidence/T093/lint_format.txt` | PASS |

Unit suite: **1727 tests, 102 files, all passing**. `stockSearch.js`, `stockGroup.js`,
`stockAlerts.js`, `InventorySearchBar.jsx` and `EmptyCard.jsx` all at 100% on statements
and branches.

Verified in the running app at 390 px: chips read
`All 11 · Attention 3 · Diabetes 3 · Home 2 · Medicine cabinet 4 · Travel 1 · No category 1`,
the Attention chip's 3 matches the banner's "3 products need attention", and typing the
accented `hidró` finds the unaccented "Hidroferol drops" while flattening the groups and
hiding the banner.

### Design decisions

- **`needsAttention` gates `buildStockAlerts` rather than merely sitting beside it.** Sharing
  the predicate only in name would still let the banner's count and the chip's count drift.
  Now the banner is defined as "the products the chip selects", and it is also cheaper —
  healthy stocks no longer have their lots partitioned.
- **`effectiveGroupName` branches on `my_group`, not on `my_group_name ?? group_name`.** An
  override carrying an id but no name must resolve to "no name", not leak the owner's group
  name, which belongs to a different group. Pinned by test.
- **Chip counts are computed after the query**, so a chip promises what clicking it will
  actually show. Chips that would show nothing are dropped, except `all`, which always
  stays so there is a way back even from a query that matches nothing.
- **The chip row scrolls sideways instead of wrapping.** A wrapping row changes the sticky
  bar's height as counts change width, and T096's group headers offset from that height.
  The height is exposed as `--inventory-bar-h` for that task.
- **Sticky layering is explicit**: the app header is `sticky; top: 0; height: 48px;
  z-index: 50`, so the bar sits at `top: 48px; z-index: 40` with an opaque background —
  a translucent one would let rows show through the text as they scroll under it.
- **`EmptyCard` gained an `onClick` action variant.** The filtered-empty state needs to undo
  a filter, which is a page action, not a destination; forcing it through a `<Link>` would
  have meant a fake route. Both variants share one class so they read identically.
- **The icon sprite had no magnifier**, so `i-search` was added in the Lucide style the rest
  of the sprite uses.
- **One pre-existing test needed fixing, and it was this change's doing**: the group-collapse
  test clicked `getByText('Medicine')`, which became ambiguous once the group's name also
  labels its filter chip. Scoped to the group box.
- **`InventoryPage.jsx` sits at 95.7% branches** from two guards (`if (consumingId) return`,
  `if (id != null)`) that pre-date this series and were not touched. Everything this task
  created is at 100%.
