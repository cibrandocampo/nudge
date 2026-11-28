# T149 — Fase 1: cierre en verde y revisión en el móvil

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 1.
Igual que T142 cerró P7: demostrar con la suite completa, como la ejecuta el
CI, que T144–T148 funcionan juntos; revisarlo en el móvil real; regenerar
capturas y documentación, y dejarlo listo para un único PR.

**Dependencies**: T144, T145, T146, T147, T148.

## Objective

Suite completa en verde tres veces seguidas, la fase vista en el teléfono en
claro, oscuro y «Muy grande», y documentación al día.

## Step 1 — Suite completa ×3

Como el CI: `--retries=0`, sin `BASE_URL`, los dos proyectos, con
`frontend-preview` reiniciado tras cualquier `npm run build` (MEMORY: dist
compartido). Sin editar `backend/` durante las ejecuciones (MEMORY:
autoreload; contar `changed, reloading` antes y después). Anotar la duración
(la pasada a11y en oscuro añade ~1.7 min).

Más el backend completo y la suite unitaria con cobertura.

## Step 2 — Móvil real

Avisar al usuario antes (las E2E reinician la base de datos y cierran su
sesión). En el teléfono (`adb reverse tcp:15173 tcp:15173`, DevTools por
`adb forward tcp:9222 localabstract:chrome_devtools_remote`):

1. Ajustes → Tema «Oscuro»: Hoy, Inventario, Producto, un modal y el escáner.
2. Tema «Sistema» con el teléfono en oscuro y en claro.
3. Tamaño «Muy grande»: Hoy, Inventario y Producto sin cortes ni scroll
   horizontal.
4. Volver a «Sistema» / «Normal».

Capturas solo del contenido de la pestaña por CDP (sin barra de estado ni
notificaciones; el nombre del perfil de la semilla se difumina si aparece).

## Step 3 — Capturas y documentación

1. `make screenshots`; revisar.
2. `README.md` / `docs/`: si mencionan el aspecto o los ajustes, añadir tema y
   tamaño del texto (`docs/configuration.md` no cambia: no hay variables nuevas).
3. Informe (`docs/plans/frontend-ux-audit-report.md`): marcar P1 y P6 como
   hechos en la tabla de planes y los hallazgos que cierran (UX-004, 005, 006
   en parte, 007, 008, 010, 011).
4. `docs/tasks/INDEX.md`: T143 como «Absorbida (T145 / fase 2)».

## DoD — Definition of Done

1. Suite E2E completa en verde 3 veces seguidas con `--retries=0`, 0 recargas del backend durante las ejecuciones.
2. Backend y unitarios (con cobertura) en verde.
3. Revisión en el móvil real hecha, con capturas y notas.
4. Capturas regeneradas; informe y documentación actualizados.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Suite ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0` (×3) | `evidence/T149/e2e_run{1,2,3}.txt`, `timing.txt` | 0 fallos cada una |
| 2 | Backend | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test 2>&1` | `evidence/T149/backend.txt` | OK |
| 3 | Unitarios | `… exec frontend npm run test:coverage 2>&1` | `evidence/T149/vitest.txt` | 0 fallos, umbrales OK |
| 4 | Móvil | capturas + notas | `evidence/T149/phone_*.png`, `phone.txt` | revisado |
| 5 | Capturas | `make screenshots` + `git status --short docs/screenshots` | `evidence/T149/screenshots.txt` | regeneradas |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/screenshots/*.png` | MODIFY |
| `README.md` y/o `docs/*.md` (si describen ajustes) | MODIFY |
| `docs/plans/frontend-ux-audit-report.md` | MODIFY |
| `docs/tasks/INDEX.md` | MODIFY |

## Execution evidence

**Date**: 2026-11-19 / 2026-11-20
**Modified files**:
- `frontend/src/components/BarcodeScannerModal.module.css` — viewfinder (`.reticle`) border `#fff` in both themes; it used `--c-surface`, which turned it dark grey on the black video in dark (found on the phone).
- `frontend/src/components/Layout.module.css` — phone `.navLabel` `line-height: 1` / active `max-height: 1em` instead of `12px`: the label clipped its descenders at «Extra large» (found on the phone). Identical at normal size (12 px).
- `e2e/screenshots.js` — `shared-dashboard` capture switches maria to English first (her seed profile is `es` and applies from sign-in since T148; the docs and landing page are English).
- `README.md` — «Easy to read» bullet (theme, text size, language, axe check).
- `docs/ARCHITECTURE.md` — `theme` / `text_size` in the data model, Settings route, i18n paragraph, new «Appearance» section.
- `docs/plans/frontend-ux-audit-report.md` — P1 and P6 marked done with the findings phase 1 closes (UX-004 rest, 005, 007, 010, 011, 008; 006 in part; 013 and 009 moved to phase 2); UX-005 note.
- `docs/tasks/INDEX.md` — T143 «Absorbida (T145 / fase 2)», T149 Completed.
- `docs/screenshots/*.png` — regenerated (14).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Full E2E (both projects, no `BASE_URL`, `--retries=0`) ×3 back to back on the final code: 269/269 each, ~8.3 min each, backend reloads 16→16 every run | `evidence/T149/e2e_run{1,2,3}.txt`, `timing.txt` | PASS |
| 1b | First ×3 pass (before the two phone fixes), also 269/269 ×3 — superseded | `evidence/T149/first_pass/` | (superseded) |
| 2 | Backend `manage.py test`: Ran 1129, OK | `evidence/T149/backend.txt` | PASS |
| 2 | Unit + coverage on the final code: 2175 passed, thresholds OK; ESLint exit 0; Prettier clean | `evidence/T149/vitest.txt` | PASS |
| 3 | Real phone (Galaxy S23+, Chrome 157): dark, System (phone dark ↔ light live), Extra large; 2 bugs found and fixed; restored System/Normal | `evidence/T149/phone.txt`, `phone_*.png`, `phone_run.mjs` | PASS |
| 4 | `make screenshots` on the final code: 14 regenerated, reviewed (shared-dashboard in English, scanner frame white) | `evidence/T149/screenshots.txt` | PASS |

`frontend-preview` was restarted after the CSS fixes and its bundle checked for both rules before the final runs.

### Design decisions

- **Scanner frame is a literal `#fff`**, like the viewport's `#000`: it sits on the camera image, not on a themed surface, so no theme token applies.
- **Nav label in relative units** rather than raising the bar height: same pixels at normal size (the visual specs and screenshots stay), and the fixed tab height (`20px + 0.7rem`) still contains the active tab at 125 % (16 + 2 + 15 = 33 ≤ 34 px). The bar redesign is phase 2.
- **Dev SW served a stale `index.html`** on the phone (old single `theme-color`). Dev-only: the production precache revisions `index.html` per build. Worked around on the device; noted in MEMORY.
