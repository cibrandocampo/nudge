# T155 — Una sola franja de avisos y banner de instalación descartable

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 2,
«One notice slot». Hallazgo UX-009 («Los banners amarillos son lo más llamativo
de la pantalla»).

Decisiones del usuario: **una franja de avisos** bajo la cabecera con prioridad
**sin conexión > pendientes > notificaciones > instalar**; el banner de
instalación es **descartable y no vuelve** en ese dispositivo (instalar sigue
en Ajustes, `InstallCard`), recordado en `localStorage`: instalar es un hecho
del dispositivo, no del perfil.

Hoy (`frontend/src/components/Layout.jsx`, ~líneas 76–84) se apilan hasta tres:

- `InstallBanner` — botón pegajoso `top: 48px` (altura de `Header`), se oculta
  sin conexión (UX-042) y cuando no se puede instalar (`useInstallPrompt`).
- `OfflineBanner` — `role="status"`, pegajoso en el mismo sitio.
- `AlertBanner` de notificaciones desactivadas (`!canInstall && !active`) que
  lleva a `/settings#push`.
- «Pendientes» hoy es `PendingBadge` en la cabecera (no un banner): decidir si
  la franja muestra un aviso de cambios pendientes o si la prioridad solo ordena
  cuál de los tres de arriba se ve. Documentarlo.

Posiciones a mano: `InstallBanner.module.css` y `OfflineBanner.module.css`
`top: 48px`; `PendingBadge.module.css` `top: 54px`. Specs que los usan:
`grep -rn "install-banner\|offline-banner" e2e/tests` (incluye
`offline-read.spec`).

**Dependencies**: T151 (ambas tocan `Layout.jsx` / `Layout.module.css`).

## Objective

Un `NoticeSlot` que muestra **un** aviso a la vez según la prioridad, en el
lugar bajo la cabecera, con un estilo menos estridente que el amarillo pleno
(contenedores de estado de T145: `--c-warning-container` /
`--c-on-warning-container`, etc.), y un banner de instalación con × que se
recuerda por dispositivo.

## Step 1 — `NoticeSlot`

- Componente que recibe los avisos posibles (o los calcula con los hooks
  existentes: `useServerReachable`, `useInstallPrompt`, el estado de push) y
  pinta el de mayor prioridad.
- Un único `top` basado en la altura de la cabecera (variable `--header-h` si
  conviene, como `--nav-h` en T151).
- Roles: sin conexión `role="status"` (como hoy); los demás, botones o enlaces
  normales.
- Conserva los `data-testid` (`offline-banner`, `offline-banner-last-sync`,
  `install-banner`) para no romper specs.

## Step 2 — Instalar descartable

- Botón × (`.icon`, 44×44, «Cerrar aviso de instalación») en el banner.
- Al pulsarlo se guarda `nudge.installDismissed` (o el nombre que encaje con
  `nudge.appearance`) en `localStorage` y el banner no vuelve en ese
  dispositivo. `InstallCard` en Ajustes no se ve afectada.
- Instalar desde el banner o desde Ajustes sigue igual.

## Step 3 — Estilo

- Avisos con los contenedores de estado (claro y oscuro), icono de forma además
  del color (no depender solo del color), contraste ≥ 4.5:1 del texto.

## Step 4 — Tests

- Unitarios de `NoticeSlot`: cada combinación relevante muestra el de mayor
  prioridad; descartar instalar persiste y sobrevive a un remontaje.
- E2E: los specs que esperan `offline-banner` / `install-banner` siguen en
  verde; uno nuevo: descartar instalar y recargar → no vuelve (el contexto de
  Playwright puede no ofrecer instalación: si `canInstall` no es verdadero en
  Chromium headless, cubrirlo con un unitario y decirlo en la evidencia).
- Escenas a11y: cada aviso visible en su escena.

## Phone checks

Al terminar, añadir a `docs/tasks/PHONE_QA_PENDING.md` lo que solo se haya
verificado en Chromium emulado y deba probarse en el teléfono real.

## DoD — Definition of Done

1. Nunca hay más de un aviso en la franja (test por combinación).
2. Prioridad sin conexión > pendientes (según la decisión documentada) > notificaciones > instalar.
3. El × de instalar lo oculta para siempre en ese dispositivo (test con remontaje) e `InstallCard` sigue en Ajustes.
4. Ningún `top: 48px` / `54px` literal para los avisos: `grep -rn "top: 48px\|top: 54px" frontend/src --include=*.css` solo en la cabecera o 0.
5. Spec a11y en verde con los avisos en sus escenas.
6. Suite unitaria con cobertura, ESLint, Prettier, paridad i18n y `darkTheme.test.js` en verde.
7. Suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t155 2>&1` + lint + format + paridad | `evidence/T155/unit.txt` | 0 fallos |
| 2 | Greps | DoD 4 | `evidence/T155/greps.txt` | sin literales de aviso |
| 3 | Capturas | script ad hoc: cada aviso, claro y oscuro | `evidence/T155/notice_*.png` | revisadas |
| 4 | a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test a11y.spec.js --retries=0 2>&1` | `evidence/T155/a11y.txt` | 0 failed |
| 5 | E2E completa | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T155/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/NoticeSlot.jsx`, `NoticeSlot.module.css` (+ test) | CREATE |
| `frontend/src/components/Layout.jsx` | MODIFY |
| `frontend/src/components/InstallBanner.jsx` / `.module.css`, `OfflineBanner.jsx` / `.module.css`, `AlertBanner.jsx` / `.module.css` | MODIFY |
| `frontend/src/components/PendingBadge.module.css` | MODIFY (si su `top` pasa a la variable) |
| `frontend/src/index.css` | MODIFY (`--header-h` si se crea) |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| Tests de los banners y `Layout`; `e2e/tests/a11y/scenes.js`; specs E2E afectados | MODIFY |

## Execution evidence

**Date**: 2026-11-21
**Branch**: `feat/ux-phase2-buttons`

**Decisions taken with the user before building:**
- «Pending» in the slot means **only changes that could not be saved** (`error` entries); ordinary waiting stays in the header's `PendingBadge`.
- **Install goes before notifications**, overturning the roadmap's order: on iPhone web push only works once installed, and the install × lets the notifications notice through. Final priority: offline > could not be saved > install > notifications (recorded in the roadmap).

**Modified files**:
- `frontend/src/components/NoticeSlot.jsx` + `.module.css` (new) — picks the single notice; the slot is the one sticky element, at `top: var(--header-h)`. The sync-errors notice dispatches the existing `open-pending-badge` event.
- `frontend/src/components/Notice.jsx` + `.module.css` (new) — the shared notice: tones `warning` / `danger` / `neutral` on the T145 state containers, icon plus text, ≥ 44 px, optional action, second line and 44 px ×.
- `frontend/src/utils/installDismissal.js` (new) — `nudge.installDismissed` in localStorage, tolerant of unavailable storage.
- `frontend/src/components/OfflineBanner.jsx`, `InstallBanner.jsx` — rebuilt on `Notice`, test ids kept; `InstallBanner` takes `onDismiss`. Their `.module.css` files deleted.
- `frontend/src/components/Layout.jsx` — renders `NoticeSlot`; the install/push logic and the unused `navigate` removed.
- `frontend/src/index.css` — `--header-h`; `Header`, `PendingBadge`, `LeafletAccordion`, `InventoryPage`, `InventorySearchBar` read it instead of literal 48/54 px.
- `frontend/src/i18n/{en,es,gl}.json` — `notice.syncErrors_one/_other`, `pwa.install.dismiss` (614 keys, parity).
- Tests: `NoticeSlot.test.jsx`, `Notice.test.jsx`, `installDismissal.test.js` (new); `InstallBanner.test.jsx` (sheet close, ×).
- E2E: `install-prompt.spec.js` (one notice at a time; the × survives a reload and Settings still offers install); `a11y/scenes.js` `global__sync-errors` (queued offline, refused with 400 on replay).
- `docs/plans/ux-audit-roadmap.md`, `docs/tasks/PHONE_QA_PENDING.md` — priority decision; T155 section.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Never more than one notice | `unit.txt` (`NoticeSlot.test.jsx`, one test per combination) | PASS |
| 2 | Priority offline > could not be saved > install > notifications | `unit.txt` | PASS |
| 3 | The × hides install for good; `InstallCard` stays | `unit.txt`, `e2e.txt` (`install-prompt.spec`, with reload) | PASS |
| 4 | No literal 48/54 px offsets | `docs/tasks/evidence/T155/greps.txt` | PASS — only a CSS comment mentions it |
| 5 | Notices in their a11y scenes | `docs/tasks/evidence/T155/a11y.txt` | PASS — 144 passed |
| 6 | Unit + coverage, touched files, ESLint, Prettier, i18n, `darkTheme` | `unit.txt`, `coverage_files.txt` | PASS — 2255 tests; 99.06 / 97.66 / 98.94 / 99.63; the six touched files 100 % |
| 7 | Full E2E (dev + preview, preview restarted, fresh seed) | `e2e.txt`, `backend_reloads.txt` | PASS — 297 passed; reloads 29 → 29 |
| — | Each notice, light and dark | `notices/*.png` (`noticeshots.mjs`) | reviewed |

### Design decisions

- **`InstallBanner` is controlled by the slot**: whether install shows decides whether the notifications notice may, so the dismissed state lives in `NoticeSlot`.
- **Invitations are neutral, states are coloured**: install and notifications are not problems; UX-009 was that yellow made them the loudest thing on screen.
- **The sync-errors scene needed three conditions, none an app bug**: wait until the entry is queued (the log fires after the card's exit animation), make the first request fail at the network (the simulated offline still tries it), and dispatch `online` (the worker's replay trigger after a network error; the reachability hook does not fire it).
