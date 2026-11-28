# T214 — Fase 3: cierre en verde, capturas y móvil

## Context

Plan: [docs/plans/ux-phase-3-modals-back-keyboard.md](../plans/ux-phase-3-modals-back-keyboard.md).
Cierra la fase 3 del roadmap (`ux-audit-roadmap.md`): UX-015 (cierre de modales),
019, 023, 026, 027, 031 y 038.

**Dependencies**: T210, T211, T213.

## Objective

La fase queda verificada en conjunto, con accesibilidad, 320 px, capturas, móvil real
y el informe de auditoría actualizado.

## Step 1 — Comprobar cada hallazgo

Para cada UX-0xx de la fase, reproducir el caso original del informe
(`frontend-ux-audit-report.md`) y anotar la prueba: spec, test o captura.

## Step 2 — Accesibilidad y 320 px

- Añadir a `e2e/tests/a11y/scenes.js` los estados nuevos: errores con foco, cambiar
  contraseña con etiquetas, formularios con `FormActions`.
- Ejecutar el barrido `sh docs/tasks/evidence/T158/run.sh` (reinicia la semilla) y
  revisar las hojas de contacto a 320 px con «Extra grande», en claro y oscuro.

## Step 3 — Capturas

Regenerar con `make screenshots` y revisar `git status e2e/ docs/screenshots/`: solo
cambios intencionados. Los contextos son táctiles: comprobar que `e2e/screenshots.js`
no dependía de un `autoFocus`.

## Step 4 — Móvil real

Recorrer en `PHONE_QA_PENDING.md` los puntos de T210 y T211 y añadir: botones en el
orden nuevo, foco en el error con teclado, ningún teclado al entrar a un formulario,
etiquetas de cambiar contraseña, y TalkBack en un modal (anuncio, foco, cierre).
Capturas en `docs/tasks/evidence/T214/phone/`. Sin teléfono, los puntos quedan
pendientes en la lista y se indica en el cierre.

## Step 5 — Documentación

- Añadir «Estado tras la fase 3» a `frontend-ux-audit-report.md`, con la misma tabla
  que la fase 2 (hallazgo, cerrado en, comprobación en el móvil real).
- Actualizar `frontend-patterns` con los patrones nuevos: `useOverlay`, `ModalFrame`
  (`showClose`, `dirty`), `FormActions`, helper de campo inválido y `shouldAutoFocus`.
  Corregir ahí la regla antigua de modales («sin Cancelar, solo ✕»).
- Marcar T207–T214 en `INDEX.md`.

## DoD — Definition of Done

1. Cada hallazgo de la fase tiene una prueba citada en `findings.md`.
2. La suite unitaria cumple los umbrales.
3. La suite E2E completa, con accesibilidad, pasa 3 veces seguidas sin `--retries`.
4. `grep -n "Estado tras la fase 3" docs/plans/frontend-ux-audit-report.md` lo encuentra.
5. `grep -n "useOverlay" .claude/skills/frontend-patterns/SKILL.md` lo encuentra.
6. `PHONE_QA_PENDING.md` refleja lo probado y lo que siga pendiente.

## Evidence to produce

Guardar en `docs/tasks/evidence/T214/`.

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Hallazgos | Revisión del Step 1 | `findings.md` | Una prueba por hallazgo |
| 2 | Suite con cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npm run test:coverage` | `unit_coverage.txt` | 0 fallos, umbrales OK |
| 3 | E2E completo ×3 | `for i in 1 2 3; do docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0; done` | `e2e_x3.txt` | 3 ejecuciones con 0 fallos |
| 4 | Barrido 320 px | `sh docs/tasks/evidence/T158/run.sh` | `sweep/` | Sin desbordes ni recortes |
| 5 | Móvil real | Pasos del Step 4 | `phone/` | Capturas, o puntos pendientes anotados |

## Files to create/modify

| File | Action |
|------|--------|
| `e2e/tests/a11y/scenes.js` | MODIFY |
| `docs/screenshots/**` | MODIFY (regeneradas) |
| `docs/plans/frontend-ux-audit-report.md` | MODIFY |
| `.claude/skills/frontend-patterns/SKILL.md` | MODIFY |
| `docs/tasks/PHONE_QA_PENDING.md` | MODIFY |
| `docs/tasks/INDEX.md` | MODIFY |

## Execution evidence

**Date**: 2026-11-23
**Branch**: `feat/ux-phase3-forms`

**Modified files**:
- `e2e/tests/a11y/scenes.js` — `stock-form__invalid`, `settings__change-password-error`
- `docs/screenshots/*.png` — regenerated
- `.claude/skills/frontend-patterns/SKILL.md` — overlays, `ModalFrame`, `FormActions`, invalid focus, autofocus; old modal rule replaced
- `docs/plans/frontend-ux-audit-report.md`, `docs/tasks/PHONE_QA_PENDING.md`, `docs/tasks/INDEX.md`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | One proof per finding | `docs/tasks/evidence/T214/findings.md` | PASS |
| 2 | Full suite with coverage thresholds | `docs/tasks/evidence/T214/unit_coverage.txt` | PASS, 2431 passed |
| 3 | Full E2E with a11y ×3, no retries | `docs/tasks/evidence/T214/e2e_x3.txt` | PASS, 325 passed each run, 0 backend reloads |
| 4 | 320 px Extra large, light and dark | `docs/tasks/evidence/T214/sweep/` | PASS, 0 issues in 102 captures |
| 5 | Real phone | `docs/tasks/PHONE_QA_PENDING.md` | NOT RUN: no device connected, items recorded as pending |

The phase is closed in emulation. Its real-phone column in the audit report stays «Pendiente» until the list is run on a device.
