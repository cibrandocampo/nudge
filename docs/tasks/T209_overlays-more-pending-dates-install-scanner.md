# T209 — «Más», pendientes, fechas, instalación y escáner en la pila

## Context

Plan: [docs/plans/ux-phase-3-modals-back-keyboard.md](../plans/ux-phase-3-modals-back-keyboard.md),
secciones 1 y 2. Cierra UX-038 y el «atrás» del menú «Más» encontrado en T157.

`OverflowMenu`, el panel de `PendingBadge` y el popover de `DateRangePicker` no
son modales, pero tienen el mismo problema: «atrás» sale de la pantalla.
`InstallSheet` es el único diálogo fuera de `ModalFrame`. El escáner ya usa
`ModalFrame`, pero su salida debe comprobarse: la ✕ llega con T208.

**Dependencies**: T208.

## Objective

Todos los overlays de la app responden igual a «atrás» y a Escape, y el escáner y
la hoja de instalación usan el marco común.

## Step 1 — `OverflowMenu`

Registrar el menú con `useOverlay({ open, onClose })`.

- «Atrás» lo cierra y devuelve el foco al disparador.
- Elegir un `to` navega y conserva la navegación (cierre por navegación de T207).
- Su `useEffect` sobre `pathname` y el cierre por `pointerdown` siguen funcionando.
- Mantener intacto el teclado del patrón «menu button» (flechas, Home, End, Tab).
  Si el Escape global de la pila y el local coincidirían, dejar uno solo.

## Step 2 — Panel de `PendingBadge` y `DateRangePicker`

Registrar ambos con `useOverlay`. Siguen siendo **no modales**: no atrapan el foco.
«Atrás» los cierra sin salir de la pantalla. Revisar que sus cierres por toque
fuera o Escape retiran su entrada.

## Step 3 — `InstallSheet`

Migrar a `ModalFrame` con una variante `sheet` (hoja anclada abajo, respetando
`safe-area-inset-bottom`). Conservar `data-testid="install-sheet"` y
`install-sheet-overlay`, y el `aria-labelledby` del título. Quitar del módulo CSS
lo que el marco ya aporte.

## Step 4 — Escáner

Comprobar en `BarcodeScannerModal` que la ✕ de T208 se ve sobre el visor en todos
los estados (cámara, error, aviso), y que «atrás», ✕ y fondo **detienen la cámara**
(ningún `MediaStreamTrack` queda activo). Ojo con la cola `cameraQueue` de sus
tests: toda promesa `deferred()` de cámara debe resolverse antes de acabar el test.

## Step 5 — Tests

Un test por comportamiento en los ficheros de cada componente: «atrás» cierra sin
cambiar de ruta (`OverflowMenu`, `PendingBadge`, `DateRangePicker`, `InstallSheet`);
foco devuelto en «Más»; elegir un enlace navega; el escáner libera la cámara al
cerrar con «atrás».

## DoD — Definition of Done

1. `grep -l "useOverlay" frontend/src/components/OverflowMenu.jsx frontend/src/components/PendingBadge.jsx frontend/src/components/DateRangePicker.jsx` lista los tres.
2. `grep -n "ModalFrame" frontend/src/components/InstallSheet.jsx` lo encuentra y `grep -n "useEscapeKey" frontend/src/components/InstallSheet.jsx` no devuelve nada.
3. La suite unitaria completa pasa con los umbrales de cobertura.
4. Las specs existentes de instalación, escáner y menú «Más» pasan.

## Evidence to produce

Guardar en `docs/tasks/evidence/T209/`.

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Consumidores de la pila | `grep -l "useOverlay" frontend/src/components/OverflowMenu.jsx frontend/src/components/PendingBadge.jsx frontend/src/components/DateRangePicker.jsx` | `consumers.txt` | Tres ficheros |
| 2 | Suite con cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npm run test:coverage` | `unit_coverage.txt` | 0 fallos, umbrales OK |
| 3 | E2E completo | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0` | `e2e.txt` | 0 fallos |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/OverflowMenu.jsx` | MODIFY |
| `frontend/src/components/PendingBadge.jsx` | MODIFY |
| `frontend/src/components/DateRangePicker.jsx` | MODIFY |
| `frontend/src/components/InstallSheet.jsx` + `.module.css` | MODIFY |
| `frontend/src/components/ModalFrame.jsx` | MODIFY (variante `sheet`) |
| `frontend/src/styles/layout.module.css` | MODIFY |
| `frontend/src/components/BarcodeScannerModal.jsx` | MODIFY si la cámara no se libera |
| Tests de esos componentes | MODIFY |

## Execution evidence

**Date**: 2026-11-23
**Branch**: `feat/ux-phase3-overlays` (not committed, per `/dev-3-run`)

**Modified files**:
- `frontend/src/components/OverflowMenu.jsx`, `PendingBadge.jsx`, `DateRangePicker.jsx` — register with `useOverlay`
- `frontend/src/components/InstallSheet.jsx` + CSS — moved onto `ModalFrame`
- `frontend/src/components/ModalFrame.jsx`, `frontend/src/styles/layout.module.css` — `sheet` variant and `testId`
- `frontend/src/hooks/useOverlay.js` — a push waits for a removal still in flight
- `frontend/src/i18n/{en,es,gl}.json` — removed the unused `pwa.install.sheetClose`
- `frontend/src/test/helpers.jsx` — `BrowserBack` test helper
- Tests of those components, the scanner and `useOverlay`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Three overlays use the stack | `docs/tasks/evidence/T209/consumers.txt` | PASS |
| 2 | Full suite with coverage thresholds | `docs/tasks/evidence/T209/unit_coverage.txt` | PASS, 2388 passed |
| 3 | Full E2E, both projects, no retries | `docs/tasks/evidence/T209/e2e.txt` | PASS, 302 passed |
| 4 | ESLint | `docs/tasks/evidence/T209/lint.txt` | PASS |

### Design decisions

- **Bug found in T207:** `history.go` is asynchronous, so a menu item that closes the menu and opens a modal pushed on top of the entry being removed, and the late pop closed the new modal. The push now waits for `popstate`.
- **The scanner needed no code change:** the frame's ✕ covers every state, and its effect cleanup already stops the camera. Tests pin both.
