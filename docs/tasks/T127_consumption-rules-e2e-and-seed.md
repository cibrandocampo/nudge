# T127 — Fase 1 de punta a punta: semilla y E2E de las reglas de consumo

## Context

Plan: [docs/plans/consume-stock-rules-and-swipe.md](../plans/consume-stock-rules-and-swipe.md),
fase 1, «Implementation order» paso 3.

T124–T126 cambiaron qué unidades se consumen: nunca caducadas, la caja
empezada primero dentro de un lote, el selector solo con más de un lote
consumible y sin paso de caja. Las specs E2E y la semilla
(`backend/apps/core/management/commands/seed.py`) se escribieron con las
reglas anteriores:

- la semilla tiene un stock con un lote caducado («Glucose monitor sensors»,
  solo caducado) y uno con varias cajas con número de serie (Metformin,
  lotes `MET-A`/`MET-B`/`MET-C`), pero **no** un stock mixto (caducado +
  vigente) ni un lote con una caja empezada y otra llena;
- `e2e/tests/stock-expiry.spec.js`, `offline-read.spec.js`,
  `offline-mutations.spec.js`, `routine-completion.spec.js` y
  `helpers/stocks.js` consumen o abren el selector;
- cualquier spec que recorriera el paso de caja deja de tener ese paso.

Recordatorios de la memoria del proyecto:
- `SEED.*` en `e2e/tests/helpers/constants.js` es la única fuente de nombres.
  Un cambio de semilla mueve los recuentos (banner, «Atención», productos
  fijados): ajusta las constantes, no las specs una a una.
- Para la suite completa (dev + preview) **no** pases `BASE_URL`; reinicia
  `frontend-preview` tras cualquier build en el contenedor de dev.
- Comprueba `changed, reloading` en los logs del backend antes y después.
- Disciplina de tests: diagnostica la causa raíz; nada de `test.skip` ni
  aserciones más laxas.

**Dependencies**: T126.

## Objective

Al terminar, la semilla tiene un **stock mixto** (un lote caducado y uno
vigente) y **un lote con una caja empezada y otra llena**; hay una spec que
demuestra de punta a punta las tres reglas; las specs existentes pasan con las
reglas nuevas; y la suite completa pasa tres veces seguidas sin reintentos.

## Step 1 — Semilla

- Añade a un stock existente que tenga rutina (o a uno nuevo de user1, si así
  se perturba menos el resto) un **lote caducado** junto a uno vigente, de modo
  que hoy una confirmación consumiría el caducado.
- Deja un lote con **dos cajas con número de serie**, una con menos unidades
  que la otra (la «empezada»).
- Refleja los nombres en `SEED.*` (`constants.js`) y comprueba el impacto en
  recuentos (banner de alertas, «Atención»).
- `SeedRegulatoryDataTests` y el resto de tests de la semilla en verde.

## Step 2 — `e2e/tests/consumption-rules.spec.js`

Un concepto por test, con `resetSeed` antes de cada uno si modifican la semilla:

1. **Nunca caducado**: consumir 1 unidad del stock mixto (desde la rutina o
   desde la página de producto) descuenta el lote vigente; el caducado sigue
   igual en la lista de lotes.
2. **Caja empezada primero**: consumir 1 unidad del lote con dos cajas descuenta
   la que tenía menos unidades.
3. **Sin selector cuando no hay elección**: confirmar una rutina cuyo stock tiene
   un solo lote consumible registra sin abrir el selector.
4. **Selector solo de lotes**: con dos lotes consumibles se abre el selector y no
   hay ningún paso de caja.

## Step 3 — Specs existentes

Ejecuta las specs que consumen o abren el selector y diagnostica cada fallo:
solo se ajustan si dependían de la regla que cambió (paso de caja, consumir un
caducado, selector con un solo lote), y cada ajuste se explica en la evidencia.

## Step 4 — Suite completa ×3

Pila con `--profile preview` (reiniciada tras cualquier build), semilla recién
aplicada, sin nadie editando `backend/`. Suite completa **sin `BASE_URL`**,
tres veces seguidas, `--retries=0`.

## DoD — Definition of Done

1. Tests de la semilla en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.core apps.regulatory`
2. `consumption-rules.spec.js` existe con los cuatro casos y pasa en
   `chromium-dev` tres veces seguidas, `--retries=0`.
3. Suite E2E completa (dev + preview) en verde tres veces seguidas, sin
   recargas del backend durante las ejecuciones.
4. Ningún `test.skip`, `test.fixme` ni `.only` nuevo:
   `git diff -U0 e2e/ | grep -E "^\+.*(test\.skip|test\.fixme|\.only\()"` vacío.
5. `git status e2e/` solo con los cambios intencionados.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests de la semilla | Comando del DoD 1 `2>&1 \| grep -E "^Ran \|^OK\|^FAILED"` | `evidence/T127/seed_tests.txt` | OK |
| 2 | Spec nueva ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test consumption-rules.spec --project=chromium-dev --retries=0 2>&1` (×3) | `evidence/T127/spec_run{1,2,3}.txt` | 0 failed |
| 3 | Suite ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` (×3) | `evidence/T127/e2e_run{1,2,3}.txt` | 0 failed, los dos proyectos |
| 4 | Sin recargas | `grep -c "changed, reloading"` en los logs del backend antes y después | `evidence/T127/backend_reloads.txt` | el mismo número |
| 5 | Sin skips y árbol limpio | grep del DoD 4 y `git status --short e2e/` | `evidence/T127/no_skips_git.txt` | vacío / solo lo intencionado |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/core/management/commands/seed.py` | MODIFY |
| `e2e/tests/helpers/constants.js` | MODIFY |
| `e2e/tests/consumption-rules.spec.js` | CREATE |
| `e2e/tests/*.spec.js`, `e2e/tests/helpers/*.js` | MODIFY (solo si el diagnóstico lo justifica) |
| Tests de la semilla (`backend/apps/regulatory/tests.py`, `backend/apps/core/tests.py`) | MODIFY (si los recuentos cambian) |

## Execution evidence

**Date**: 2026-11-20
**Modified files**:
- `backend/apps/core/management/commands/seed.py` — Glucose monitor sensors becomes the MIXED stock: SEN-OLD (expired, qty 1, kept by `bulk_create`) plus a new valid SEN-NEW (qty 2, +120 days); it backs `Replace glucose sensor`. Paracetamol's PCT-2028 becomes two serialised boxes of one lot: a full one created first (P7K2Q9M4XA, 20) and a newer opened one (P7K2Q9M5XB, 8). Docstring updated.
- `backend/apps/core/tests.py` — `test_seed_has_a_mixed_stock_with_one_consumable_lot`, `test_seed_has_an_opened_box_next_to_a_full_one`; total lots 23 → 25; `test_glucose_sensors_is_expiry_reached` reads SEN-OLD by lot number (the stock no longer has a single lot).
- `e2e/tests/helpers/constants.js` — `SEED.lots.GLUCOSE_SENSOR_VALID`, `PARACETAMOL_FULL_BOX`, `PARACETAMOL_OPENED_BOX`, `METFORMIN_LOTS`; Glucose sensors moved out of the «single-lot stocks» comment.
- `e2e/tests/consumption-rules.spec.js` (new) — four tests, `resetSeed` before each: an expired lot is never consumed (routine on the mixed stock → SEN-NEW 2→1, SEN-OLD stays 1, read from the API); the opened box goes before the full one (product page → opened box 8→7, full box 20); a routine with one consumable lot logs without the picker (log POST has no `lot_selections`, no dialog); the picker asks the lot, never the box (Metformin: one radio per lot MET-A/B/C, one confirmation closes it, the selection is a MET-A row).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Seed tests (`apps.core apps.regulatory`) | `docs/tasks/evidence/T127/seed_tests.txt` | PASS — 314 tests OK |
| 2 | New spec ×3, chromium-dev, `--retries=0` | `docs/tasks/evidence/T127/spec_run{1,2,3}.txt` | PASS — 4/4 each |
| 3 | Full suite ×3 (dev + preview, no `BASE_URL`, `--retries=0`) | `docs/tasks/evidence/T127/e2e_run{1,2,3}.txt` | PASS — 273 passed each, 0 failed/flaky |
| 4 | No backend reloads during the runs | `docs/tasks/evidence/T127/backend_reloads.txt` | PASS — 27 before, 27 after |
| 5 | No new skips; `git status e2e/` only intended | `docs/tasks/evidence/T127/no_skips_git.txt` | PASS — grep empty; `constants.js` + the new spec |

### Design decisions

- **The mixed stock is Glucose monitor sensors**, not a new stock: it already had the expired lot and a routine, so one added lot covers rules 1 and 3 without a new routine card or inventory row. Its story still reads (the old sensor kept, a new box bought). Visible effect: `Replace glucose sensor` is no longer «Out of stock» on Today — screenshots get regenerated in T131.
- **The opened box is the newer one** on purpose: under the old order (`created_at`) the full box would be consumed, so the test fails against the previous rules.
- **Rule 4 runs on the product page with Metformin**, whose MET-A holds three serialised boxes — the only seed lot where the old box step existed. Hidroferol (the routine with several lots) has no serials, so it could not show the step is gone. «Two lots open the picker from a routine» stays covered by `routine-completion.spec` and T126's unit tests.
- **No existing spec needed changes**: none walked the box step, consumed an expired lot or expected the picker with a single lot. The full suite passed unchanged three times.
