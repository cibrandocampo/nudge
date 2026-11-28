# T095 — Destacados: alfiler en el detalle y sección en la lista

## Context

T094 dejó el backend del alfiler listo (`UserStockPin`, `is_pinned`, endpoint
`pin/`). Esta tarea pone el control en la página de detalle y la sección en la
lista.

La sección existe para quitar el scroll de la acción más frecuente. Es
**pinneada, no calculada**: la justificación de por qué no hay ranking
automático está en T094 y en el plan.

Plan: `docs/plans/inventory-at-scale.md`, fase 4 (frontend).

**Dependencies**: T093, T094.

## Objective

El usuario fija hasta 4 productos desde el detalle y los ve en una sección
propia en la cabecera de la lista.

## Step 1 — Mutación

`frontend/src/hooks/mutations/useToggleStockPin.js`, siguiendo el patrón de
las mutaciones existentes en esa carpeta (`useSetMyStockGroup.js` es la más
parecida: también es un ajuste por usuario sobre un stock).

Invalida `['stock']` y `['stock', id]` al resolver.

**Decide y documenta el comportamiento offline en el propio hook.** Las dos
opciones válidas son encolarla como el resto de mutaciones, o bloquearla con
`useServerReachable` mostrando el toast de `offline.pageUnavailable`. Elige
una y déjala escrita en un comentario. Lo que **no** puedes hacer es envolver
una mutación encolable en un `catch (OfflineError)`: las encolables encolan en
lugar de lanzar, y ese `catch` sería código muerto — ya se encontró ese patrón
muerto en una pasada anterior de cobertura.

## Step 2 — Control en `StockDetailPage`

Un botón de alfiler junto a las acciones que ya tiene la cabecera del detalle.

- Estado visual claro entre fijado y no fijado (relleno vs contorno), con
  `aria-pressed`.
- Testid `pin-toggle` con `data-pinned`.
- **Deshabilitado con mensaje explicativo cuando ya hay 4 fijados** y este no
  es uno de ellos. El texto dice qué pasa y cómo arreglarlo («Ya tienes 4
  destacados. Quita uno para añadir este.»), no un «no se puede».
- Si el backend devuelve 400 por el tope (carrera entre dos pestañas), muestra
  ese mismo mensaje en un toast.
- Disponible también para el receptor de un producto compartido: el endpoint
  no exige `IsOwner`.

Para saber cuántos hay fijados, deriva de la caché de `['stock']`
(`is_pinned`), no añadas una petición nueva.

## Step 3 — Sección en `InventoryPage`

Va entre los chips de filtro y la primera sección de grupo.

- Máximo 4 filas, con el mismo `StockRow` que el resto de la lista. No
  inventes una fila distinta.
- Orden **alfabético** por nombre. Es estable con 4 elementos y evita que las
  posiciones bailen.
- **Si no hay ninguno fijado, la sección no se pinta** — ni cabecera ni hueco.
- Los productos fijados **también** aparecen en su grupo más abajo. Es
  duplicación deliberada: preserva el recuento «Diabetes (5)» y cuesta
  4 × 44 px. No los quites de su grupo.
- Se oculta cuando hay búsqueda con texto o un chip distinto de `Todo`, usando
  el punto de enganche que dejó T093.
- Cabecera de sección con testid `pinned-section`.

## Step 4 — i18n

Claves nuevas en los tres locales: título de la sección, aria-label y title
del alfiler en sus dos estados, mensaje del tope de 4. Paridad verificada.

## Step 5 — Tests

- `hooks/mutations/__tests__/useToggleStockPin.test.jsx` **nuevo**: fija,
  desfija, invalida las queries correctas, y el comportamiento offline que
  hayas elegido.
- `pages/__tests__/StockDetailPage.test.jsx`: el alfiler aparece, refleja
  `is_pinned`, se deshabilita con 4 fijados, muestra el mensaje del tope.
- `pages/__tests__/InventoryPage.test.jsx`: sección ausente sin fijados,
  presente con ellos, tope de 4 respetado, orden alfabético, oculta con filtro
  activo, y el producto fijado sigue apareciendo en su grupo.
- E2E **nueva** `e2e/tests/inventory-pinned.spec.js`: fijar un producto desde
  su detalle, volver a la lista y verlo arriba; comprobar que sigue en su
  grupo; desfijarlo y ver desaparecer la sección.

## DoD — Definition of Done

1. Sin productos fijados, `pinned-section` no existe en el DOM.
2. Con 4 fijados, el alfiler de un quinto producto está deshabilitado y explica por qué.
3. Un producto fijado aparece **dos veces**: en Destacados y en su grupo (test unitario explícito).
4. La sección desaparece con búsqueda o chip activo.
5. El comportamiento offline de la mutación está decidido, documentado en el hook y cubierto por test. Sin `catch (OfflineError)` alrededor de una mutación encolable.
6. Paridad i18n en los tres locales.
7. `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage` con gates PASS.
8. `inventory-pinned.spec.js` en verde en `chromium-dev`, 3 pasadas sin `--retries`.
9. `npm run lint -- --max-warnings 0` y `npm run format:check` limpios.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests de destacados | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run useToggleStockPin InventoryPage StockDetailPage 2>&1 \| tail -25` | `pinned_tests.txt` | 0 failed |
| 2 | Sin catch muerto | `rg -n "OfflineError" frontend/src/hooks/mutations/useToggleStockPin.js` | `offline_decision.txt` | Coherente con la decisión documentada en el hook |
| 3 | Paridad i18n | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const f=['en','es','gl'].map(l=>Object.keys(require('./src/i18n/'+l+'.json')).sort()); console.log(JSON.stringify(f[0])===JSON.stringify(f[1]) && JSON.stringify(f[1])===JSON.stringify(f[2]), f[0].length)"` | `i18n_parity.txt` | `true` + nº de claves |
| 4 | Cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1 \| tail -15` | `coverage.txt` | Gates PASS |
| 5 | E2E destacados ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test inventory-pinned --project=chromium-dev 2>&1 \| tail -5` | `e2e_pinned.txt` | 3/3 con 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/hooks/mutations/useToggleStockPin.js` | CREATE |
| `frontend/src/hooks/mutations/__tests__/useToggleStockPin.test.jsx` | CREATE |
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY (alfiler) |
| `frontend/src/pages/StockDetailPage.module.css` | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY |
| `frontend/src/pages/InventoryPage.jsx` | MODIFY (sección) |
| `frontend/src/pages/InventoryPage.module.css` | MODIFY |
| `frontend/src/pages/__tests__/InventoryPage.test.jsx` | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| `e2e/tests/inventory-pinned.spec.js` | CREATE |

## Execution evidence

**Date**: 2026-08-11

**Modified files**:
- `frontend/src/hooks/mutations/useToggleStockPin.js` — CREATE. Online-only mutation plus
  the exported `MAX_PINNED`.
- `frontend/src/hooks/mutations/__tests__/useToggleStockPin.test.jsx` — CREATE (6 tests).
- `frontend/src/pages/StockDetailPage.jsx` + `.module.css` — MODIFY. Pin control, cap
  handling, offline handling.
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx` — MODIFY (+9 tests).
- `frontend/src/pages/InventoryPage.jsx` + `.module.css` — MODIFY. Pinned section.
- `frontend/src/pages/__tests__/InventoryPage.test.jsx` — MODIFY (+6 tests).
- `frontend/src/assets/icons.svg` — MODIFY. `i-pin` added.
- `frontend/src/i18n/{en,es,gl}.json` — MODIFY. 4 keys per locale (524 each).
- `e2e/tests/inventory-pinned.spec.js` — CREATE (3 tests).
- `e2e/tests/helpers/navigation.js`, `helpers/stocks.js` — MODIFY. `.first()` on the row
  locator, because a pinned product now legitimately renders twice.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | No `pinned-section` when nothing is pinned | `evidence/T095/pinned_tests.txt` | PASS |
| 2 | At the cap the control is disabled and explains how to make room | `evidence/T095/e2e_pinned.txt` | PASS |
| 3 | A pinned product renders twice — section and group | `evidence/T095/pinned-final.png` | PASS |
| 4 | The section hides under a search or a chip | `evidence/T095/pinned_tests.txt` | PASS |
| 5 | Offline policy decided, documented in the hook, covered by test; no dead catch | `evidence/T095/offline_decision.txt` | PASS |
| 6 | i18n parity across en/es/gl — 524 keys each | `evidence/T095/i18n_parity.txt` | PASS |
| 7 | Coverage gates 97.56 / 95.15 / 96.62 / 98.53 vs 95 / 93 / 95 / 95 | `evidence/T095/coverage.txt` | PASS |
| 8 | `inventory-pinned.spec.js` 3/3, three consecutive runs, no `--retries` | `evidence/T095/e2e_pinned.txt` | PASS |
| 9 | `lint --max-warnings 0` + `format:check` clean | `evidence/T095/lint_format.txt` | PASS |
| 10 | **Full** e2e suite 92/92 after touching two shared helpers | `evidence/T095/e2e_full.txt` | PASS |

Unit suite: **1748 tests, 103 files, all passing**.

### Design decisions

- **The mutation is online-only, not queueable.** The cap lives on the server, so offline
  the client cannot know whether a pin would be accepted — another device may have spent
  the budget — and a queued pin could only fail later with nothing the user can act on. It
  is also a preference about how a list is arranged, not a record of something the user
  did, which is what the queue exists to protect. Consequence: the `catch (OfflineError)`
  in the page is live code, not the dead pattern the task warned about.
- **`invalidateQueries` as well as `setQueryData`.** The task asked for invalidation and the
  first draft used only `setQueryData`, copying `useSetMyStockGroup`. Invalidating means the
  next fetch reconciles with the server instead of trusting a hand-patched entry for the
  30-second `staleTime`.
- **A caveat found while probing, deliberately not "fixed" here**: after a *hard reload*
  within the persister's throttle window, a fresh QueryClient rehydrates whatever IndexedDB
  last flushed and treats it as fresh, so a write made a moment earlier can be missed. Four
  pins made through `page.goto` navigation showed up as one. Through client-side navigation
  — how the app is actually used, and what `goToInventory` does — all four survive. This is
  a property of the persisted-cache setup shared by every mutation, not something this hook
  can address; recorded in the hook's docstring rather than papered over.
- **`MAX_PINNED` is a frontend constant mirroring the server setting**, so the control can
  be disabled *before* the press and say why. The server stays authoritative: the 400
  handler shows the server's number, not this one.
- **Two shared e2e helpers needed `.first()`.** A pinned product renders twice by design, so
  `goToStockDetail` and `consumeStock` hit a strict-mode violation on any pinned stock.
  Fixed in the helpers rather than in the specs, since any future spec would hit it too —
  and the full suite was re-run because of it.
- **`aria-disabled` makes Playwright refuse to click**, so the e2e asserts the disabled
  state and title and then uses `force: true` to exercise the toast. A real pointer click
  does reach the handler; only Playwright's actionability check treats the control as
  inert. The unit test covers the same path without the force.
- **The CSS-module guard caught a shadowed binding**: `allStocks.filter((s) => s.is_pinned)`
  shadowed the stylesheet import `s`, and `s.is_pinned` was reported as a missing class.
  Renamed the parameter, exactly as `MEMORY.md` prescribes — the guard was right.
- **One unit test was racing and only failed in the full suite**: the mocked
  `GET /stock/1/` always answered `is_pinned: false`, so the invalidation-driven refetch
  undid the pin. Made the mock stateful rather than removing the assertion.
