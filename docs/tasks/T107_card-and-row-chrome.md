# T107 — Aspecto de tarjeta y fila: chevron suelto, respuesta al toque, icono de compartida sin caja

## Context

Plan: [docs/plans/mobile-routines-visual-polish.md](../plans/mobile-routines-visual-polish.md), secciones 1 («Chevron», «Press feedback», «Shared indicator») y 3.

En la tarjeta de rutina (`frontend/src/components/RoutineCard.jsx`) hay dos
elementos que **parecen botones y no lo son**, porque van en una caja de 32 px
con fondo (`buttons.btnIcon`):

- El **chevron** `›` (`chevronButton`, `btnIcon btnIconAction`,
  `aria-hidden`): decoración; toda la tarjeta es el enlace al detalle.
- El **indicador de compartida** (`sharedBadge`, `btnIcon` + `btnIconShared`
  o `btnIconSharedRecipient`, `cursor: default`): pasivo. Además su
  `aria-label` va en un `<span>` sin rol, donde los lectores de pantalla lo
  ignoran.

La fila del inventario (`frontend/src/components/StockRow.jsx`) usa el mismo
indicador en caja, dentro de `.actions` (con `onClick={stop}` para que no
navegue).

Decisiones del usuario (ver plan):

- **Chevron**: se queda, **sin caja**: `›` suelto, gris claro, centrado en
  vertical a la derecha. Sin animación en reposo (en esta tarjeta el
  movimiento horizontal significa completar). Motivo de mantenerlo: en una
  lista de tareas tocar se confunde con completar; el chevron dice «abre».
- **Respuesta al toque**: toda la tarjeta, al pulsar, se oscurece un poco y
  escala a 0.98 durante ~100 ms. Con ratón, al pasar por encima, el chevron se
  desplaza 2 px a la derecha y se oscurece.
- **Compartida**: el icono `users` a **14 px, sin caja ni fondo**, en
  `--c-shared`, **justo después del nombre**. Igual para dueño y destinatario;
  sin nombres en la tarjeta. El lector de pantalla sigue oyendo quién la
  comparte (textos `sharing.sharedBadgeOwnerAria` /
  `sharing.sharedBadgeRecipientAria` existentes).
- **Inventario**: el mismo icono sin caja después del nombre del producto. El
  chevron de `StockRow` (que sí es un botón, `goDetail`) **no** se toca.

**Dependencies**: T106 (mismos ficheros de la tarjeta; ir después evita
conflictos). Requiere T099–T103 aprobadas y con commit.

## Objective

Al terminar, la tarjeta de rutina y la fila del inventario no tienen ningún
elemento con forma de botón que no sea un botón; la tarjeta responde al toque
como un todo; y el indicador de compartida es un icono accesible junto al
nombre.

## Step 1 — Chevron suelto

En `RoutineCard.jsx`, `chevronButton` pasa a ser solo el icono
`chevron-right` (renombrar a `chevron`), sin `btnIcon` / `btnIconAction`,
`aria-hidden="true"`, color `--c-text-3`, centrado en vertical en
`cardActions`. Si `btnIconAction` queda sin uso en `src/` tras este cambio,
no borrarla: `StockRow` la sigue usando para su botón real.

## Step 2 — Respuesta al toque

En `RoutineCard.module.css`, sobre el enlace de la tarjeta (`.card`):

- Al pulsar (`:active`) y **solo si no se arrastra** (`.row[data-dragging='false']`
  o equivalente): fondo un paso más oscuro y escala 0.98, transición ~100 ms.
- La escala **no puede pisar el arrastre**: hoy el arrastre mueve la tarjeta con
  `transform: translateX(var(--drag))`. Componer las dos en el mismo
  `transform` (p. ej. una variable `--press` que vale 1 o 0.98), no sustituir
  una por la otra; si no, la tarjeta salta al empezar a arrastrar.
- Quitar el resaltado de toque por defecto del navegador en la tarjeta
  (`-webkit-tap-highlight-color: transparent`) para que solo se vea el nuestro.
- Con ratón (`(hover: hover) and (pointer: fine)`): al pasar por la tarjeta,
  el chevron se desplaza 2 px a la derecha y toma `--c-text-2`.
- `prefers-reduced-motion: reduce`: sin escala ni desplazamiento; solo el
  cambio de fondo.

Comprobar en el navegador que `:active` se aplica al tocar en Android Chrome
emulado (Playwright `devices['Pixel 7']` con toques CDP).

## Step 3 — Icono de compartida en la tarjeta

En `RoutineCard.jsx`:

- `sharedBadge` sale de `cardActions` y va dentro del título, después del
  nombre (`cardTitle` / `cardTitleFlex`, junto a `SyncStatusBadge`; decidir el
  orden: nombre → compartida → estado de sincronización).
- Forma: `<span role="img" aria-label={…} title={…} data-testid="shared-badge"
  data-variant={owner|recipient}>` con `<Icon name="users">` a 14 px y color
  `--c-shared`. Sin `btnIcon` ni fondo. Se mantienen `data-testid`,
  `data-variant` y el `aria-label` (las specs `sharing`, `unshare` y
  `stock-share-grouped-bug` los leen).
- El icono es el mismo para las dos variantes.

## Step 4 — Icono de compartida en el inventario

En `StockRow.jsx`: el mismo indicador, misma forma y atributos, **después del
nombre** del producto (`s.name`), fuera de `.actions`. Ya no necesita `stop`:
tocarlo hace lo mismo que tocar la fila. Ajustar `StockRow.module.css`
(`.sharedBadge`) a la forma nueva o borrarla si sobra.

Si `buttons.btnIconSharedRecipient` queda sin uso en `src/`, borrarla de
`buttons.module.css`. `btnIconShared` **se queda**: `StockDetailPage.jsx` la usa
para el botón de fijar.

Si el estilo del icono se repite igual en tarjeta y fila, definirlo una vez en
un módulo compartido (`cards.module.css`) y usarlo en los dos.

## Step 5 — Tests unitarios

Consultar `test-discipline`.

- `RoutineCard.test.jsx`:
  - el indicador de compartida está dentro del título, después del nombre, con
    `role="img"` y el nombre accesible de dueño / destinatario (los tests
    existentes de variantes y de interpolación del dueño se adaptan, no se
    borran);
  - «does not expose an interactive share button» sigue cierto;
  - el chevron no es un botón y está oculto para la accesibilidad.
- `StockRow.test.jsx`:
  - el indicador está después del nombre, con `role="img"`;
  - «does not navigate when the shared badge is clicked» pasa a: tocar el
    indicador abre el detalle, como el resto de la fila (es parte de la fila,
    no un control).

La respuesta al toque es CSS: se verifica en el navegador (DoD 6).

## DoD — Definition of Done

1. Tests afectados pasan:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/RoutineCard.test.jsx src/components/__tests__/StockRow.test.jsx src/pages/__tests__/DashboardPage.test.jsx src/pages/__tests__/InventoryPage.test.jsx`
2. `RoutineCard.jsx` y `StockRow.jsx` sin líneas descubiertas al ejecutar sus
   tests con `--coverage`.
3. Suite completa con cobertura, gates verdes.
4. Lint y formato limpios.
5. Ninguna caja en la tarjeta: `grep -n "btnIcon" frontend/src/components/RoutineCard.jsx`
   vacío.
6. En el navegador (Pixel 7 emulado con toques CDP, y escritorio):
   - el indicador mide 14 px y no tiene fondo (`getComputedStyle`), en
     tarjeta y fila;
   - durante un toque mantenido la tarjeta tiene escala 0.98 y al soltar vuelve
     a 1; durante un arrastre la escala es 1;
   - con ratón, al pasar por la tarjeta, el chevron está desplazado 2 px;
   - el gesto completo (suite del script Android de
     `docs/tasks/evidence/fix-auth-and-sync/android.mjs`) sigue pasando entero.
7. E2E verdes en `chromium-dev` y `chromium-preview`, `--retries=0`, 3
   ejecuciones (incluye `sharing`, `unshare`, `stock-share-grouped-bug`,
   `routine-swipe`).
8. Capturas a 375 px y en escritorio: tarjeta propia compartida, tarjeta
   recibida, fila de inventario compartida, tarjeta pulsada.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/RoutineCard.test.jsx src/components/__tests__/StockRow.test.jsx src/pages/__tests__/DashboardPage.test.jsx src/pages/__tests__/InventoryPage.test.jsx 2>&1` | `evidence/T107/unit.txt` | 0 failed |
| 2 | Cobertura de los ficheros tocados | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run --coverage --coverage.reportsDirectory=/tmp/coverage-t107 --coverage.include=src/components/RoutineCard.jsx --coverage.include=src/components/StockRow.jsx src/components/__tests__/RoutineCard.test.jsx src/components/__tests__/StockRow.test.jsx 2>&1` | `evidence/T107/coverage_files.txt` | `Uncovered Line #s` vacío en los dos |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t107 2>&1` | `evidence/T107/coverage.txt` | gates superados, 0 failed |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T107/lint.txt` | exit 0 |
| 5 | Sin cajas en la tarjeta | `grep -n "btnIcon" frontend/src/components/RoutineCard.jsx` | `evidence/T107/no_boxes.txt` | salida vacía |
| 6 | Comprobaciones en navegador | Script Playwright en `nudge-e2e` (`--network host`), táctil con CDP y escritorio | `evidence/T107/browser_checks.txt` | los cuatro puntos del DoD 6 |
| 7 | E2E | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` (×3) | `evidence/T107/e2e_run{1,2,3}.txt` | 0 failed en las tres |
| 8 | Capturas | Mismo script del #6 | `evidence/T107/visual/*.png` | los cuatro casos, táctil y escritorio |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/RoutineCard.jsx` | MODIFY |
| `frontend/src/components/RoutineCard.module.css` | MODIFY |
| `frontend/src/components/StockRow.jsx` | MODIFY |
| `frontend/src/components/StockRow.module.css` | MODIFY |
| `frontend/src/styles/cards.module.css` | MODIFY (estilo compartido del icono) |
| `frontend/src/styles/buttons.module.css` | MODIFY (solo si `btnIconSharedRecipient` queda sin uso) |
| `frontend/src/components/__tests__/RoutineCard.test.jsx` | MODIFY |
| `frontend/src/components/__tests__/StockRow.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-11-05
**Branch**: `feat/mobile-routines-visual-polish` (commit `92f443b`)
**Modified files**:
- `frontend/src/components/RoutineCard.jsx` — bare `chevron` icon (`s.chevron`); shared indicator moved into the title after the name (`cards.sharedIcon`, `role="img"`, `aria-label`/`title`, `data-testid`, `data-variant` kept); name wrapped in `s.name` for truncation; pressed state from pointer events (`data-pressed` on the row); `buttons` import dropped.
- `frontend/src/components/RoutineCard.module.css` — `transform: translateX(var(--drag)) scale(var(--press, 1))`; `.row[data-pressed='true'][data-dragging='false'] .card` darkens and sets `--press: 0.98` (100 ms); `-webkit-tap-highlight-color: transparent`; `.chevron` grey, shifted 2 px and darker on mouse hover; reduced motion keeps only the colour.
- `frontend/src/components/StockRow.jsx` / `StockRow.module.css` — indicator after the name inside `.nameGroup` (the name truncates within it), out of `.actions`; `.sharedBadge` removed.
- `frontend/src/styles/cards.module.css` — shared `.sharedIcon`.
- `frontend/src/styles/buttons.module.css` — `.btnIconSharedRecipient` removed (no use left); `.btnIconShared` stays (StockDetailPage pin).
- Tests: `RoutineCard.test.jsx`, `StockRow.test.jsx`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests | `docs/tasks/evidence/T107/unit.txt` | PASS (4 files, 157 tests) |
| 2 | Coverage RoutineCard.jsx + StockRow.jsx | `docs/tasks/evidence/T107/coverage_files.txt` | PASS (100 / 100 / 100 / 100 both, column empty) |
| 3 | Full suite + gates ×3 | `docs/tasks/evidence/T107/coverage.txt`, `coverage_run{1,2,3}.txt` | PASS (1877/1877 ×3; 98.01 / 95.78 / 97.6 / 98.99) |
| 4 | Lint + format | `docs/tasks/evidence/T107/lint.txt` | PASS (exit 0) |
| 5 | No boxes on the card | `docs/tasks/evidence/T107/no_boxes.txt` | PASS (grep exit 1) |
| 6a | Indicator 14 px, no background, after the name (card + row, touch + desktop) | `docs/tasks/evidence/T107/browser_checks.txt` | PASS (all `14x14`, `rgba(0, 0, 0, 0)`, border 0, `role=img`) |
| 6b | Held touch 0.98, release 1, drag 1 (and a scroll starting on the card stays 1) | `docs/tasks/evidence/T107/browser_checks.txt` | PASS |
| 6c | Mouse hover shifts the chevron 2 px | `docs/tasks/evidence/T107/browser_checks.txt` | PASS (`translateX 0 → 2`, `--c-text-3 → --c-text-2`) |
| 6d | Android gesture suite (fix-auth-and-sync/android.mjs, unchanged, cibran in gl) | `docs/tasks/evidence/T107/android_suite.txt` | PASS (29 checks, 0 FAIL) |
| 7 | E2E dev + preview ×3 | `docs/tasks/evidence/T107/e2e_run{1,2,3}.txt`, `preview_bundle.txt` | PASS (124/124 ×3; preview rebuilt with the T107 CSS; 0 reloads) |
| 8 | Screenshots | `docs/tasks/evidence/T107/visual/touch_375_{dashboard,pressed,inventory}.png`, `desktop_{dashboard_hover,inventory}.png`; script `visual/chrome_check.mjs` | PASS — own shared card, received card (Descale coffee machine), shared inventory rows, pressed card |

### Design decisions

- **Press feedback from pointer events, not `:active` (deviation, within "o equivalente").** Probed in the browser: during a held CDP touch on emulated Android Chrome no element ever matched `:active` (checked at 50/100/150/300 ms; `pointerdown`/`touchstart` not prevented, and the tap did navigate). iOS Safari also needs a touchstart listener for `:active`. The card now sets `data-pressed` on the primary pointer's `pointerdown` (gated like the swipe: idle, main button) and clears it on `pointerup`, `pointercancel` (the browser taking over a vertical scroll) and `pointerleave`; the CSS keeps the `data-dragging='false'` gate. Verified: held 0.98, drag 1, scroll 1.
- **Order in the title: name → shared → sync state.** The name truncates in its own span so the icon is never pushed out.
- **Row: `.nameGroup`.** `.name` had `flex: 1`; an icon after it would have landed at the far end of the free space, next to the quantity. The group takes the space; the name truncates inside it.
- **Android script run against localhost with `cibran` switched to `gl` via the API** (it asserts Galician texts; the seed leaves him in English), then reseeded.
- Commit and push happened at the user's request before the E2E and the full suite finished; both were then run on that same code and are green.

## Code Review — APPROVED

**Date**: 2026-11-07
**Tree**: `04d6f25` (T107 is `92f443b`; on top of it, `d1ce689` SettingsPage tests and `04d6f25` the T106 strip revision, in the same card files: the checks run against the series as it stands). The chore commit `0aedc76` (`.gitignore`, celery beat schedule path) landed during the review and touches neither the frontend nor the app code.

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T107/qa/ruff_check.txt` | PASS |
| 2 | Backend format | `docs/tasks/evidence/T107/qa/ruff_format.txt` | PASS |
| 3 | Frontend lint (DoD 4) | `docs/tasks/evidence/T107/qa/eslint.txt` | PASS (exit 0) |
| 4 | Frontend format (DoD 4) | `docs/tasks/evidence/T107/qa/prettier.txt` | PASS |
| 5 | Affected tests (DoD 1) | `docs/tasks/evidence/T107/qa/unit_frontend.txt` | PASS (4 files, 161 tests) |
| 6 | Coverage of `RoutineCard.jsx` + `StockRow.jsx` (DoD 2) | `docs/tasks/evidence/T107/qa/coverage_frontend.txt` | PASS (100 / 100 / 100 / 100 both, column empty) |
| 7 | Backend coverage | — | N/A (no backend change) |
| 8 | Backend full suite | `docs/tasks/evidence/T107/qa/backend_full.txt` | PASS (Ran 763, OK) |
| 9 | Frontend full suite + gates (DoD 3) | `docs/tasks/evidence/T107/qa/frontend_full.txt` | PASS (1890/1890; 98.12 / 96.19 / 97.69 / 98.99) |
| 10 | E2E dev + preview ×3, `--retries=0` (DoD 7) | `docs/tasks/evidence/T107/qa/e2e_run{1,2,3}.txt`, `e2e_window.txt`, `e2e_required_specs.txt`, `preview_bundle.txt` | PASS (124/124 ×3: 106 `chromium-dev` + 18 `chromium-preview`; `sharing`, `unshare`, `stock-share-grouped-bug`, `routine-swipe` included; preview rebuilt from the tree, CSS has `data-pressed`, `sharedIcon`, `data-status`; 0 backend reloads) |
| 11a | No boxes on the card (DoD 5) | `docs/tasks/evidence/T107/qa/dod_no_boxes.txt` | PASS (`btnIcon` grep exit 1; `btnIconSharedRecipient` gone; `btnIconShared` kept for the StockDetailPage pin; `btnIconAction` kept for StockRow's real button) |
| 11b | Indicator 14 px, no background, after the name (DoD 6) | `docs/tasks/evidence/T107/qa/dod_browser_checks.txt`, `dod_desktop_card_indicator.txt` | PASS: `14x14`, `rgba(0, 0, 0, 0)`, border 0, `role=img`, after the name — card on touch and desktop (owner and recipient, labels "Shared with others" / "Shared with you by María García"), row on touch and desktop |
| 11c | Press scale (DoD 6) | `docs/tasks/evidence/T107/qa/dod_browser_checks.txt` | PASS: rest 1, held 0.98, back to 1 after release (tap navigated), mid-drag 1, scroll from the card 1 |
| 11d | Chevron hover (DoD 6) | `docs/tasks/evidence/T107/qa/dod_browser_checks.txt` | PASS: `translateX 0 → 2`, `rgb(161, 161, 170) → rgb(108, 113, 136)` |
| 11e | Android gesture suite (DoD 6) | `docs/tasks/evidence/T107/qa/dod_android_suite.txt`, `qa/android/*.png` | PASS (29 PASS, 0 FAIL, no page or console errors; unchanged `fix-auth-and-sync/android.mjs`, fresh seed, cibran in gl, reseeded after) |
| 11f | Screenshots (DoD 8) | `docs/tasks/evidence/T107/qa/visual/touch_375_{dashboard,pressed,inventory}.png`, `desktop_{dashboard_hover,inventory}.png` | PASS: own shared cards, received card (Descale coffee machine), shared inventory rows, pressed card |
| 12 | Scope | — | PASS: Steps 1–5 done; every listed file modified; nothing outside the list |
| 13 | Code review | — | PASS |

### Observations

- `chrome_check.mjs` measured the indicator on the **card** only on touch and on the **row** on both layouts; DoD 6 asks for card and row on both. The missing case (card on desktop) was added in QA (`qa/visual/desktop_card_indicator.mjs`) and passes. `.sharedIcon` has no media-dependent rule, so no difference was expected.
- The pressed state from pointer events (instead of `:active`) is a well-argued deviation: the held-touch probe in the execution notes is the reason, and `pointercancel` clearing it is what keeps a scroll that starts on the card at scale 1 (measured).
- `StockRow`'s chevron keeps its light-grey box: it is a real button (`goDetail`), as the task required. Next to the bare chevron of the routine card the two now differ visually; worth a line in a future pass if the inventory row is revisited.
- The screenshots now show the T106 revision's coloured resting strip (amber / red / green / grey); it does not interact with any T107 check (press scale and strip colour were both measured on the same rows).
