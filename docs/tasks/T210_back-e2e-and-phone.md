# T210 — E2E de «atrás» y revisión en el móvil

## Context

Plan: [docs/plans/ux-phase-3-modals-back-keyboard.md](../plans/ux-phase-3-modals-back-keyboard.md),
riesgos. El historial es lo más arriesgado de la fase: un retroceso de más puede
deshacer una navegación o atrapar al usuario. Esta tarea lo fija de punta a punta
y cierra la primera PR de la fase. Cierra UX-019.

**Dependencies**: T209.

## Objective

Una spec E2E cubre todos los caminos de «atrás», y el comportamiento queda
comprobado en el Android real.

## Step 1 — Spec `overlay-back.spec.js`

Crear `e2e/tests/overlay-back.spec.js`, un concepto por test, navegando con
`helpers/navigation.js` y nunca por etiquetas en inglés si el usuario no es `en`.
Usar `page.goBack()`:

1. «Atrás» cierra un modal y se queda en la misma URL.
2. Un segundo «atrás» sale a la pantalla anterior.
3. Modales anidados (o modal sobre otro overlay) se cierran de uno en uno.
4. Cerrar con ✕ y pulsar «atrás» va a la pantalla anterior, sin pasos fantasma.
5. Confirmar un borrado que navega conserva la navegación, y «atrás» después no
   reabre el modal ni deja una pantalla vacía.
6. Recargar con un modal abierto muestra la página, y «atrás» funciona.
7. «Atrás» cierra el menú «Más» sin salir de la pantalla.
8. «Atrás» cierra el panel de pendientes y el selector de fechas.
9. «Atrás» en un modal con texto lo cierra; un toque fuera no.
10. Cancelar un formulario (`navigate(-1)`) tras abrir y cerrar un modal vuelve a
    la pantalla correcta.
11. La posición de scroll del inventario se conserva tras abrir y cerrar un modal.
12. El escáner con cámara falsa (`e2e/fakeCamera.js`) se cierra con «atrás».

Si un test revela un bug, se arregla en la app. Nunca `test.skip` ni asertos
relajados (skill `test-discipline`).

## Step 2 — Escenas de accesibilidad

Añadir a `e2e/tests/a11y/scenes.js` los estados nuevos que no estén: modal con ✕ y
hoja de instalación sobre `ModalFrame`. Cada escena afirma haber llegado a su estado.

## Step 3 — Móvil real

Seguir `docs/tasks/PHONE_QA_PENDING.md` («Before starting»). En Chrome y en la PWA
instalada, con el botón y con el gesto de «atrás»: modal, modal con teclado abierto
(el primer «atrás» cierra el teclado), menú «Más», panel de pendientes y escáner.
Guardar capturas en `docs/tasks/evidence/T210/phone/` y marcar en la lista el
elemento **«More» and Android back** de T157. Si el teléfono no está conectado,
añadir estos puntos a la lista como pendientes e indicarlo en la evidencia.

## Step 4 — PR

Abrir la PR de T207–T210 siguiendo `git-conventions` y `/push`.

## DoD — Definition of Done

1. `e2e/tests/overlay-back.spec.js` contiene los 12 casos y pasa.
2. La suite E2E completa pasa 3 veces seguidas sin `--retries`.
3. `grep -c "changed, reloading"` en los logs del backend no aumenta durante esas ejecuciones.
4. `PHONE_QA_PENDING.md` refleja el resultado en el móvil.

## Evidence to produce

Guardar en `docs/tasks/evidence/T210/`.

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Spec de «atrás» | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev --retries=0 tests/overlay-back.spec.js` | `overlay_back.txt` | 12 passed |
| 2 | E2E completo ×3 | `for i in 1 2 3; do docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0; done` | `e2e_x3.txt` | 3 ejecuciones con 0 fallos |
| 3 | Recargas del backend | `docker compose --env-file .env -f dev/docker-compose.yml logs --no-color backend \| grep -c "changed, reloading"` antes y después | `reloads.txt` | Mismo número |
| 4 | Móvil real | Pasos del Step 3 | `phone/` | Capturas de cada caso, o puntos anotados como pendientes |

## Files to create/modify

| File | Action |
|------|--------|
| `e2e/tests/overlay-back.spec.js` | CREATE |
| `e2e/tests/a11y/scenes.js` | MODIFY |
| `docs/tasks/PHONE_QA_PENDING.md` | MODIFY |

## Execution evidence

**Date**: 2026-11-23
**Branch**: `feat/ux-phase3-overlays`

**Modified files**:
- `e2e/tests/overlay-back.spec.js` — 13 tests over the 12 planned paths (case 1 is split into «closes» and «a second back leaves»)
- `frontend/src/hooks/useOverlay.js` — back detection reads the history; an open overlay survives a route change
- `frontend/src/hooks/__tests__/useOverlay.test.jsx` — route-change case
- `docs/tasks/PHONE_QA_PENDING.md` — phone checks for T207–T210

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Back spec | `docs/tasks/evidence/T210/overlay_back.txt` | PASS, 13 passed |
| 2 | Full E2E ×3, no retries | `docs/tasks/evidence/T210/e2e_x3.txt` | PASS, 315 passed each run |
| 3 | Backend reloads during the runs | `docs/tasks/evidence/T210/reloads.txt` | PASS, 0 before and after |
| 4 | Full unit suite | `docs/tasks/evidence/T210/unit_coverage.txt` | PASS, 2389 passed |
| 5 | Real phone | `docs/tasks/PHONE_QA_PENDING.md` | NOT RUN: no device connected, items recorded as pending |

### Design decisions

- **Bug found by the spec:** a «back» pressed right after opening landed before the router rendered the new entry, so the overlay stayed open. Detection now reads the history object and listens to `popstate`.
- **No new a11y scene was needed:** the modal with ✕ and the install sheet were already scenes (`settings__change-password`, `global__install-sheet`).
- **Left as is:** back after deleting a product lands on its «not found» page, as it did before this phase.
