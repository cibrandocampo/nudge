# T157 — Fase 2: cierre en verde, capturas y revisión en el móvil

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 2.
Cierra la serie T150–T156 como T149 cerró la fase 1: la suite completa tres
veces seguidas, las capturas regeneradas y una pasada en el teléfono real antes
del PR.

Hallazgos que la fase debe dejar cerrados: UX-003, 006 (resto), 009, 012, 013,
014, 015 (resto), 017, 018, 032, 034, 035, 036 y 037, y T143 parte 1.

Recordatorios (memoria del proyecto):
- Suite completa **sin `BASE_URL`**; `--profile preview restart
  frontend-preview` tras cualquier `npm run build` en el contenedor de dev.
- Comparar `grep -c "changed, reloading"` de los logs del backend antes y
  después de cada pasada; nadie editando `backend/` durante las pasadas.
- Teléfono: desregistrar el SW de dev y borrar la caché precacheada antes de
  probar sobre el servidor de dev (T149); runner en
  `docs/tasks/evidence/T149/phone_run.mjs`.

**Dependencies**: T150, T151, T152, T153, T154, T155, T156, T158.

## Objective

Fase 2 integrada y verificada: suite unitaria y E2E en verde tres veces,
capturas de la documentación al día, cada hallazgo de la lista comprobado en
el móvil (o justificada su comprobación en escritorio) y el informe de la
auditoría actualizado con su estado.

## Step 1 — Suite completa ×3

Pila con `--profile preview` (reiniciada tras cualquier build), semilla recién
aplicada. Tres pasadas seguidas, `--retries=0`, los dos proyectos. Cualquier
fallo se diagnostica según `test-discipline` antes de repetir.

## Step 2 — Capturas

`make screenshots` y revisar `git status --short docs/screenshots`: los cambios
deben corresponder a la fase (botones, barra, cabeceras, modo edición, avisos,
vacíos, nombres). Cualquier otro cambio es un error.

## Step 3 — Móvil real

Partir de la lista acumulada `docs/tasks/PHONE_QA_PENDING.md` (cada tarea de la
fase añade sus puntos) y completarla con esta tabla. Pasada en Android (PWA
instalada y navegador), claro y oscuro, Normal y Extra
grande:

| Hallazgo | Qué comprobar |
|----------|---------------|
| UX-012 | Barra con cuatro etiquetas legibles; contenido por detrás |
| UX-018 / 034 | «Consumir 1» y «Editar» al alcance del pulgar; «Más» se abre y cierra con atrás |
| UX-036 | Sin papeleras en reposo; modo «Editar» en lotes y contactos |
| UX-017 | Subir/Bajar categorías con el dedo |
| UX-009 | Un aviso a la vez; × de instalar no vuelve tras reabrir |
| UX-014 / 015 | Ningún control difícil de acertar |
| UX-013 / 035 / 037 | Nombres en dos líneas, vacíos con acción, cámara sin emojis |

Capturas por fila en la evidencia.

## Step 4 — Documentación

- `docs/plans/frontend-ux-audit-report.md`: marcar los hallazgos cerrados con
  la tarea que los cerró.
- `docs/plans/ux-audit-roadmap.md`: fase 2 hecha; decisiones tomadas en las
  tareas (forma del «+», arrastre en Categorías, «pendientes» en la franja).

## DoD — Definition of Done

1. Suite unitaria con cobertura y umbrales en verde.
2. Suite E2E completa (dev + preview, a11y incluido) en verde tres veces seguidas sin `--retries`, sin recargas del backend.
3. Capturas regeneradas; solo cambian por la fase.
4. Tabla del Step 3 con captura por fila del móvil real.
5. Informe y roadmap actualizados.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t157 2>&1` | `evidence/T157/unit.txt` | umbrales |
| 2 | E2E ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` (×3) | `evidence/T157/e2e_run{1,2,3}.txt` | 0 failed |
| 3 | Recargas | `grep -c "changed, reloading"` antes y después | `evidence/T157/backend_reloads.txt` | igual |
| 4 | Capturas | `make screenshots` + `git status --short docs/screenshots` | `evidence/T157/screenshots.txt` | revisadas |
| 5 | Móvil | runner CDP del teléfono | `evidence/T157/phone/*.png` | tabla completa |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/screenshots/*.png` | MODIFY |
| `docs/plans/frontend-ux-audit-report.md` | MODIFY |
| `docs/plans/ux-audit-roadmap.md` | MODIFY |
| Lo que el diagnóstico de un fallo justifique | MODIFY |

## Execution evidence

**Date**: 2026-11-23
**Modified files**: no code. `docs/plans/frontend-ux-audit-report.md`, `docs/plans/ux-audit-roadmap.md`, `docs/tasks/PHONE_QA_PENDING.md`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Unit suite (2327) with thresholds | `evidence/T157/unit.txt` | PASS |
| 2 | Full E2E ×3: 302 passed each, no retries | `evidence/T157/e2e_run{1,2,3}.txt` | PASS |
| 3 | No backend reloads | `evidence/T157/backend_reloads.txt` | PASS |
| 4 | Screenshots regenerated; only relative dates differ, restored | `evidence/T157/screenshots.txt` | PASS |
| 5 | Real phone, installed app | `evidence/T157/phone_run.txt`, `phone/*.png` | PARTIAL: see below |
| 6 | Report and roadmap updated | `docs/plans/` | PASS |

### Not fully met

- DoD 4: the pass ran in the installed app only. UX-014/015 by feel, vibration, TalkBack and landscape need a person with the phone and stay in `PHONE_QA_PENDING.md`.
- The offline notice was not re-triggered in this pass; it was seen alone on the real phone during the offline-loop fix.
- Android back with «More» open leaves the screen: moved to phase 3.
