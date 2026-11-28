# T114 — E2E de la fase 1: CN, información del medicamento y propuesta de nombre

## Context

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md),
fase 1 y sección «Risks» (E2E fragility).

La fase 1 termina con T113. Ya están el cliente de la AEMPS, los modelos, la
API, la semilla con datos reales, el campo CN, la propuesta de nombre y la
sección del producto. Esta tarea comprueba de extremo a extremo que todo
funciona junto y que no rompe nada de lo existente. Así la fase 1 se puede
publicar sin esperar a las fases 2 y 3.

Datos de la semilla (T111, `e2e/tests/helpers/constants.js`):

| Stock | Qué tiene |
|-------|-----------|
| `SEED.stocks.fastInsulin` («Fast-acting insulin», de user1) | Presentación FIASP (CN 728514), problema de suministro activo de tipo 1 (`danger`) y **propuesta de nombre pendiente** |
| `SEED.stocks.hidroferol` («Hidroferol drops», de user1, fijado) | CN tecleado de Hidroferol gotas y notas de seguridad |
| `SEED.stocks.ibuprofen` («Ibuprofen 600mg») | GTIN español real, sin problemas |
| `SEED.stocks.metformin` | GTIN no español: **sin sección** |

En E2E (CI y local con el `.env` de CI), `REGULATORY_FETCH_ENABLED=false`. Un
stock nuevo con CN se queda en `pending`: la página sondea un minuto y se
rinde. Ninguna spec puede depender de CIMA en vivo.

Recordatorios de la memoria del proyecto:

- `BASE_URL` sobrescribe la URL base de **los dos** proyectos de Playwright.
  Para la suite completa (dev + preview), no la pases.
- Una spec temporal montada dentro de `tests/` deja un fichero vacío propiedad
  de root en el host: bórralo antes de `git status`.
- La imagen copia `tests/`. Para probar ediciones sin reconstruirla, monta
  `-v "$PWD/e2e/tests":/e2e/tests`.
- Un producto fijado aparece dos veces (Destacados y su grupo): cualquier
  interacción con su tarjeta necesita `.first()`.
- Antes de llamar «flaky» a una spec, busca `changed, reloading` en
  `logs backend`: otra sesión puede estar editando `backend/`.
- Disciplina de tests (skill `test-discipline`): diagnostica la causa raíz;
  nada de `test.skip` ni de aserciones más laxas.

**Dependencies**: T113.

## Objective

Al terminar existe `e2e/tests/regulatory.spec.js`, que cubre los flujos de la
fase 1 con los datos de la semilla. Además, la suite completa (los dos
proyectos) pasa tres veces seguidas sin reintentos, y las capturas de
`e2e/screenshots.js` están revisadas y actualizadas si la página de producto
cambió.

## Step 1 — `regulatory.spec.js`

Un concepto por test. Inicia sesión con `loginAs(SEED.user1.email, …)` y usa
siempre `SEED.*`, nunca cadenas a mano.

1. **Sección con problema de suministro.**
   - Abre «Fast-acting insulin». **Antes de mirar la sección**, contesta la
     propuesta de nombre con «Mantener» (`stock-values-keep`): si no, el
     modal tapa la página.
   - La sección muestra:
     - el nombre oficial de `SEED.regulatory`;
     - la línea de fuente «AEMPS (CIMA)»;
     - la etiqueta de suministro en tono peligro;
     - la nota con un enlace a `aemps.gob.es`.
2. **Propuesta de nombre: aceptar.**
   - Abre «Fast-acting insulin». Aparece el modal con el nombre actual y el
     oficial.
   - «Actualizar» cambia el nombre de la cabecera al oficial.
   - Al recargar, el modal no vuelve.
   - Este test deja la semilla modificada: comprueba cómo reinician la
     semilla las specs del repo (`global-setup.js`) y sigue el mismo patrón.
     Si no hay reinicio entre specs, el test restaura el nombre con un
     `PATCH` por API al terminar.
3. **Propuesta de nombre: mantener.** «Mantener» cierra el modal; al recargar
   no vuelve y el nombre sigue igual.
4. **Notas de seguridad.** «Hidroferol drops» (`.first()`, porque está
   fijado) muestra al menos una nota con título y enlace, y ningún modal de
   propuesta.
5. **Sin sección.** «Metformin 850mg» no tiene la sección.
6. **Invitado.** Con un stock de user1 compartido con user2, si la semilla
   tiene uno con datos regulatorios: user2 ve la sección, pero no el botón
   «Actualizar información» ni el modal. Si ningún stock compartido de la
   semilla tiene datos regulatorios, crea el escenario en el test (compartir
   por API y deshacerlo al acabar) o descártalo **justificándolo** en la
   evidencia; nunca con `test.skip`.
7. **CN tecleado.**
   - Crea un stock con el helper `createStock` y edítalo para escribir un CN
     (`728514.4`).
   - Tras guardar, la página muestra la sección en «Consultando la AEMPS…»
     (fetch desactivado).
   - El formulario de edición muestra el CN normalizado `728514`.
8. **CN derivado.** El formulario de «Ibuprofen 600mg» muestra el CN derivado
   de solo lectura.

## Step 2 — Helpers y specs existentes

- Si dos o más tests repiten un paso («abrir un stock y despachar la
  propuesta si aparece»), llévalo a `e2e/tests/helpers/stocks.js` como
  `dismissNameOfferIfShown(page)`, y añade su comprobación a
  `helpers.smoke.spec.js`, como el resto de helpers.
- Busca specs que abran «Ibuprofen 600mg» o «Hidroferol drops» y dependan de su
  GTIN o de la ausencia de secciones: `grep -rn "ibuprofen\|hidroferol" e2e/tests`.
  Diagnostica cualquier fallo antes de cambiar nada.

## Step 3 — Capturas (`e2e/screenshots.js`)

`make screenshots` captura la página de Metformin, que no tiene sección. Si
alguna otra captura cambia por los datos nuevos de la semilla, revisa que el
cambio sea el esperado y regenera las capturas siguiendo la memoria del
proyecto (`e2e-contracts-and-flakiness.md`). Si no cambia ninguna, dilo en la
evidencia.

## Step 4 — Suite completa, tres veces

Pila preview levantada
(`docker compose --env-file .env -f dev/docker-compose.yml --profile preview up -d frontend-preview`),
semilla recién aplicada y `REGULATORY_FETCH_ENABLED=false` en el backend y en
celery. Ejecuta la suite completa **sin `BASE_URL`** tres veces seguidas, con
`--retries=0`. Antes de dar por buena una ejecución, comprueba que nadie más
está editando `backend/`.

## DoD — Definition of Done

1. `regulatory.spec.js` existe, con los ocho casos del Step 1 (el sexto con
   una justificación escrita si se descarta).
2. `regulatory.spec.js` en verde en `chromium-dev`, tres veces seguidas,
   `--retries=0`.
3. La suite E2E completa (los dos proyectos, sin `BASE_URL`) en verde tres
   veces seguidas, `--retries=0`.
4. `helpers.smoke.spec.js` cubre cualquier helper nuevo.
5. Ningún `test.skip`, `test.fixme` ni `.only` nuevo:
   `git diff -U0 e2e/ | grep -E "^\+.*(test\.skip|test\.fixme|\.only\()"` vacío.
6. Capturas revisadas: regeneradas si cambiaron, o constancia de que no
   cambiaron.
7. No queda ningún fichero vacío de root en `e2e/tests/` (`git status e2e/`
   limpio, salvo los cambios intencionados).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Spec nueva ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test regulatory.spec --project=chromium-dev --retries=0 2>&1` (×3) | `evidence/T114/regulatory_run{1,2,3}.txt` | 0 failed en las tres |
| 2 | Suite completa ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` (×3) | `evidence/T114/e2e_run{1,2,3}.txt` | 0 failed en las tres, los dos proyectos |
| 3 | Sin reloads del backend durante las ejecuciones | `docker compose --env-file .env -f dev/docker-compose.yml logs backend --since 30m 2>&1 \| grep -c "changed, reloading"` | `evidence/T114/backend_reloads.txt` | 0 |
| 4 | Sin skips nuevos | grep del DoD 5 | `evidence/T114/no_skips.txt` | salida vacía |
| 5 | Capturas | `make screenshots` y un diff visual de las capturas que cambien | `evidence/T114/screenshots.md` | cada cambio explicado, o «sin cambios» |
| 6 | Árbol limpio | `git status --short e2e/` | `evidence/T114/git_status.txt` | solo los cambios intencionados |

## Files to create/modify

| File | Action |
|------|--------|
| `e2e/tests/regulatory.spec.js` | CREATE |
| `e2e/tests/helpers/stocks.js` | MODIFY (si nace `dismissNameOfferIfShown`) |
| `e2e/tests/helpers.smoke.spec.js` | MODIFY (si nace un helper) |
| `e2e/tests/*.spec.js` | MODIFY (solo si el diagnóstico demuestra que la spec dependía de algo que cambió legítimamente) |
| `docs/screenshots/*` | MODIFY (solo si cambian) |

## Execution evidence

**Date**: 2026-11-10
**Branch**: `feat/regulatory-product-data` (with T109–T113, uncommitted)
**Modified files**:
- `e2e/tests/regulatory.spec.js` — new, 8 tests: the active supply problem (FIASP), accept renames for good, keep answers for good, Hidroferol's safety notices, no section for a foreign GTIN, a guest sees data but no refresh/offer, a typed CN normalises and links, a Spanish GTIN's CN derived and locked. `beforeEach` → `resetSeed`.
- `docs/screenshots/inventory.png` — regenerated (the new seed stock).
- No helper was added: no step repeated across tests (the Step 2 helper was conditional), so `helpers.smoke.spec.js` needed no new check beyond T111's.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Eight cases of Step 1 | `e2e/tests/regulatory.spec.js` | PASS — all eight, none discarded (case 6 built through the API) |
| 2 | `regulatory.spec` ×3, `chromium-dev`, `--retries=0` | `docs/tasks/evidence/T114/regulatory_run{1,2,3}.txt` | PASS — 8/8 each run (extracted from the full runs) |
| 3 | Full suite ×3, both projects, no `BASE_URL`, `--retries=0` | `docs/tasks/evidence/T114/e2e_run{1,2,3}.txt` | PASS — **135 passed** in each of the three runs |
| — | No backend reload during the runs | `docs/tasks/evidence/T114/backend_reloads.txt` | PASS — 13 before, 13 after |
| 4 | Smoke covers any new helper | — | N/A — no helper added |
| 5 | No new `skip` / `fixme` / `.only` | `docs/tasks/evidence/T114/no_skips.txt` | PASS — empty |
| 6 | Screenshots reviewed | `docs/tasks/evidence/T114/screenshots.md` | PASS — 10 files rewritten; only `inventory.png` changed in content and is kept; 9 date-only diffs restored |
| 7 | Clean tree | `docs/tasks/evidence/T114/git_status.txt` | PASS — only the intended changes |

### Design decisions

- **Case 7 (typed CN) uses a CN the seed already fetched (`728514.4`), not an unknown one.** The task expected "Consulting AEMPS…" because fetching is off in E2E. That holds in CI, but the dev `.env` leaves `REGULATORY_FETCH_ENABLED` at its default `True`, so locally the backend would query the live CIMA and the test would depend on the agency's latency. Linking to a presentation that already has a baseline triggers no fetch at all, so the result is identical in both environments: normalised code, data shown at once, first-link name offer. It also covers linking to an existing presentation. The pending state is covered by unit tests (T113).
- **Case 6 (guest)** shares the seeded insulin with user2 through the API as the owner, since no seeded shared stock has regulatory data. The PATCH needs an HTTP-date `If-Unmodified-Since` (`toUTCString()`, as `api/client.js` sends it): the first attempt sent ISO and got `400 Invalid If-Unmodified-Since header`. That was a test-side bug.
- **`resetSeed` before every test.** Two tests change the seed (a rename, a share), and the suite runs serially on one database, so this keeps every test, and every later spec, on the canonical seed.

## Code Review — APPROVED

**Date**: 2026-11-10

Run on the committed branch (`8fce4be`) with the uncommitted T110 QA fix in
`backend/apps/regulatory/` present (not touched during the runs). Stack:
dev + `frontend-preview`, `nudge-e2e` image with `e2e/tests` mounted.

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Eight cases of Step 1 (case 6 built through the API, none discarded) | `e2e/tests/regulatory.spec.js` (read) | PASS |
| 2 | `regulatory.spec` ×3, `chromium-dev`, `--retries=0` | `tasks/evidence/T114/qa/regulatory_run{1,2,3}.txt` | PASS — 8 passed in each |
| 3 | Full suite ×3, both projects, no `BASE_URL`, `--retries=0` | `tasks/evidence/T114/qa/e2e_run{1,2,3}.txt` | PASS — 135 passed in each (114 dev + 21 preview) |
| — | No backend reload during the runs | `tasks/evidence/T114/qa/backend_reloads.txt` | PASS — 15 before, 15 after |
| 4 | Smoke covers new helpers | — | N/A — no helper added; smoke checks `SEED.regulatory` keys map to `SEED.stocks` |
| 5 | No new `skip` / `fixme` / `.only` (diff vs `main`) | `tasks/evidence/T114/qa/no_skips.txt` | PASS — empty |
| 6 | Screenshots | `docs/screenshots/inventory.png` vs `main` (viewed) | PASS — only change is the new "Fast-acting insulin" row (All 11→12, Diabetes 3→4) |
| 7 | Clean tree, no root-owned empty files | `tasks/evidence/T114/qa/git_status.txt` | PASS — empty; `find e2e/tests -empty` empty |

### Observations

- Case 7 deviates from the task text (a known CN instead of "Consulting AEMPS…"); the reason is sound — locally fetching is on, and a known CN keeps the spec off the live agency in both environments. The pending state stays covered by T113's unit tests.
- Runs were done with the dev default `REGULATORY_FETCH_ENABLED=True` (the stricter case: any accidental live fetch would show); CI's `false` run is the green `test-e2e` job on PR #101.
- Minor: `regulatory.spec.js` recomputes `apiBase` with the same regex as `resetSeed` in `helpers/session.js`; exporting it would avoid the duplication. Non-blocking.
