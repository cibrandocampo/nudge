# T213 — Foco en el campo inválido, etiquetas y autofocus en táctil

## Context

Plan: [docs/plans/ux-phase-3-modals-back-keyboard.md](../plans/ux-phase-3-modals-back-keyboard.md),
sección 5. Cierra UX-023, UX-026 y UX-027.

Tras un envío fallido, el foco se queda en el botón y el error puede quedar fuera de
pantalla: solo `AddLotForm` lo resuelve. Cambiar contraseña usa el placeholder como
única etiqueta. Y los `autoFocus` abren el teclado al entrar en móvil y tapan los
botones.

**Dependencies**: T212.

## Objective

Todos los formularios llevan el foco al primer campo con error, cambiar contraseña
tiene etiquetas visibles, y ningún formulario abre el teclado solo en táctil.

## Step 1 — Helper de campo inválido

Añadir un helper compartido (`utils/forms.js` o un hook si necesita esperar al render)
que, tras pintarse los errores, enfoque y desplace al primer campo con
`aria-invalid="true"` en orden de documento.

- Los campos con error llevan `aria-invalid` y `aria-describedby` hacia su mensaje.
- Si el primer campo está en un bloque plegado, se abre antes de enfocar.
- Respetar `prefers-reduced-motion` en el desplazamiento.

Usarlo en `StockFormPage`, `RoutineFormPage`, `AddLotForm` (sustituye su versión
local), el alta de contacto de `SettingsPage`, `StockGroupsPage` y las pantallas de
`LoginPage` con validación propia o error de servidor sobre un campo.

## Step 2 — Cambiar contraseña

- Etiquetas visibles y persistentes (`<label>`) en los tres campos, con las claves
  i18n existentes o nuevas en `en`, `es` y `gl` (claves planas con puntos).
- `PasswordInput` debe aceptar la etiqueta sin perder el botón del ojo.
- `autocomplete`: `current-password` y `new-password`.
- Si las contraseñas no coinciden, foco en «Confirmar»; si falla la actual, en
  «Actual».

## Step 3 — Autofocus

Un helper único (`shouldAutoFocus()`, `matchMedia('(pointer: fine)')`) sustituye los
`autoFocus` de `ChangePasswordModal`, `HistoryEntryCard`, `LoginPage` (cuatro),
`RoutineFormPage`, `StockFormPage` y `StockGroupsPage`.

**Excepción:** el renombrado en línea de `StockGroupsPage` y la edición de nota de
`HistoryEntryCard` conservan el foco en táctil, porque el usuario acaba de pedir
escribir. Sin `matchMedia`, devuelve `false`.

## Step 4 — Tests

Por formulario: un envío inválido deja el foco en el primer campo con error. Cambiar
contraseña: etiquetas accesibles por `getByLabelText`, foco en «Confirmar» si no
coinciden. Autofocus: con `pointer: coarse` no enfoca, con `pointer: fine` sí, y las
dos excepciones enfocan siempre.

## DoD — Definition of Done

1. `grep -rn "autoFocus$\|autoFocus " frontend/src --include=*.jsx --exclude-dir=__tests__` solo devuelve las dos excepciones; el resto usa `shouldAutoFocus()`.
2. Las claves i18n son iguales en los tres idiomas (`set(json.load(...))` por locale).
3. La suite unitaria cumple los umbrales.
4. La suite E2E completa pasa, actualizando los selectores por placeholder de cambiar contraseña.

## Evidence to produce

Guardar en `docs/tasks/evidence/T213/`.

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Autofocus | `grep -rn "autoFocus" frontend/src --include=*.jsx --exclude-dir=__tests__` | `autofocus.txt` | Todos con `shouldAutoFocus()` salvo las 2 excepciones |
| 2 | Paridad i18n | `docker run --rm --entrypoint python -v "$PWD/frontend/src/i18n":/x nudge-dev-backend -c "import json;k=[set(json.load(open(f'/x/{l}.json'))) for l in ('en','es','gl')];print(k[0]==k[1]==k[2],len(k[0]))"` | `i18n.txt` | `True` |
| 3 | Suite con cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npm run test:coverage` | `unit_coverage.txt` | 0 fallos, umbrales OK |
| 4 | E2E completo | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0` | `e2e.txt` | 0 fallos |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/utils/forms.js` | CREATE (o el módulo compartido que encaje) |
| `frontend/src/components/PasswordInput.jsx` | MODIFY |
| `frontend/src/components/ChangePasswordModal.jsx` | MODIFY |
| `frontend/src/components/AddLotForm.jsx`, `HistoryEntryCard.jsx` | MODIFY |
| `frontend/src/pages/StockFormPage.jsx`, `RoutineFormPage.jsx`, `LoginPage.jsx`, `SettingsPage.jsx`, `StockGroupsPage.jsx` | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| Tests de esos componentes y specs E2E afectadas | MODIFY |

## Execution evidence

**Date**: 2026-11-23
**Branch**: `feat/ux-phase3-forms`

**Modified files**:
- `frontend/src/utils/forms.js` + test — `shouldAutoFocus`, `focusFirstInvalid`, `showInvalid`
- `frontend/src/components/FormField.jsx` — marks invalid fields, `aria-invalid`, `aria-describedby`, `errorId`
- `frontend/src/components/ChangePasswordModal.jsx` — visible labels, autocomplete, per-field errors
- `StockFormPage`, `RoutineFormPage`, `AddLotForm`, `LoginPage`, `SettingsPage` — focus on the first error, touch autofocus
- Tests of those components; `frontend/src/test/helpers.jsx` (`mockFinePointer`)

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Autofocus | `docs/tasks/evidence/T213/autofocus.txt` | PASS, only the 2 agreed exceptions are bare |
| 2 | i18n parity | `docs/tasks/evidence/T213/i18n.txt` | PASS, `True 633` |
| 3 | Full suite with coverage thresholds | `docs/tasks/evidence/T213/unit_coverage.txt` | PASS, 2431 passed |
| 4 | Full E2E | `docs/tasks/evidence/T213/e2e.txt` | PASS, 325 passed |

### Design decisions

- **`flushSync` instead of an effect:** a repeated identical error renders nothing new, so an effect would leave focus on the button.
- **`StockGroupsPage` has no field validation:** its submit is disabled while blank, and its errors are about the action, so nothing needed focusing.
- **No folded block to open yet:** the product form's «Más datos» arrives in phase 4, which must keep this behaviour.
