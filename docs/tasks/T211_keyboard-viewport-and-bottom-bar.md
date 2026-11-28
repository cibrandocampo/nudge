# T211 — Teclado: viewport, alto del modal y barra inferior

## Context

Plan: [docs/plans/ux-phase-3-modals-back-keyboard.md](../plans/ux-phase-3-modals-back-keyboard.md),
secciones 2 y 3. Cubre la parte de teclado de UX-026 y UX-027.

En Android el teclado tapa campos y botones. `index.html` no declara
`interactive-widget`, y `.overlay` es `inset: 0` sin límite de alto en la caja.

**Dependencies**: T208.

## Objective

Con el teclado abierto, el campo activo y los botones de un modal o formulario se
pueden alcanzar, y la barra inferior no se monta encima del teclado.

## Step 1 — Viewport

Añadir `interactive-widget=resizes-content` al meta `viewport` de
`frontend/index.html`, conservando `viewport-fit=cover`.

## Step 2 — Alto del modal

En `layout.module.css`, limitar la caja del modal (todas las variantes) a la altura
visible con `dvh` (con `vh` como respaldo), con scroll interno. Título y acciones
deben poder alcanzarse siempre. No usar `height` fija. Comprobar con «Extra grande».

## Step 3 — Barra inferior

`resizes-content` encoge la página, y la barra fija subiría sobre el teclado.

- Crear un hook `useKeyboardOpen` basado en `visualViewport`: teclado abierto cuando
  hay un campo editable enfocado **y** la altura visible cae claramente respecto a
  la altura máxima conocida. Girar el móvil debe recalcular esa altura.
- Con teclado abierto, ocultar la barra (sin dejar espacio reservado por `--nav-h`).
- Sin `visualViewport`, la barra se comporta como hoy.

## Step 4 — Campo visible

Al enfocar un campo con el teclado abierto, debe quedar visible, sin quedar bajo la
cabecera fija. Usar `scroll-margin` en los campos antes que JavaScript.

## Step 5 — Tests

- Unitarios de `useKeyboardOpen`: abre, cierra, sin campo enfocado no abre, rotación
  no da falso positivo, sin `visualViewport` devuelve `false`.
- E2E con viewport reducido por CDP o `setViewportSize`: un modal largo mantiene sus
  acciones alcanzables.

## DoD — Definition of Done

1. `grep -n "interactive-widget=resizes-content" frontend/index.html` lo encuentra.
2. `grep -n "dvh" frontend/src/styles/layout.module.css` lo encuentra.
3. Los tests de `useKeyboardOpen` pasan y la suite unitaria cumple los umbrales.
4. La suite E2E completa pasa.
5. Con el móvil conectado, cambiar contraseña muestra sus campos y botones sobre el
   teclado, y la barra inferior no aparece encima. Si no está conectado, queda
   anotado en `PHONE_QA_PENDING.md`.

## Evidence to produce

Guardar en `docs/tasks/evidence/T211/`.

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests del hook | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/hooks/__tests__/useKeyboardOpen.test.jsx` | `keyboard_tests.txt` | 0 fallos |
| 2 | Suite con cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npm run test:coverage` | `unit_coverage.txt` | 0 fallos, umbrales OK |
| 3 | E2E completo | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0` | `e2e.txt` | 0 fallos |
| 4 | Móvil real | Cambiar contraseña y formulario de producto con teclado | `phone/` | Capturas, o punto pendiente anotado |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/index.html` | MODIFY |
| `frontend/src/styles/layout.module.css` | MODIFY |
| `frontend/src/hooks/useKeyboardOpen.js` | CREATE |
| `frontend/src/hooks/__tests__/useKeyboardOpen.test.jsx` | CREATE |
| Componente de la barra inferior y su CSS | MODIFY |
| `docs/tasks/PHONE_QA_PENDING.md` | MODIFY |

## Execution evidence

**Date**: 2026-11-23
**Branch**: `feat/ux-phase3-keyboard-actions`

**Modified files**:
- `frontend/index.html` — `interactive-widget=resizes-content`
- `frontend/src/styles/layout.module.css` — modals limited to the visible height, with internal scroll
- `frontend/src/hooks/useKeyboardOpen.js` + test — detects the keyboard
- `frontend/src/components/Layout.jsx` + CSS, `frontend/src/index.css` — hide the bar and release `--nav-h`
- `frontend/src/components/ConflictModal.module.css` — its body scrolls inside the limited height
- `e2e/tests/keyboard-viewport.spec.js` — 4 tests

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Hook tests | `docs/tasks/evidence/T211/keyboard_tests.txt` | PASS, 12 passed |
| 2 | Full suite with coverage thresholds | `docs/tasks/evidence/T211/unit_coverage.txt` | PASS, 2406 passed |
| 3 | Full E2E (shared run with T212) | `docs/tasks/evidence/T211/e2e.txt` | PASS, 319 passed |
| 4 | Real phone | `docs/tasks/PHONE_QA_PENDING.md` | NOT RUN: no device connected, items recorded as pending |

### Design decisions

- **`--nav-h` drops to 0 on `html[data-keyboard='open']`**, so toasts and scroll padding stop reserving room for a hidden bar.
- **No `scroll-margin` was added:** `html` already has `scroll-padding`, which focus scrolling respects.
