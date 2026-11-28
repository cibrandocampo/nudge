# T058 — Frontend: manejo del 422 `insufficient_stock` en consumo directo y cola offline

## Context

Con T057, `POST /stock/{id}/consume/` puede devolver 422
`code=insufficient_stock` — hasta ahora solo lo hacía `log` de rutinas, y el
frontend ya tiene la pieza base: `utils/errors.js` mapea `insufficient_stock`
→ clave i18n `errors.insufficientStock`. Falta cablearlo en el flujo de
consumo directo y darle un tratamiento legible cuando el error llega en
diferido vía cola offline. Plan: `docs/plans/technical-review-remediation.md`,
oleada B.

**Dependencies**: T057.

## Objective

Un consumo rechazado por stock insuficiente revierte el update optimista y
muestra un mensaje claro con las unidades disponibles — tanto online
(respuesta inmediata) como offline (al sincronizar, desde PendingBadge).

## Step 1 — Camino online en `useConsumeStock`

`frontend/src/hooks/mutations/useConsumeStock.js`: hoy `onSuccess` maneja el
2xx; verificar cómo `useOfflineMutation` (`frontend/src/hooks/useOfflineMutation.js`)
propaga un 4xx online. El requisito:

- El update optimista se revierte (el `optimistic` ya devuelve un restore; el
  camino de error debe invocarlo — comprobar que `onError` lo hace, y si no,
  añadirlo).
- El componente que disparó el consumo (`LotConsumeModal` /
  `StockDetailPage`) muestra toast con `errorToastMessage` — que ya interpola
  `required`/`available` del body si el mapeo existe. Verificar la clave
  `errors.insufficientStock` en los 3 locales (`src/i18n/{en,es,gl}.json`) e
  interpolar `available` en el texto si aún no lo hace.

## Step 2 — Mismo tratamiento en `useLogRoutine`

`frontend/src/hooks/mutations/useLogRoutine.js` ya conoce el 422 del pre-check
(T036/RoutineCard). Revisar que el 422 **post-T057** (que ahora puede llegar
tras pasar el pre-check, por carrera) recorre el mismo camino de rollback +
toast. No debería requerir código nuevo; se fija con un test.

## Step 3 — Cola offline: etiqueta legible del error

En `frontend/src/offline/sync.js`, un 422 cae en `markError(id, "HTTP 422")`
(`sync.js:189`). Mejorar: cuando el body del error trae `code`, guardar
`errorMessage` como el código (`insufficient_stock`) en vez de `HTTP 422`,
y que `PendingBadge` lo traduzca vía `errors.js` al renderizar. Requiere leer
el body en `runEntry` para no-retryables (hoy no se lee).

El descarte desde PendingBadge ya aplica el rollback registrado
(`registerRollback('consumeStock')`) — sin cambios ahí; añadir test que lo
demuestre para este error concreto.

## Step 4 — Tests unitarios

1. `useConsumeStock` online: respuesta 422 con body `insufficient_stock` →
   cache de `['stock']` restaurada al snapshot previo + toast con la clave
   correcta.
2. `useLogRoutine`: ídem.
3. `sync.js`: entrada que recibe 422 con `code` queda `status=error` y
   `errorMessage=insufficient_stock`; no se reintenta.
4. `PendingBadge` renderiza el mensaje traducido para ese `errorMessage`.
5. Paridad i18n: las claves nuevas/modificadas existen en `en`, `es` y `gl`
   (los ficheros son planos con claves con puntos — ver MEMORY.md).

## DoD — Definition of Done

1. `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run` en verde.
2. `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage` pasa los gates (95/95/95/93).
3. Paridad de claves i18n verificada: mismo `len(set(...))` en los 3 JSON.
4. `npm run lint -- --max-warnings 0` y `npm run format:check` limpios.
5. Verificación manual en dev (`http://localhost:15173`): crear stock con 2 unidades, intentar consumir 5 → toast "insuficiente… quedan 2", inventario intacto.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unit tests | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run 2>&1 \| tail -10` | `vitest.txt` | 0 failed |
| 2 | Cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1 \| tail -15` | `coverage.txt` | Todos los gates PASS |
| 3 | Paridad i18n | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const l=['en','es','gl'].map(x=>Object.keys(require('/app/src/i18n/'+x+'.json')).length);console.log(l)"` | `i18n_parity.txt` | Los 3 números iguales |
| 4 | Manual dev | Captura del toast con stock insuficiente | `manual_toast.png` | Mensaje traducido con unidades disponibles |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/hooks/mutations/useConsumeStock.js` | MODIFY |
| `frontend/src/hooks/mutations/useLogRoutine.js` | MODIFY (solo si el test revela hueco) |
| `frontend/src/offline/sync.js` | MODIFY (errorMessage con `code` del body) |
| `frontend/src/components/PendingBadge.jsx` | MODIFY (traducción del código) |
| `frontend/src/utils/errors.js` | MODIFY (interpolación `available` si falta) |
| `frontend/src/i18n/en.json`, `es.json`, `gl.json` | MODIFY |
| Tests de los anteriores en `__tests__/` | MODIFY/CREATE |

## Execution evidence

**Date**: 2026-11-09
**Branch**: `fix/insufficient-stock-422-ui` (from `main` at `93d0a87`)

**Modified files**:
- `frontend/src/offline/sync.js` — a definitive (non-retryable) refusal now reads the response body; when it carries a `code`, the entry stores `errorMessage = code` and `errorArgs = body` instead of `HTTP <status>`. Removed two dead `typeof window` guards (the module only runs in the page).
- `frontend/src/offline/queue.js` — `markError(id, errorMessage, errorArgs)`; every status reset clears `errorArgs` with `errorMessage`; typedef documents both. `discard` no longer duplicates `applyRollback`'s `args ?? {}`.
- `frontend/src/utils/errors.js` — `queueErrorMessage(entry, t)`: a mapped code is translated with `errorArgs`; anything else is shown as stored.
- `frontend/src/components/PendingBadge.jsx` — error detail rendered through `queueErrorMessage`.
- `frontend/src/hooks/mutations/useConsumeStock.js` — `onError` invalidates `['stock']`: the wrapper's rollback restores a snapshot that the refusal just proved stale.
- `frontend/src/components/LotPickerModal.jsx` — inline error goes through `errorToastMessage(err, t, 'lotPicker.errorGeneric')`, so a coded refusal shows its numbers.
- `frontend/src/i18n/{en,es,gl}.json` — `errors.insufficientStock` made generic ("Not enough stock ({{required}} needed, {{available}} available).") since it now covers consumes as well as routine logs. No key added or removed.
- `frontend/src/hooks/mutations/useLogRoutine.js` — **not modified**: the new test shows the post-T057 422 already takes the rollback + `errorToastMessage` path.
- Tests: `useStock.test.jsx`, `useRoutineHooks.test.jsx`, `sync.test.js`, `queue.test.js`, `PendingBadge.test.jsx`, `LotPickerModal.test.jsx`, `errors.test.js`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Vitest, 3 runs back to back | `docs/tasks/evidence/T058/vitest.txt` | PASS — 1936/1936 ×3 |
| 2 | Coverage gates (95/95/95/93) | `docs/tasks/evidence/T058/coverage.txt` | PASS — exit 0; 98.55 / 96.96 / 98.02 / 99.23 |
| 2b | Modified files fully covered | `docs/tasks/evidence/T058/coverage_modified_files.txt` | PASS — all 7 at 100 % statements, branches, functions |
| 3 | i18n parity | `docs/tasks/evidence/T058/i18n_parity.txt` | PASS — `[ 532, 532, 532 ]` |
| 4 | Lint (`--max-warnings 0`) + format | `docs/tasks/evidence/T058/lint_format.txt` | PASS |
| 5 | Manual check in dev (Playwright on 15173, user1) | `docs/tasks/evidence/T058/manual_run.txt`, `manual_picker_stale.png`, `manual_toast.png` | PASS — log answered 422 `{required: 5, available: 2}`; toast "Not enough stock (5 needed, 2 available)."; stock still 2 afterwards; fixtures cleaned up (leftovers 0 0) |
| 6 | E2E, both projects, `--retries=0` | `docs/tasks/evidence/T058/e2e.txt` | PASS — 127 passed |

Step-4 test map:
1. `useConsumeStock` 422 → snapshot restored, `['stock']` and `['stock', 1]` invalidated, body reaches the caller: `useStock.test.jsx` › "useConsumeStock on a 422 insufficient_stock restores the snapshot and marks the stock stale"; the translated message in the component: `LotPickerModal.test.jsx` › "shows a coded refusal (422 insufficient_stock) with its numbers instead of the generic copy".
2. `useLogRoutine` 422 from `consume_lots` (with lot selections) → dashboard and detail caches restored, body surfaced: `useRoutineHooks.test.jsx` › "useLogRoutine rolls back and surfaces the body of a 422 insufficient_stock from consume_lots".
3. `sync.js`: `status=error`, `errorMessage=insufficient_stock`, `errorArgs=body`, one request, no backoff: `sync.test.js` › "keeps the code and body of a 422 insufficient_stock and does not retry it" (+ "falls back to the status when the refusal body has no code").
4. `PendingBadge` renders "Not enough stock (3 needed, 1 available)." and discarding that entry restores the cached stock: `PendingBadge.test.jsx` › two new tests.
5. Parity: 532 keys in each locale (only a value changed).

### Design decisions

- **Manual check through a routine, not the inventory −1.** The inventory consume is always one unit through `LotPickerModal`. If the chosen lot empties meanwhile, the backend deletes it (`delete_empty_lot`) and answers **400 "One or more lot_ids are invalid."**, never 422. So the UI's 422 path is a routine with `stock_usage > 1`. The check reproduces the race of DoD 5: a 5-unit routine is open in the picker, someone else consumes 3, and Confirm returns 422 with the toast. The vanished-lot 400 still shows the generic copy. Worth a follow-up if it matters: the backend could answer a vanished lot with `insufficient_stock` too.
- **Queue entries keep the body (`errorArgs`), not just the code.** The task asked for the code, but `available` lives in the body, and the badge should tell the user how much is left.
- **The i18n value became generic instead of adding a second key.** One backend code maps to one key, and the same code now comes from consume as well as log.
- **`onError` invalidation in `useConsumeStock`.** Without it, the inventory kept showing the pre-consume snapshot, which the 422 just proved wrong, until the 30 s `staleTime` ran out.
- **Coverage gaps closed in files the task touches** (none in new lines): legacy entries without `retryCount`, the retry-schedule override, the `stock`/`entry`/`consumption` invalidation keys, rollback on stocks without `lots`/`quantity`, an unselected lot, a FEFO tie without `created_at`. Two dead `typeof window` guards and a duplicated `?? {}` were removed instead of tested.

## Code Review — APPROVED

**Date**: 2026-11-09

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T058/qa/ruff_check.txt` | PASS — All checks passed (no backend change) |
| 2 | Backend format | `docs/tasks/evidence/T058/qa/ruff_format.txt` | PASS |
| 3 | Frontend lint (`--max-warnings 0`) | `docs/tasks/evidence/T058/qa/eslint.txt` | PASS — exit 0 |
| 4 | Frontend format | `docs/tasks/evidence/T058/qa/prettier.txt` | PASS |
| 5 | Targeted unit tests (7 files) | `docs/tasks/evidence/T058/qa/unit_targeted.txt` | PASS — 210/210 |
| 6 | Frontend coverage: gates + modified files | `docs/tasks/evidence/T058/qa/coverage_frontend.txt` | PASS — exit 0, 98.55/96.96/98.02/99.23; the 7 modified source files at 100 % statements/branches/functions, nothing uncovered |
| 7 | Backend coverage | — | N/A — no backend file modified |
| 8 | Backend full suite | `docs/tasks/evidence/T058/qa/backend_full.txt` | PASS — Ran 790, OK |
| 9 | Frontend full suite | `docs/tasks/evidence/T058/qa/frontend_full.txt` | PASS — 1936/1936 |
| 10 | E2E, both projects, no `BASE_URL`, `--retries=0` | `docs/tasks/evidence/T058/qa/e2e.txt` | PASS — 127 passed |
| 11 | DoD 3: i18n parity | `docs/tasks/evidence/T058/qa/dod_i18n_parity.txt` | PASS — 532/532/532, the three values interpolate `required` and `available` |
| 12 | DoD 5: manual check in dev | `docs/tasks/evidence/T058/qa/dod_manual.txt`, `dod_manual_picker_stale.png`, `dod_manual_toast.png` | PASS — 422 `{required: 5, available: 2}`; toast "Not enough stock (5 needed, 2 available)."; stock still 2; the routine is back in Today; leftovers 0 0 |
| 13 | Scope (steps 1–4) | — | PASS |
| 14 | Code review | — | PASS |

### Observations

- **Scope.** Step 1 was partly in place already: `useOfflineMutation.onError` rolls back on any non-offline error. The task adds the refetch and the coded message in `LotPickerModal`. Step 2 needed no code, as the task anticipated, and is pinned by a test. Steps 3–4 are complete. The body is kept as `errorArgs`, beyond what the step asked, so the badge can say how much is left.
- **Manual check route.** The single-unit inventory picker cannot produce this 422: a lot emptied meanwhile is deleted, so the backend answers 400 "One or more lot_ids are invalid." The run-evidence design decisions document this. The routine path used for DoD 5 is the real race (stale picker → Confirm → 422). The 400 keeps the generic picker copy. A possible small backend follow-up would map a vanished lot to `insufficient_stock` as well.
- **Codes other than `insufficient_stock`.** `sync.js` now stores any backend `code` as `errorMessage`. Today the only other code is `max_pinned_reached`, and pinning is online-only (`useToggleStockPin` is not queueable), so it never reaches the queue. A future queueable endpoint with a new code must add it to `ERROR_CODE_I18N_KEYS`, otherwise the badge shows the raw code. That is the same contract `errorToastMessage` already documents.
- **Rendering is safe.** Server values reach the UI only as i18n interpolation inside React text nodes.
- **Cleanups are sound.** `typeof window` guards: `sync.js` is only imported by page code, never by `sw.js`. `?? {}` in `discard`: `applyRollback` already defaults `args`.

### CI note (push, 2026-11-09)

The first CI run of PR #99 failed `inventory-groups.spec.js:64` ("coming back from a product returns to where you were in the list": expected > 360, received 37). The same failure appears on the `main` run after #97 (2026-11-08 22:57 UTC), so this PR did not cause it. Root cause, in the test: after scrolling to 400, `goToStockDetail` clicked the first (pinned) `hidroferol` row, which sits at y = -59. Playwright scrolled it into view (scrollY 37) before clicking, and whether the page recorded that scroll before navigating was a race. Locally the 400 survived (10/10 passes); CI recorded 37. Fixed in commit `eea8da5`: the spec clicks the copy in its group, asserts it is in the viewport and reads the offset just before clicking. The fixed spec passed 3 × 30 runs, and it still fails (restores 0) with restoration disabled in `InventoryPage.jsx`.
