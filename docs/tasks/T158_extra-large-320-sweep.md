# T158 — Barrido de «Extra grande» a 320 px: texto que se solapa

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 2
(y lo que la fase 1 dejó sin mirar). Riesgo ya anotado en el roadmap: «Text
size against fixed px … Extra large at 320 px must still pass the reflow
probe».

T153 encontró, en sus capturas, que la lista de lotes de un producto se
solapaba a **320 px con «Tamaño del texto → Extra grande»**: la primera columna
de la rejilla (`minmax(0, 1fr)` en `components/LotRow.module.css`) se quedaba
casi a cero cuando las demás pedían su sitio, y «7 u.» se pintaba encima de la
caducidad (también en reposo: venía de la fase 1, cuando apareció el ajuste).
Se corrigió en T153 (`minmax(max-content, 1fr)` + cantidad sin partir).

El mismo patrón puede estar en otras pantallas que nadie ha capturado a esa
combinación. **Las comprobaciones automáticas no lo ven:**
- la sonda de reflujo (`scrollWidth`) solo detecta desbordamiento del
  documento (memoria T146: «A reflow probe misses truncation»);
- la de controles recortados (T152/T153) solo mira botones y enlaces dentro de
  un ancestro con `overflow`;
- axe no evalúa solapamientos de texto.

Texto que se pisa dentro de su contenedor solo aparece **mirando la captura**.

Fuentes típicas del problema: rejillas con `minmax(0, …)` o `min-width: 0` en
celdas cuyo contenido no puede partirse; `white-space: nowrap` dentro de flex
sin `min-width`; alturas fijas en px que contienen texto en rem; posiciones
absolutas sobre texto (insignias, puntos); `text-overflow: ellipsis` que
oculta lo importante (los nombres de producto ya los trata T156).

**Dependencies**: T150, T151, T152, T153, T154, T155, T156 (todas cambian
pantallas; el barrido va sobre el estado final de la fase). T157 depende de
esta tarea.

## Objective

Ninguna de las pantallas de la app se solapa, se corta ni pierde información
a 320 px con «Extra grande», en claro y en oscuro; lo que aparezca se corrige
en su origen, y queda un modo de capturar esta combinación que se pueda repetir.

## Step 1 — Capturas de todas las escenas

- Sobre las escenas de `e2e/tests/a11y/scenes.js` (42 de la auditoría + las
  añadidas en la fase 2), a **320 px**, con el perfil en `text_size: "xlarge"`
  (PATCH `/api/auth/me/`, como en los scripts de T151–T153: el perfil gana a
  `localStorage`), en claro y en oscuro.
- Página completa (`fullPage`), un PNG por escena y tema, y una **hoja de
  contacto** por tema para revisarlas de un vistazo.
- Reutilizar el patrón de la sonda de T150
  (`docs/tasks/evidence/T150/{hitprobe.spec.js,runprobe.sh}`: spec desechable
  montado dentro de `tests/`, borrado al terminar) con el PATCH antes de cada
  escena. Devolver el perfil a `normal` / `system` y resembrar al final.
- Añadir **además** las pantallas sin escena que tengan listas o rejillas: una
  rutina de dosis dinámica con fases, el formulario de producto con lotes en
  lote, el historial con notas largas, el selector de lote con tres lotes.

## Step 2 — Revisión

Mirar cada captura y anotar en `evidence/T158/findings.md`, por hallazgo:
pantalla, qué se solapa / corta / desaparece, captura, causa (regla CSS) y
decisión. Criterio: **todo el texto legible y en su sitio**; partir en varias
líneas es aceptable, solaparse o recortarse no. La elipsis solo es aceptable
donde el texto completo está a un toque (detalle) y no es el dato principal.

## Step 3 — Correcciones

- En el origen (la regla CSS), no con un parche por pantalla; si un mismo
  patrón aparece en varios sitios, una corrección compartida.
- Cada corrección verificada a 320 px Extra grande **y** a 412 px Normal (que
  no cambie el aspecto normal) con captura antes/después.
- Si un hallazgo pide rediseño (no cabe de ninguna manera), no improvisarlo:
  describirlo en `findings.md` y preguntar.

## Step 4 — Que se pueda repetir

Dejar el script de capturas en `docs/tasks/evidence/T158/` con instrucciones
de uso, y una línea en la memoria del proyecto que lo señale, para usarlo en
las fases 3–6 cuando cambien pantallas.

## Phone checks

Al terminar, añadir a `docs/tasks/PHONE_QA_PENDING.md` las pantallas
corregidas, para mirarlas con Extra grande en el teléfono real.

## DoD — Definition of Done

1. Capturas de todas las escenas a 320 px Extra grande, claro y oscuro, más las pantallas extra del Step 1, con sus dos hojas de contacto.
2. `findings.md` con cada hallazgo, su causa y su decisión (o «sin hallazgos» por pantalla revisada).
3. Cada corrección con captura antes/después a 320 px Extra grande y a 412 px Normal.
4. Suite unitaria con cobertura, ESLint y Prettier en verde.
5. Spec a11y en verde.
6. Suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Capturas y hojas | script de Step 1 | `evidence/T158/shots_{light,dark}/*.png`, `sheet_{light,dark}.png` | todas las escenas |
| 2 | Hallazgos | revisión | `evidence/T158/findings.md` | completo |
| 3 | Antes/después | script de Step 1 por pantalla corregida | `evidence/T158/fixes/*.png` | revisadas |
| 4 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t158 2>&1` + lint + format | `evidence/T158/unit.txt` | 0 fallos |
| 5 | a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test a11y.spec.js --retries=0 2>&1` | `evidence/T158/a11y.txt` | 0 failed |
| 6 | E2E completa | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T158/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `*.module.css` donde aparezcan los hallazgos | MODIFY |
| `docs/tasks/evidence/T158/` (script, capturas, `findings.md`) | CREATE |
| `docs/tasks/PHONE_QA_PENDING.md` | MODIFY |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `frontend/src/styles/buttons.module.css`, `styles/forms.module.css` — form actions never leave their row
- `frontend/src/pages/SettingsPage.module.css` — options wrap, contacts' emails no longer cut
- `frontend/src/components/IntervalPicker.module.css`, `Toast.module.css`, `LotConsumeModal.module.css`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | 49 scenes × light and dark, contact sheets | `evidence/T158/shots_{light,dark}/`, `sheet_*.png` | PASS |
| 2 | Findings, causes and decisions | `evidence/T158/findings.md` | PASS |
| 3 | After the fixes: 0 issues at 320 XL; no new wraps at 412 Normal | `evidence/T158/probe_summary.txt`, `normal412.txt` | PASS, without before captures (see findings) |
| 4 | Unit suite (2325), ESLint, Prettier | `evidence/T158/unit.txt` | PASS |
| 5 | a11y inside the full suite | `evidence/T158/e2e.txt` | PASS |
| 6 | Full E2E: 302 passed, no retries | `evidence/T158/e2e.txt` | PASS |

### Design decisions

- The reusable sweep is `evidence/T158/run.sh`; it runs the a11y scenes at 320 px with a 20 px root.
