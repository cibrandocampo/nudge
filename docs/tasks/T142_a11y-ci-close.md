# T142 — Accesibilidad en CI: cierre, bloqueante en verde

## Context

Plan: [docs/plans/a11y-ci.md](../plans/a11y-ci.md), «Implementation order», paso 5.

Con T139–T141 hechos el spec axe de T138 debe quedar en verde. Esta tarea lo
demuestra con la suite completa (como la ejecuta el CI), mide el coste de
tiempo, regenera las capturas de la documentación (los colores cambian) y deja
todo listo para un único PR, de modo que `main` nunca tenga el CI en rojo.

**Dependencies**: T139, T140, T141.

## Objective

Suite E2E completa (`chromium-dev` + `chromium-preview`, incluido
`a11y.spec.js`) en verde tres veces seguidas sin reintentos, con el tiempo
adicional medido y la documentación al día.

## Step 1 — Suite completa ×3

Ejecutar la suite como el CI (`--retries=0`, sin `BASE_URL` para que cada
proyecto use su puerto; el perfil `preview` levantado con `frontend-preview`
reconstruido). Tres ejecuciones seguidas, sin editar `backend/` durante ellas
(MEMORY: autoreload).

## Step 2 — Coste

Medir la duración de `a11y.spec.js` aislado y de la suite completa antes/después
(la referencia de CI es ~8–9 min). Si supera ~4 min el spec, proponer en la
evidencia cómo repartirlo (por ancho o por área), sin aplicarlo.

## Step 3 — Capturas y documentación

1. `make screenshots`; revisar que las capturas reflejan la paleta (grises más
   oscuros, amarillo del logo en franjas, textos de aviso en amarillo oscuro).
2. `README.md` / `docs/`: si describen la suite E2E o el CI, añadir el spec de
   accesibilidad y cómo leer su fallo.
3. Informe de la auditoría (`docs/plans/frontend-ux-audit-report.md`): marcar
   P7 como hecho y los hallazgos que cierra (UX-001, 002, 003, 004, 015, 017,
   025, 030 en lo que axe mide).

## DoD — Definition of Done

1. Suite E2E completa en verde 3 veces seguidas con `--retries=0` (82 tests a11y incluidos).
2. Suite unitaria del frontend en verde y backend sin cambios (`git diff --stat main -- backend/` vacío).
3. Duración de `a11y.spec.js` y de la suite medidas y anotadas.
4. `docs/screenshots/*.png` regeneradas.
5. Informe de la auditoría actualizado (P7 hecho).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Suite ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me nudge-e2e npx playwright test --retries=0` (×3) | `evidence/T142/e2e_run{1,2,3}.txt` | 0 fallos cada una |
| 2 | Unitarios | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `evidence/T142/vitest.txt` | 0 fallos |
| 3 | Tiempo | duraciones del spec y la suite | `evidence/T142/timing.txt` | anotadas |
| 4 | Capturas | `make screenshots 2>&1` + `git status --short docs/screenshots` | `evidence/T142/screenshots.txt` | regeneradas |
| 5 | Backend intacto | `git diff --stat main -- backend/` | `evidence/T142/backend.txt` | vacío |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/screenshots/*.png` | MODIFY |
| `README.md` y/o `docs/*.md` (si describen la E2E) | MODIFY |
| `docs/plans/frontend-ux-audit-report.md` | MODIFY |

## Execution evidence

**Date**: 2026-11-19
**Branch**: `feat/a11y-ci`
**Modified files**:
- `docs/development.md` — the E2E section said "not wired into CI" (it has run on every PR to `main` since #94); now also documents the accessibility gate and where new screens get a scene.
- `docs/plans/frontend-ux-audit-report.md` — P7 marked done, with the findings it closes fully or in part.
- `docs/screenshots/*.png` — regenerated (14): palette U, plain routine time, reason line, grey consume button, group cards.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Full E2E ×3, `--retries=0`, both projects (82 a11y included) | `docs/tasks/evidence/T142/e2e_run1.txt`, `e2e_run2.txt`, `e2e_run3.txt` | PASS (219/219 each; 0 backend autoreloads during the runs) |
| 2 | Unit suite; backend untouched | `docs/tasks/evidence/T142/vitest.txt`, `backend.txt` | PASS (2144; `git diff origin/main -- backend/` empty) |
| 3 | Timing | `docs/tasks/evidence/T142/timing.txt`, `timing_runs.txt` | ~385 s per full run; the a11y spec ~3.5 min — under the 4 min split threshold |
| 4 | Screenshots regenerated | `docs/tasks/evidence/T142/screenshots.txt` | PASS (14 updated, reviewed) |
| 5 | Audit report updated | `docs/plans/frontend-ux-audit-report.md` (P7 row) | PASS |
| 6 | Real phone check (extra) | `docs/tasks/evidence/T142/phone_today_inventory.png`, `phone_check_geometry.txt` | Galaxy S23+: palette, strips, reasons, group cards as designed; ✓ at rest x 24–68 inside the card (24–391), focused x 20–64 with the card moved to 64 |

### Design decisions

- **No split of the a11y spec**: ~3.5 min alone, under the threshold the task set; the full local run takes ~6.4 min for 219 tests.
- **Findings P7 does not close** are recorded in the report row and in T143 (keyboard reordering, warning shape) rather than stretched into this series.
- **Phone check**: the phone had lost `adb reverse` (cable reconnected), which showed as a blank page with `ERR_CONNECTION_REFUSED`; restored, then checked through DevTools reads only (no system UI captured).
