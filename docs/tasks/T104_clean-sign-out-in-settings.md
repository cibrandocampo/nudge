# T104 — Cerrar sesión limpio, al final de Ajustes

## Context

Plan: [docs/plans/mobile-routines-visual-polish.md](../plans/mobile-routines-visual-polish.md), sección 5.

Hoy el botón de cerrar sesión ocupa la cabecera de todas las pantallas
(`frontend/src/components/Header.jsx`, icono `log-out`, `aria-label`
`header.signOut`): el sitio más accesible para una acción que debe ser
deliberada.

Además, cerrar sesión **no limpia los datos del usuario en el dispositivo**.
`AuthContext.logout()` (`frontend/src/contexts/AuthContext.jsx:121`) solo borra
los tokens y pone `['me']` a `null`. Sobreviven:

- la **cola offline** (IndexedDB, `frontend/src/offline/queue.js`): quien entre
  después en el mismo dispositivo reenviaría los cambios pendientes del
  anterior con su propio token;
- la **caché persistida de React Query** (`persister` en
  `frontend/src/query/queryClient.js`, `createAsyncStoragePersister` sobre
  IndexedDB): el siguiente usuario vería la foto del anterior hasta que se
  refresque.

Decisiones del usuario (ver plan):

- El botón se va **al final de Ajustes**.
- **Solo con conexión**: Ajustes sigue bloqueado offline
  (`LOCKED_OFFLINE_ROUTES` en `Layout.jsx`, `OfflineRouteGuard`). No se añade
  cierre de sesión a la pantalla de bloqueo.
- Cerrar sesión **vacía la cola offline y la caché persistida**. Si la cola
  tiene cambios, **pide confirmación** antes, diciendo cuántos se perderán.
- Las preferencias del dispositivo (cámara del escáner, grupos plegados del
  inventario) **se quedan**: no son datos del usuario.

**Dependencies**: ninguna tarea de esta serie. La serie se construye sobre
T099–T103 (deslizar para completar), que deben estar aprobadas por QA y con
commit antes de crear la rama.

## Objective

Al terminar, la cabecera ya no tiene botón de cerrar sesión; Ajustes termina
con una sección «Cerrar sesión»; cerrar sesión deja el dispositivo sin datos
del usuario (tokens, cola offline, caché en memoria y persistida) y pide
confirmación cuando hay cambios sin sincronizar.

## Step 1 — Cierre de sesión limpio en el contexto de autenticación

En `AuthContext.jsx`, `logout` pasa a ser asíncrono y hace, en este orden:

1. Darse de baja de push (`unsubscribeFromPush().catch(() => {})`, hoy en
   `Header.handleLogout`; se mueve aquí para que haya un solo cierre de sesión).
2. Borrar `access_token` y `refresh_token` (como ahora).
3. Vaciar la cola offline (`clear()` de `offline/queue.js`).
4. Vaciar la caché en memoria (`queryClient.clear()`) y **después** borrar la
   foto persistida (`persister.removeClient()`). El orden importa: el
   persistidor escribe la caché cuando cambia; borrar la foto al final evita
   que una escritura posterior la recree. Verificarlo con un test que lea el
   almacenamiento del persistidor tras el cierre.
5. Dejar `['me']` a `null` como hoy (el comentario existente explica por qué
   `setQueryData` y no `removeQueries`): debe ocurrir de forma que el
   observador vea `user = null`, igual que ahora.

La navegación a `/login` la hace quien llama (ver Step 3), como hoy.

Exponer también, desde el mismo módulo, una forma de saber cuántos cambios
hay sin sincronizar antes de cerrar (p. ej. `pendingChangesCount()` que hace
`(await list()).length`). La cuenta sale **siempre de la cola real** en el
momento de pulsar, nunca de un valor guardado.

## Step 2 — Quitar el botón de la cabecera

En `Header.jsx`: eliminar `handleLogout`, el botón con `Icon name="log-out"`
y los imports que queden sin uso (`unsubscribeFromPush`, `useNavigate` si ya
no se usa). Se quedan el logo, `PendingBadge` y el botón Admin para staff.
Ajustar `Header.module.css` si `.userBtn` queda sin uso (borrarla).

## Step 3 — Sección «Cerrar sesión» al final de Ajustes

En `SettingsPage.jsx`, después de la última sección actual (zona horaria y
lo que haya detrás), añadir una sección final con un botón «Cerrar sesión»
(clave existente `settings.signOut`). Estilo: botón de acción peligrosa del
sistema (`buttons.btn` + variante de peligro existente; no inventar estilos).

Al pulsarlo:

- Si `pendingChangesCount()` es 0 → cerrar sesión y navegar a `/login`.
- Si es > 0 → abrir `ConfirmModal` con el mensaje nuevo
  `settings.signOutPendingConfirm` («Tienes {{count}} cambios sin
  sincronizar. Si cierras sesión se perderán.», con plurales i18next
  `_one`/`_other`) y `confirmLabel` = `settings.signOut`. Confirmar → cerrar
  sesión y navegar; Cancelar → nada.

Mientras Ajustes está bloqueado offline la sección no se ve (la página
entera la sustituye `OfflineLockedPlaceholder`); no hay que añadir lógica
offline en el botón.

## Step 4 — Textos (en, es, gl)

Añadir a los tres ficheros, objetos planos con claves con puntos:

- `settings.signOutPendingConfirm_one` / `_other`.
- Si el texto de la sección necesita título propio, reutilizar
  `settings.signOut`; no duplicar.

Si `header.signOut` queda sin uso en todo `src/`, eliminarla de los tres
ficheros. Paridad: los tres ficheros con el mismo conjunto de claves.

## Step 5 — Tests unitarios

Consultar la skill `test-discipline`. Un concepto por test.

- `AuthContext.test.jsx`: el test existente «logout clears storage and user»
  sigue pasando; nuevos tests:
  - cerrar sesión vacía la cola offline (encolar una entrada, cerrar, `list()`
    vacío);
  - cerrar sesión borra la foto persistida (tras cerrar, el almacenamiento del
    persistidor no tiene cliente guardado);
  - cerrar sesión se da de baja de push.
- `Header.test.jsx`: quitar los tests del botón «Sign out» y añadir uno que
  afirme que la cabecera **no** tiene ese botón.
- `SettingsPage.test.jsx`:
  - el botón «Sign out» es lo último de la página;
  - con la cola vacía, pulsarlo cierra sesión y navega a `/login` sin modal;
  - con N entradas en cola, abre el modal con el número correcto; Cancelar no
    cierra sesión; Confirmar sí.

Recordatorios de MEMORY: el `beforeEach` global ya vacía la cola; usar
`flushQueueReads()` para lo que lea la cola; ninguna actualización fuera de
`act()`.

## Step 6 — E2E

`e2e/tests/helpers/session.js` → `logout(page)` hoy pulsa el botón de la
cabecera. Pasa a: ir a Ajustes (`goTo…` del helper de navegación existente),
pulsar «Sign out» y esperar `/login`. Si la cola no está vacía en ese momento,
el helper confirma el modal (no debe pasar en las specs actuales; si pasa,
diagnosticar antes de confirmar a ciegas).

Revisar con `grep -rn "Sign out\|log-out\|userBtn" e2e/` que nada más dependa
del botón de la cabecera, incluido `e2e/screenshots.js` (fuera de `tests/`) y
`pendingbadge-mobile-visual.spec.js`, cuyo comentario describe los botones de
la cabecera.

## DoD — Definition of Done

1. Tests unitarios afectados pasan:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/contexts/__tests__/AuthContext.test.jsx src/components/__tests__/Header.test.jsx src/pages/__tests__/SettingsPage.test.jsx`
2. Cobertura: `AuthContext.jsx`, `Header.jsx` y `SettingsPage.jsx` sin líneas
   descubiertas en la columna `Uncovered Line #s` al ejecutar sus tests con
   `--coverage`.
3. Suite completa con cobertura, gates verdes (`npm run test:coverage`,
   `--coverage.reportsDirectory=/tmp/coverage-t104` si otra sesión usa el
   contenedor).
4. Lint y formato limpios.
5. Paridad i18n: mismo conjunto de claves en los tres ficheros y
   `settings.signOutPendingConfirm_one`/`_other` presentes en los tres.
6. El botón de la cabecera ha desaparecido:
   `grep -n "log-out\|handleLogout" frontend/src/components/Header.jsx` vacío.
7. E2E verdes con el helper nuevo: `helpers.smoke.spec.js` y todas las specs
   que llamen a `logout`, en `chromium-dev`, `--retries=0`, 3 ejecuciones.
8. Comprobación en el navegador (dev, 375 px): cerrar sesión desde Ajustes con
   la cola vacía lleva a `/login`. Con un cambio en cola aparece el modal con
   «1 cambio»: para tenerlo estando online (Ajustes está bloqueado offline),
   bloquear solo la URL `/api/routines/*/log/` (DevTools › Network request
   blocking, o `page.route` en un script Playwright) y completar una rutina;
   la petición falla por red y queda en cola. Capturas en la evidencia.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/contexts/__tests__/AuthContext.test.jsx src/components/__tests__/Header.test.jsx src/pages/__tests__/SettingsPage.test.jsx 2>&1` | `evidence/T104/unit.txt` | 0 failed |
| 2 | Cobertura de los ficheros tocados | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run --coverage --coverage.reportsDirectory=/tmp/coverage-t104 --coverage.include=src/contexts/AuthContext.jsx --coverage.include=src/components/Header.jsx --coverage.include=src/pages/SettingsPage.jsx src/contexts/__tests__/AuthContext.test.jsx src/components/__tests__/Header.test.jsx src/pages/__tests__/SettingsPage.test.jsx 2>&1` | `evidence/T104/coverage_files.txt` | `Uncovered Line #s` vacío en los tres |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t104 2>&1` | `evidence/T104/coverage.txt` | gates superados, 0 failed |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T104/lint.txt` | exit 0 |
| 5 | Paridad i18n | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const l=['en','es','gl'].map(x=>new Set(Object.keys(require('./src/i18n/'+x+'.json'))));console.log(l.map(s=>s.size), l.every(s=>[...l[0]].every(k=>s.has(k))), l.every(s=>s.has('settings.signOutPendingConfirm_one')&&s.has('settings.signOutPendingConfirm_other')))"` | `evidence/T104/i18n.txt` | tamaños iguales, `true true` |
| 6 | Cabecera sin botón | `grep -n "log-out\|handleLogout" frontend/src/components/Header.jsx` | `evidence/T104/no_header_signout.txt` | salida vacía |
| 7 | E2E | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev --retries=0 2>&1` (×3) | `evidence/T104/e2e_run{1,2,3}.txt` | 0 failed en las tres |
| 8 | Revisión en navegador | Navegador, dev en `http://localhost:15173` a 375 px | `evidence/T104/visual/*.png` | Sección al final de Ajustes; modal con la cuenta correcta |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/contexts/AuthContext.jsx` | MODIFY |
| `frontend/src/components/Header.jsx` | MODIFY |
| `frontend/src/components/Header.module.css` | MODIFY |
| `frontend/src/pages/SettingsPage.jsx` | MODIFY |
| `frontend/src/pages/SettingsPage.module.css` | MODIFY (solo si la sección necesita estilo propio) |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/contexts/__tests__/AuthContext.test.jsx` | MODIFY |
| `frontend/src/components/__tests__/Header.test.jsx` | MODIFY |
| `frontend/src/pages/__tests__/SettingsPage.test.jsx` | MODIFY |
| `e2e/tests/helpers/session.js` | MODIFY |

## Execution evidence

**Date**: 2026-11-05
**Branch**: `feat/mobile-routines-visual-polish`, cut from `feat/swipe-to-complete-routines` (T099–T103 approved and committed, PR #91 not merged yet).
**Modified files**:
- `frontend/src/contexts/AuthContext.jsx` — `logout` is async and wipes the device: push unsubscribe (while the token is still there), tokens, `['me']` → null, offline queue `clear()`, `queryClient.clear()`, `persister.removeClient()`. New `pendingChangesCount()` on the context value (`(await list()).length`, read at call time).
- `frontend/src/components/Header.jsx` / `Header.module.css` — sign-out button, `handleLogout`, `unsubscribeFromPush`, `useNavigate`, `Icon` import and `.userBtn` removed.
- `frontend/src/pages/SettingsPage.jsx` — last section with a `buttons.btn` + `buttons.btnDanger` "Sign out" (log-out icon); 0 queued → `logout()` + `/login`; N queued → `ConfirmModal` with `settings.signOutPendingConfirm` (plural). `Section` renders its title only when given one.
- `frontend/src/i18n/{en,es,gl}.json` — `settings.signOutPendingConfirm_one/_other` added; `header.signOut` removed (no other use in `src/` or `e2e/`).
- Tests: `contexts/__tests__/AuthContext.test.jsx`, `components/__tests__/Header.test.jsx`, `pages/__tests__/SettingsPage.test.jsx`; `test/helpers.jsx` gains `pendingChangesCount` in the default auth mock (real queue).
- E2E: `helpers/session.js` (`logout` goes through Settings, confirms the dialog if one appears), `auth.spec.js` (uses `logout` instead of clicking the header button — it was the only caller), `pendingbadge-mobile-visual.spec.js` (comment).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected unit tests | `docs/tasks/evidence/T104/unit.txt` | PASS (3 files, 108 tests) |
| 2 | Coverage of the three files | `docs/tasks/evidence/T104/coverage_files.txt` | PASS for lines: 100 % lines in all three; `Header.jsx` and `AuthContext.jsx` column empty. `SettingsPage.jsx` lists 13 lines with uncovered **branches**, none in T104 code (see decisions) |
| 3 | Full suite + coverage gates, 3 runs | `docs/tasks/evidence/T104/coverage.txt`, `coverage_run2.txt`, `coverage_run3.txt` | PASS (1857/1857 ×3; 97.87 / 95.63 / 97.35 / 98.83) |
| 4 | Lint + format | `docs/tasks/evidence/T104/lint.txt` | PASS (exit 0, no warnings) |
| 5 | i18n parity | `docs/tasks/evidence/T104/i18n.txt` | PASS (`[527, 527, 527] true true`) |
| 6 | Header without the button | `docs/tasks/evidence/T104/no_header_signout.txt` | PASS (grep exit 1) |
| 7 | E2E `chromium-dev` ×3, `--retries=0`, specs mounted | `docs/tasks/evidence/T104/e2e_run1.txt`, `e2e_run2.txt`, `e2e_run3.txt` | PASS (106/106 ×3, incl. `helpers.smoke` and `auth.spec` › sign out; 0 dev-server reloads) |
| 8 | Browser at 375 px | `docs/tasks/evidence/T104/visual/browser_check.txt`, `visual/0{1..5}_*.png`, script `visual/signout_check.mjs` | PASS: no header button; "Sign out" is the last button; empty queue → `/login`, no dialog; 1 queued (log URL blocked) → "You have 1 change that hasn't synced…"; Cancel → stays, queue 1; Confirm → `/login`, queue 0 |

### Design decisions

- **`['me']` → null before the cache is cleared (deviates from the Step 1 order).** Implemented as written first, the existing "logout clears storage and user" test failed: `queryClient.clear()` destroys the `['me']` query, so the `AuthProvider` observer stays on a dead Query and never sees the later `setQueryData` — `user` remained the old one. Setting it to null first lets the observer re-render with `user = null` and no token (query disabled); `clear()` then removes it.
- **Persisted snapshot: "no user data", not "no key".** The persister throttles writes (1 s, `asyncThrottle` keeps the latest args), so a write scheduled during logout can land after `removeClient()`. It carries the cleared cache, never the previous user's data. The test subscribes the real persister, seeds a private query, signs out, waits two throttle intervals and asserts the stored snapshot holds neither that query nor a `me` value. A mutation check (cleanup lines commented out) made both the queue and the snapshot tests fail.
- **That test first failed in the full suite (test layer).** It waited for the seeded snapshot with `waitFor`'s default 1000 ms — exactly one throttle interval — and lost the race under parallel load. Both waits are now `2 × THROTTLE_MS` with the reason in a comment; three consecutive full runs green.
- **`pendingChangesCount` lives on the context value**, not as a module export: `react-refresh/only-export-components` only allows `AuthContext` / `useAuth` from that module, and it keeps the session API in one place.
- **Section without a title.** A "Sign out" card with a "Sign out" button repeated the label; `Section` now omits the title paragraph when none is passed. The section sits after `InstallCard`, above the version line (page footer).
- **Button style kept as `btnDanger` (user decision).** Its text colour is `--c-delete` (#fca5a5, ≈1.9:1 on white) and reads close to disabled (`visual/02_settings_bottom_375.png`); the user chose to keep the existing soft red.
- **Coverage beyond T104 code.** Four pre-existing uncovered lines in the touched files got tests (`completeProfile` non-2xx; change-password button + modal close; quiet-hours start change), plus the push-failure path of `logout`. The 13 branch-only gaps left in `SettingsPage.jsx` (quiet hours, contacts guards, timezone, push-test titles) predate this task; several are defensive guards that `test-discipline` says to remove rather than test — a separate cleanup.

## Code Review — RETURNED

**Date**: 2026-11-06
**HEAD**: `2eb28a1` (`feat/mobile-routines-visual-polish`, PR #92)

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T104/qa/ruff_check.txt` | PASS (All checks passed, exit 0) |
| 2 | Backend format | `docs/tasks/evidence/T104/qa/ruff_format.txt` | PASS (89 files already formatted) |
| 3 | Frontend lint | `docs/tasks/evidence/T104/qa/eslint.txt` | PASS (exit 0) |
| 4 | Frontend format | `docs/tasks/evidence/T104/qa/prettier.txt` | PASS |
| 5 | Targeted unit tests (DoD 1) | `docs/tasks/evidence/T104/qa/unit_frontend.txt` | PASS (3 files, 108 tests) |
| 6 | Coverage of touched files (DoD 2) | `docs/tasks/evidence/T104/qa/coverage_frontend.txt` | **FAIL**: `SettingsPage.jsx` `Uncovered Line #s` = `44,113,199,221,236-238,289,462,495,619,642,657` (100 % lines, 93.15 % branches). `Header.jsx` and `AuthContext.jsx` empty |
| 7–13 | Full suites, E2E, functional DoD, scope, code review | — | Not run: coverage failed (skill: RETURNED immediately) |

### Blockers

- **B1**: DoD 2 requires the `Uncovered Line #s` column empty for `SettingsPage.jsx`; it lists 13 lines with uncovered branches. None comes from T104's commit `a6918fe` — `git blame` traces them to `f72be3c` (quiet hours / contacts), `bf0cb88`, `0cfe04f`, `c38de99`, `d4388db` and the initial commit (`docs/tasks/evidence/T104/qa/dod_uncovered_branches_origin.txt`) — but the DoD names the file, not the diff, and the execution evidence recorded the gap instead of closing it. Same treatment as T101 B1. For each line, either cover the missing branch with a test or, where it is a defensive guard the UI cannot reach (e.g. `if (e?.preventDefault)` at 236, `if (!email) return` at 238 if the submit is disabled on empty input, `contactId == null` at 289), remove the guard per the QA dead-code exception. Lines: 44 (overnight quiet-hours range), 113 (`if (user)`), 199/221 (`wouldOverlap`), 236–238 (add contact guards), 289, 462 (unchanged daily time), 495 (unchanged timezone), 619/642/657 (`title` when `disabled`, offline).

### Required action

Run `/dev-3-run T104` to fix B1, then `/dev-4-qa T104` again.

## Execution evidence — B1 fix

**Date**: 2026-11-06
**Modified files**:
- `frontend/src/pages/SettingsPage.jsx` — three guards the UI cannot reach removed (QA dead-code exception), each with a comment saying why: `e?.preventDefault` → `e.preventDefault()` (only called as the form's `onSubmit`); `if (!email) return` (the submit button is disabled while the field is blank, and a form whose default button is disabled ignores Enter); `contactId == null` (the confirm modal only renders while `contactToRemove` is set); `tz &&` in the timezone `onChange` (the Combobox has no free text and only reports a picked option).
- `frontend/src/pages/__tests__/SettingsPage.test.jsx` — 9 tests for the remaining branches, one concept each:
  - Quiet hours: a same-day range (07:00–09:00) flags the daily time (line 44); turning the toggle on when it would cover the daily time does not save (199); a range edit that would cover it does not save (221).
  - `autosave skips values that are not a change`: a cleared daily time; the daily time set back to the saved value; a first daily time for a user with none is saved (the `|| ''` side, 462); re-picking the current timezone (495).
  - No user (the last render mid sign-out, when `['me']` is already null) keeps the form defaults (113).
  - Push active offline: the disable and both test buttons are disabled and titled "Requires connection" (619, 642, 657).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| B1 | `Uncovered Line #s` empty in the three files | `docs/tasks/evidence/T104/b1/coverage_files.txt` | PASS: `SettingsPage.jsx` 100 / 100 / 100 / 100; `Header.jsx`, `AuthContext.jsx` empty |
| B1 | The new "does not save" tests guard real code | (command output, not saved) | PASS: with the five overlap/no-change conditions forced true, 6 tests fail (5 new + the existing overlap one); file restored, `git diff` shows only the B1 edits |
| 1 | Affected unit tests | `docs/tasks/evidence/T104/b1/unit.txt` | PASS (3 files, 117 tests) |
| 3 | Full suite + coverage gates, 3 runs | `docs/tasks/evidence/T104/b1/coverage_run{1,2,3}.txt` | PASS (1886/1886 ×3; 98.12 / 96.19 / 97.69 / 98.99) |
| 4 | Lint + format | `docs/tasks/evidence/T104/b1/lint.txt` | PASS (exit 0) |
| 5 | i18n parity | `docs/tasks/evidence/T104/b1/i18n.txt` | PASS (`[528, 528, 528] true true`) |
| 6 | Header without the button | `docs/tasks/evidence/T104/b1/no_header_signout.txt` | PASS (grep exit 1) |
| 7 | E2E `chromium-dev` ×3, `--retries=0` | `docs/tasks/evidence/T104/b1/e2e_run{1,2,3}.txt` | PASS (106/106 ×3; 0 backend reloads during the runs) |
| 8 | Browser check | `docs/tasks/evidence/T104/visual/` (first execution) | Unchanged: B1 does not touch the sign-out path |

### Design decisions

- **Remove vs test.** Four branches could only be reached by calling the handlers in ways the page never does, so the guards went (per the QA dead-code exception) and each removal carries a comment with the invariant it relies on. The other nine are real user paths (a cleared time, re-picking the saved value, offline titles, the null user during sign-out) and got tests.

## Code Review — APPROVED

**Date**: 2026-11-06
**Tree**: `2eb28a1` + uncommitted B1 fix (`SettingsPage.jsx`, `SettingsPage.test.jsx`). Evidence in `docs/tasks/evidence/T104/qa2/` (the RETURNED review's files stay in `qa/`).

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T104/qa2/ruff_check.txt` | PASS (All checks passed) |
| 2 | Backend format | `docs/tasks/evidence/T104/qa2/ruff_format.txt` | PASS (89 files already formatted) |
| 3 | Frontend lint | `docs/tasks/evidence/T104/qa2/eslint.txt` | PASS (exit 0) |
| 4 | Frontend format | `docs/tasks/evidence/T104/qa2/prettier.txt` | PASS |
| 5 | Targeted unit tests (DoD 1) | `docs/tasks/evidence/T104/qa2/unit_frontend.txt` | PASS (3 files, 117 tests) |
| 6 | Coverage of touched files (DoD 2, B1) | `docs/tasks/evidence/T104/qa2/coverage_frontend.txt` | PASS: `Uncovered Line #s` empty for `Header.jsx`, `AuthContext.jsx`, `SettingsPage.jsx` (SettingsPage 100 % in all four columns) |
| 7 | Backend coverage | — | N/A (no backend change) |
| 8 | Backend full suite | `docs/tasks/evidence/T104/qa2/backend_full.txt` | PASS (Ran 763, OK) |
| 9 | Frontend full suite + gates (DoD 3) | `docs/tasks/evidence/T104/qa2/frontend_full.txt` | PASS (1886/1886; 98.12 / 96.19 / 97.69 / 98.99) |
| 10 | E2E, both projects, `--retries=0` (DoD 7) | `docs/tasks/evidence/T104/qa2/e2e.txt` | PASS (124/124; 0 backend reloads). The 3 back-to-back `chromium-dev` runs are in `b1/e2e_run{1,2,3}.txt` (106/106 ×3) |
| 11a | i18n parity (DoD 5) | `docs/tasks/evidence/T104/qa2/dod_i18n.txt` | PASS (`[528, 528, 528] true true`) |
| 11b | Header without the button (DoD 6) | `docs/tasks/evidence/T104/qa2/dod_no_header_signout.txt` | PASS (grep exit 1) |
| 11c | Browser at 375 px (DoD 8), fresh seed | `docs/tasks/evidence/T104/qa2/dod_browser_check.txt`, `qa2/visual/*.png` | PASS: no header button; "Sign out" last; empty queue → `/login` with no dialog; 1 queued → "You have 1 change that hasn't synced…"; Cancel → stays, queue 1; Confirm → `/login`, queue 0 |
| 12 | Scope | — | PASS: every Step and file in the task done; B1 limited to `SettingsPage.jsx` and its test |
| 13 | Code review | — | PASS |

### Observations

- `logout` order matches the documented deviation (`['me']` → null before `clear()`); the comments explain each step, and the persisted-snapshot test asserts "no user data" rather than "no key", which is the honest contract given the persister's throttle.
- B1 removals each carry the invariant they rely on (disabled submit + implicit submission, modal only rendered with a contact, Combobox without free text). The mutation check in the B1 evidence shows the new "does not save" tests fail when the guards are forced open.
- Non-blocking: `logout` awaits `unsubscribeFromPush()` before anything else, with no timeout; on a very slow connection the tap waits for that request. Settings only runs online, so it is acceptable today.
- The `btnDanger` soft red (#fca5a5 text) stays by user decision; it still reads close to disabled (`qa2/visual/02_settings_bottom_375.png`) — a candidate for the pending `--c-muted` / contrast `/audit`.
