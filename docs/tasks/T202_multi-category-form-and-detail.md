# T202 — Frontend: elegir varias categorías y verlas en el producto

## Context

Plan: [docs/plans/inventory-rework.md](../plans/inventory-rework.md), sección
«Multiple personal categories».

Desde T201 la API expone `my_groups` y `PUT /stock/{id}/my-groups/`, y destacar
no tiene límite. El frontend sigue con una categoría:

- `StockFormPage.jsx`: un `<select>` (`form.group`) y `useSetMyStockGroup`;
- `StockDetailPage.jsx`: una pastilla con `effectiveGroupId`;
- `useToggleStockPin.js`: `MAX_PINNED`, que desactiva el botón al llegar a 4.

`utils/stockSearch.js` e `InventoryPage` siguen usando `effectiveGroupId` hasta
T204: **no se tocan aquí**, y por eso `stockGroup.js` no se borra todavía.

**Dependencies**: T201.

## Objective

Al terminar, el formulario permite asignar varias categorías, el detalle las
muestra todas y Destacar ya no tiene límite en la interfaz.

## Step 1 — Mutación

`useSetMyStockGroups` (`hooks/mutations/`): `PUT /stock/{id}/my-groups/` con
`{ groups }`, actualizando `['stock', id]` y `['stock']` como
`useSetMyStockGroup`. Si este queda sin usos, se elimina con su test.

## Step 2 — Formulario

- El `<select>` pasa a un grupo de **chips conmutables**, uno por categoría, en
  el orden del usuario, que se parten en varias líneas.
- Cada chip es un `button` con `aria-pressed`, objetivo de 44 px (`buttons.hit`
  si hace falta) y estado visible sin depender solo del color. El grupo lleva
  etiqueta accesible (`stockForm.groupLabel`).
- Sin categorías creadas: texto breve y enlace a Gestionar categorías.
- Crear envía `my_groups`. Editar llama a `my-groups` **solo si el conjunto
  cambió**. Un destinatario sigue pudiendo cambiar las suyas.
- Valor inicial: `stock.my_groups`.

## Step 3 — Detalle

Una pastilla por categoría (`stock.my_groups`, con los nombres de
`useStockGroups`), que se parten en varias líneas sin desbordar a 320 px con
«Extra grande». Una categoría que aún no esté en la caché no pinta una pastilla
vacía.

## Step 4 — Destacar sin límite

- Se elimina `MAX_PINNED`, `pinCapReached`, la clave i18n `inventory.pinCapReached`
  (en los 3 idiomas) y el manejo de `max_pinned_reached`.
- `InventoryPage` usa `MAX_PINNED` para recortar: quita ese `.slice`.
- La spec del quinto destacado (`inventory-pinned.spec.js`) pasa a comprobar que
  se pueden destacar más de 4; `SEED.maxPinnedItems` desaparece de `constants.js`
  y de `helpers.smoke.spec.js`.

## Step 5 — Tests

- formulario: elegir dos, quitar una, crear con varias, editar sin cambios no
  llama a `my-groups`, destinatario;
- `aria-pressed` refleja cada chip;
- detalle: varias pastillas, y ninguna con categoría desconocida;
- mutación: actualiza las dos cachés;
- Destacar con más de 4 no se desactiva.

## DoD — Definition of Done

1. Suite unitaria con cobertura en verde.
2. ESLint y Prettier limpios; las 3 traducciones con las mismas claves.
3. `grep -rn "MAX_PINNED\|pinCapReached\|max_pinned_reached\|maxPinnedItems" frontend/src e2e/tests` vacío.
4. Captura del formulario y del detalle con dos categorías a 412 px Normal y 320 px Extra grande, claro y oscuro, sin solapes.
5. Suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t202 2>&1` | `evidence/T202/coverage.txt` | umbrales superados |
| 2 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T202/lint.txt` | exit 0 |
| 3 | Sin límite | grep del DoD 3 | `evidence/T202/no_cap.txt` | vacío |
| 4 | Capturas | Script ad hoc de Playwright | `evidence/T202/visual/*.png` | revisadas |
| 5 | E2E | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T202/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/hooks/mutations/useSetMyStockGroups.js` | CREATE |
| `frontend/src/hooks/mutations/useSetMyStockGroup.js` | DELETE (si queda sin usos) |
| `frontend/src/hooks/mutations/useToggleStockPin.js` | MODIFY |
| `frontend/src/pages/StockFormPage.jsx` + CSS | MODIFY |
| `frontend/src/pages/StockDetailPage.jsx` + CSS | MODIFY |
| `frontend/src/pages/InventoryPage.jsx` | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| `frontend/src/test/mocks/handlers.js`, tests afectados | MODIFY |
| `e2e/tests/inventory-pinned.spec.js`, `helpers/constants.js`, `helpers.smoke.spec.js` | MODIFY |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `frontend/src/components/CategoryChips.jsx` + CSS, `hooks/mutations/useSetMyStockGroups.js` — choosing several categories
- `frontend/src/pages/StockFormPage.jsx`, `StockDetailPage.jsx` + CSS — chips in the form, one pill per category
- `frontend/src/hooks/mutations/useCreateStock.js`, `useDeleteStockGroup.js`, `useToggleStockPin.js`, `api/client.js` (`put`), i18n, unit tests
- `e2e/tests/inventory-pinned.spec.js`, `stock-share-grouped-bug.spec.js`, `helpers/constants.js`, `helpers.smoke.spec.js`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Unit suite (2287) with coverage thresholds | `evidence/T202/coverage.txt` | PASS |
| 2 | ESLint, Prettier, i18n parity | `evidence/T202/lint.txt` | PASS |
| 3 | No trace of the pin cap | `evidence/T202/no_cap.txt` (empty) | PASS |
| 4 | Form and detail at 412 and 320 XL, light and dark | `evidence/T202/visual.txt`, `visual/*.png` | PASS |
| 5 | Full E2E: 295 passed, no backend reloads | `evidence/T202/e2e.txt`, `reloads.txt` | PASS |

### Design decisions

- `StockDetailPage` keeps its `useStockList()` subscription although it no longer reads the pin count. A product opened from the list is seeded from it and never fetched alone, so the service worker only holds the list. Removing the subscription broke reloading a product with the server down (`offline-read.spec`, app layer).
