# T207 — Pila de overlays: «atrás» de Android y Escape

## Context

Plan: [docs/plans/ux-phase-3-modals-back-keyboard.md](../plans/ux-phase-3-modals-back-keyboard.md),
sección 1. Cierra la base de UX-019.

Hoy, con un modal abierto, el «atrás» de Android sale de la pantalla y se pierde
lo escrito. Además `useEscapeKey` escucha en `document`, así que con dos modales
abiertos un Escape cierra los dos. Los modales se renderizan dentro de su página
(sin portal). La app usa `BrowserRouter` de React Router 7.

**Dependencies**: None.

## Objective

Un hook compartido `useOverlay` mantiene la lista ordenada de overlays abiertos.
Solo el de arriba reacciona a «atrás» y a Escape. `ModalFrame` lo usa, de modo
que todos sus modales ganan ambos comportamientos sin tocar cada uno.

## Step 1 — Pila y API

Crear `frontend/src/hooks/useOverlay.js`:

```js
useOverlay({ open = true, onClose })
```

- Registra el overlay al abrirse y lo retira al cerrarse o desmontarse.
- `onClose` se lee de una ref: un callback nuevo en cada render no debe volver
  a registrar el overlay ni añadir otra entrada de historial.
- Exponer un helper de test para vaciar la pila entre tests.

## Step 2 — Escape

Un único listener de `keydown` en `document` llama solo al `onClose` del overlay
superior. `ModalFrame` deja de usar `useEscapeKey`. No borrar `useEscapeKey` si
sigue teniendo otros consumidores.

## Step 3 — «Atrás»

Al abrir, añadir **una** entrada de historial en la misma URL, mediante React
Router (`navigate` con el `location` actual y `state` con el id del overlay),
conservando `pathname`, `search`, `hash` y el `state` previo. No usar
`window.history.pushState` directo: desincroniza el índice del router.

Los tres cierres:

| Cómo se cierra | Qué hace con su entrada |
|---|---|
| «Atrás» | Ya no existe: solo llama a `onClose` |
| ✕, Cancelar, fuera, Escape | La retira con un `navigate(-1)` |
| Navegando a otra pantalla (confirmar → borrar → salir) | **No** retrocede: la entrada queda marcada como muerta |

- La decisión entre las dos últimas se toma **después** de que termine la acción
  en curso (microtarea o `setTimeout(0)`), comprobando si la ubicación actual
  sigue siendo la entrada del overlay.
- Un «atrás» que aterriza en una entrada muerta la salta y sigue retrocediendo,
  en la misma dirección.
- Tras recargar con una entrada de overlay encima, la página se muestra sin
  overlay y esa entrada cuenta como muerta.
- Abrir dos overlays seguidos añade dos entradas, y «atrás» los cierra de uno en
  uno.

## Step 4 — No romper la página de debajo

La entrada en la misma URL no debe relanzar efectos de página ni mover el scroll.
Revisar con `grep -rn "useLocation\|location\.key" frontend/src` los efectos que
dependan de `location` entero en vez de `pathname`, en especial la restauración
de scroll del inventario (`utils/inventoryPrefs.js`) y `OverflowMenu`. Corregir
los que se disparen por un cambio de `state`.

## Step 5 — Tests unitarios

`frontend/src/hooks/__tests__/useOverlay.test.jsx`, un concepto por test:

- Escape cierra solo el overlay superior.
- «Atrás» cierra solo el superior, y un segundo «atrás» el siguiente.
- Cerrar normalmente retira su entrada (`history.length`/índice del router).
- Cerrar y navegar en la misma acción conserva la navegación.
- «Atrás» sobre una entrada muerta la salta.
- Un `onClose` nuevo en cada render no añade entradas.
- Desmontar la página con un overlay abierto no deja la pila sucia.

## DoD — Definition of Done

1. `grep -n "useOverlay" frontend/src/components/ModalFrame.jsx` lo encuentra y `grep -n "useEscapeKey" frontend/src/components/ModalFrame.jsx` no devuelve nada.
2. `grep -rn "history.pushState" frontend/src --include=*.js --include=*.jsx --exclude-dir=__tests__` no devuelve nada.
3. Los tests de `useOverlay` pasan.
4. La suite unitaria completa pasa con los umbrales de cobertura.
5. `npm run lint` y `npm run format:check` (o `prettier --check`) sin errores.

## Evidence to produce

Guardar en `docs/tasks/evidence/T207/`.

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests del hook | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/hooks/__tests__/useOverlay.test.jsx` | `overlay_tests.txt` | 0 fallos |
| 2 | Suite con cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npm run test:coverage` | `unit_coverage.txt` | 0 fallos, umbrales OK |
| 3 | Sin `pushState` directo | `grep -rn "history.pushState" frontend/src --include=*.js --include=*.jsx --exclude-dir=__tests__` | `no_pushstate.txt` | Salida vacía |
| 4 | Lint | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx eslint src` | `lint.txt` | Sin errores |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/hooks/useOverlay.js` | CREATE |
| `frontend/src/hooks/__tests__/useOverlay.test.jsx` | CREATE |
| `frontend/src/components/ModalFrame.jsx` | MODIFY |
| `frontend/src/test/helpers.jsx` o `setup.js` | MODIFY (vaciar la pila entre tests) |
| Efectos que dependan de `location` entero | MODIFY si el Step 4 los detecta |

## Execution evidence

**Date**: 2026-11-23
**Branch**: `feat/ux-phase3-overlays` (not committed, per `/dev-3-run`)

**Modified files**:
- `frontend/src/hooks/useOverlay.js` — overlay stack, Escape, history entry and the three ways of closing
- `frontend/src/components/OverlayHistory.jsx` — skips dead entries in the direction of travel; returns to the page after a reload
- `frontend/src/App.jsx` — mounts `OverlayHistory` inside the router
- `frontend/src/components/ModalFrame.jsx` — uses `useOverlay` instead of `useEscapeKey`
- `frontend/src/components/AutoUpdater.jsx` — reacts to `pathname`, not `location.key`
- `frontend/src/test/setup.js` — resets the stack before each test
- `frontend/src/hooks/__tests__/useOverlay.test.jsx` — 12 tests
- `frontend/src/components/__tests__/AutoUpdater.test.jsx` — same-URL entry does not reload
- `frontend/src/components/__tests__/ConflictModal.test.jsx`, `ConflictOrchestrator.test.jsx` — render inside a router

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Hook tests | `docs/tasks/evidence/T207/overlay_tests.txt` | PASS, 12 passed |
| 2 | Full suite with coverage thresholds | `docs/tasks/evidence/T207/unit_coverage.txt` | PASS, 2362 passed |
| 3 | No direct `pushState` | `docs/tasks/evidence/T207/no_pushstate.txt` | PASS, empty |
| 4 | ESLint | `docs/tasks/evidence/T207/lint.txt` | PASS, no errors |
| 5 | Real browser, BrowserRouter + StrictMode (back, Escape, Cancel, reload) | `docs/tasks/evidence/T207/browser_probe.txt` | PASS, no page errors |

The full E2E suite is not part of this task's DoD. It runs in T209 and T210.

### Design decisions

- **`AutoUpdater` was a real trap:** it reloaded on every `location.key` change, so opening a modal on a main route with an update pending would have reloaded the app under it.
- **`UNSAFE_NavigationContext`:** only its `navigator.location` tells synchronously whether a click already navigated; `useLocation` lags behind a transition.
- **StrictMode:** its simulated cleanup is told apart from a real close with a microtask, so development does not add or remove a history entry twice.
- **Every `ModalFrame` now needs a router.** All app usages are inside `BrowserRouter`.
