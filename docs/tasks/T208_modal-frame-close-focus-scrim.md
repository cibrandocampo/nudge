# T208 — `ModalFrame`: botón de cerrar, foco y toque fuera

## Context

Plan: [docs/plans/ux-phase-3-modals-back-keyboard.md](../plans/ux-phase-3-modals-back-keyboard.md),
sección 2. Cierra los botones de cerrar de UX-015.

`ModalFrame` no gestiona el foco, y solo `ConflictModal`, `ShareModal` y
`GroupPickerModal` dibujan su propia ✕. Un toque accidental fuera de un modal
pierde lo escrito.

Decisiones del usuario: «atrás» y ✕ cierran siempre; **un toque fuera no cierra
un modal con texto escrito**; `ConfirmModal` **no lleva ✕**, porque ya tiene
«Cancelar» visible.

**Dependencies**: T207.

## Objective

Todos los modales comparten un botón de cerrar de 44 px, atrapan el foco y lo
devuelven al cerrarse, y pueden proteger lo escrito frente a un toque fuera.

## Step 1 — Botón de cerrar

- Añadir la ✕ en la cabecera de `ModalFrame`, con `Icon name="x"` y el sistema de
  botones (`buttons.icon`, 44×44), con `aria-label` `common.close`.
- Nueva prop `showClose` (por defecto `true`). `ConfirmModal` pasa `false`.
- Quitar la ✕ propia de `ConflictModal`, `ShareModal` y `GroupPickerModal`, y sus
  clases CSS si quedan sin uso.
- El título no debe solaparse con la ✕ a 320 px con texto «Extra grande».
- Con título, el diálogo se nombra con `aria-labelledby` apuntando al `h2`.

## Step 2 — Foco

- Al abrir, el foco entra en el diálogo: primer control marcado con `autoFocus`
  si lo hay; si no, el propio cuadro (`tabIndex={-1}`). No enfocar por defecto un
  campo de texto en táctil.
- Tab y Shift+Tab rotan dentro del diálogo. Solo actúa el overlay superior.
- Al cerrar, el foco vuelve al elemento que lo tenía al abrir. Si ya no existe en
  el DOM, va al `h1` de la página (con `tabIndex={-1}` temporal).

## Step 3 — Toque fuera protegido

Nueva prop `dirty` (por defecto `false`). Con `dirty`, un toque en el fondo no
cierra. «Atrás», ✕ y Escape sí. Usarla en:

- `ChangePasswordModal`: algún campo con contenido.
- Cualquier otro modal con campo de texto editable (revisar `ShareModal`,
  `GroupPickerModal`, `LogDateModal`).

Un gesto que empieza dentro del cuadro y termina fuera (seleccionar texto) nunca
debe cerrar el modal: comprobar con `pointerdown` y `click` sobre el fondo.

## Step 4 — Tests

En `ModalFrame.test.jsx`: ✕ visible y con nombre; `showClose={false}` la oculta;
foco inicial; Tab y Shift+Tab rotan; foco devuelto; foco al `h1` si el disparador
desapareció; fondo cierra sin `dirty`; fondo no cierra con `dirty`; ✕ cierra con
`dirty`; arrastrar de dentro a fuera no cierra. Ajustar los tests y selectores de
los modales afectados sin debilitar sus asertos.

## DoD — Definition of Done

1. `grep -n "showClose={false}" frontend/src/components/ConfirmModal.jsx` lo encuentra.
2. `grep -nE 'name="x"' frontend/src/components/ConflictModal.jsx frontend/src/components/ShareModal.jsx frontend/src/components/GroupPickerModal.jsx` no devuelve nada.
3. `grep -n "dirty" frontend/src/components/ChangePasswordModal.jsx` lo encuentra.
4. La suite unitaria completa pasa con los umbrales de cobertura.
5. La spec de accesibilidad pasa sin violaciones serias ni críticas.

## Evidence to produce

Guardar en `docs/tasks/evidence/T208/`.

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests de `ModalFrame` | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/components/__tests__/ModalFrame.test.jsx` | `modalframe_tests.txt` | 0 fallos |
| 2 | Suite con cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npm run test:coverage` | `unit_coverage.txt` | 0 fallos, umbrales OK |
| 3 | Accesibilidad | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev --retries=0 tests/a11y.spec.js` | `a11y.txt` | 0 fallos |
| 4 | ✕ propias retiradas | `grep -nE 'name="x"' frontend/src/components/ConflictModal.jsx frontend/src/components/ShareModal.jsx frontend/src/components/GroupPickerModal.jsx` | `no_own_x.txt` | Salida vacía |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/ModalFrame.jsx` | MODIFY |
| `frontend/src/components/__tests__/ModalFrame.test.jsx` | CREATE o MODIFY |
| `frontend/src/styles/layout.module.css` | MODIFY |
| `frontend/src/components/ConfirmModal.jsx` | MODIFY |
| `frontend/src/components/ConflictModal.jsx` + `.module.css` | MODIFY |
| `frontend/src/components/ShareModal.jsx` + `.module.css` | MODIFY |
| `frontend/src/components/GroupPickerModal.jsx` + `.module.css` | MODIFY |
| `frontend/src/components/ChangePasswordModal.jsx` | MODIFY |
| `frontend/src/components/LogDateModal.jsx` | MODIFY si tiene texto editable |

## Execution evidence

**Date**: 2026-11-23
**Branch**: `feat/ux-phase3-overlays` (not committed, per `/dev-3-run`)

**Modified files**:
- `frontend/src/components/ModalFrame.jsx` — close button, `title`/`subtitle`/`labelledBy`, focus entry, trap and return, `dirty` scrim
- `frontend/src/styles/layout.module.css` — close button, title and subtitle styles
- `frontend/src/components/ConfirmModal.jsx` — `showClose={false}`
- `frontend/src/components/ConflictModal.jsx`, `ShareModal.jsx`, `GroupPickerModal.jsx`, `LotConsumeModal.jsx` and their CSS — use the frame's close button and heading
- `frontend/src/components/ChangePasswordModal.jsx`, `LogDateModal.jsx` — `dirty`
- `frontend/src/components/__tests__/ModalFrame.test.jsx`, `LogDateModal.test.jsx` — new behaviour

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `ModalFrame` tests | `docs/tasks/evidence/T208/modalframe_tests.txt` | PASS, 28 passed |
| 2 | Full suite with coverage thresholds | `docs/tasks/evidence/T208/unit_coverage.txt` | PASS, 2379 passed |
| 3 | Accessibility spec | `docs/tasks/evidence/T208/a11y.txt` | PASS, 144 passed |
| 4 | Own ✕ removed | `docs/tasks/evidence/T208/no_own_x.txt` | PASS, empty |
| 5 | ESLint | `docs/tasks/evidence/T208/lint.txt` | PASS |
| 6 | ✕ against the title at 320 px, Extra large | `docs/tasks/evidence/T208/close_320_xl.txt`, `modal_320_xl.png` | PASS, 44×44, no overlap or overflow |

### Design decisions

- **`subtitle` moved into the frame:** three modals drew the same title + subtitle header.
- **Dialogs are now named by their heading** instead of the generic «Close» label.
- **`LogDateModal` is dirty only once its date changes**, since it opens with a default value.
