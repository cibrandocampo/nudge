# T151 — Barra inferior V2 y variable `--nav-h`

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 2,
«Bottom nav V2». Hallazgo UX-012 («La barra inferior solo rotula la pestaña
activa, a 10 px»).

Decisión del usuario (2026-11-18), tipo Spotify: **iconos de 26 px, las cuatro
pestañas rotuladas a 12 px, una píldora detrás del icono activo y fondo
translúcido ≥ 88 % opaco con desenfoque**. Esto **revierte** la decisión de
`docs/plans/mobile-routines-visual-polish.md` (T105: «solo la pestaña activa
muestra la etiqueta»); deja constancia en ese plan para que nadie lo
«arregle» de vuelta.

Hoy (`frontend/src/components/Layout.jsx` y `Layout.module.css`):

- `.nav` fija abajo, fondo `--c-surface` opaco, `padding` con
  `env(safe-area-inset-bottom)`.
- En móvil (`max-width: 599.98px`) las etiquetas inactivas se colapsan y el
  icono activo baja de 20 a 16 px (T105).
- La altura de la barra está repetida a mano en varios sitios:
  `.main { padding-bottom: calc(5.5rem + env(...)) }`, `index.css`
  `scroll-padding-bottom: calc(3.5rem + env(...))`, la posición del toast
  (`components/Toast.module.css`) y la barra fija del inventario
  (`pages/InventoryPage.module.css`). Localizar todos con
  `grep -rn "safe-area-inset-bottom\|5.5rem\|3.5rem" frontend/src --include=*.css`.

**Dependencies**: None.

## Objective

Barra inferior V2 en móvil y escritorio, con una única variable `--nav-h` (altura
de la barra sin el área segura) de la que dependen todos los desplazamientos;
etiquetas inactivas con contraste ≥ 4.5:1 sobre el contenido más oscuro que
pase por detrás.

## Step 1 — `--nav-h`

- Definir `--nav-h` en `index.css` (`:root`), en `rem` o `px` según lo que
  decidas para que la barra no cambie de alto con el tamaño de texto (los iconos
  son px; la etiqueta en rem crece: elegir y justificar; con «Extra grande» a
  320 px la etiqueta no puede cortarse).
- Sustituir cada desplazamiento a mano por `calc(var(--nav-h) + env(safe-area-inset-bottom, 0px) + <hueco>)`.
- `grep` final: ningún valor literal de la altura de la barra fuera de la
  definición.

## Step 2 — Barra V2

- Iconos 26 px (el componente `Icon` con `size` o un tamaño propio), etiqueta
  `--fs-xs` (12 px) siempre visible en las cuatro pestañas, también en móvil;
  borrar el colapso de T105 y su transición.
- Pestaña activa: píldora detrás del icono (`--c-...` del sistema; en oscuro su
  valor en los dos bloques), icono y etiqueta en `--c-ink`; inactivas en
  `--c-text-2` o el token que dé ≥ 4.5:1.
- Fondo: `color-mix(in srgb, var(--c-surface) 88%, transparent)` (o más
  opaco) + `backdrop-filter: blur(...)`; el borde superior se mantiene.
- Puntos de la pestaña (rutinas pendientes, enlace sin conexión) siguen anclados
  al icono (`.iconWrap`, `.badge`).
- Zona tocable de cada pestaña ≥ 44 px de alto.
- Estado sin conexión (`.disabledText` en el enlace no disponible) sin cambios
  de comportamiento.

## Step 3 — Contraste con contenido detrás

- Escena a11y nueva en `e2e/tests/a11y/scenes.js`: Inventario desplazado de modo
  que una fila con texto oscuro (o la cabecera de grupo) quede bajo la barra.
  Debe afirmar que llegó al estado antes de que corra axe.
- Cálculo del contraste efectivo de la etiqueta inactiva con el fondo
  compuesto (88 % superficie sobre el color más oscuro de la app: `--c-text`)
  en claro y oscuro, con un script (`docker run --rm --entrypoint python …
  nudge-dev-backend`). ≥ 4.5:1.

## Step 4 — Tests

- `Layout.test.jsx`: las cuatro etiquetas visibles; la activa marcada
  (`aria-current="page"`, ya lo da `NavLink`).
- E2E: specs que leen la barra (`helpers/navigation.js` usa `nav a[href=…]`,
  no cambia). Suite completa una pasada.

## DoD — Definition of Done

1. `--nav-h` definida una vez; `grep -rnE "5\.5rem|3\.5rem" frontend/src --include=*.css` sin usos de la altura de la barra.
2. Las cuatro etiquetas visibles a 320, 412 y 1280 px; con «Extra grande» a 320 px ninguna se corta (captura).
3. Contraste efectivo de la etiqueta inactiva ≥ 4.5:1 en claro y en oscuro (cálculo guardado).
4. Escena a11y con contenido bajo la barra añadida y spec a11y en verde.
5. `mobile-routines-visual-polish.md` anota que T151 revierte la decisión de T105.
6. Suite unitaria con cobertura, ESLint, Prettier y `darkTheme.test.js` en verde.
7. Suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Greps | DoD 1 | `evidence/T151/greps.txt` | 0 literales |
| 2 | Capturas | script ad hoc a 320/412/1280 px, claro y oscuro, Normal y Extra grande | `evidence/T151/nav_*.png` | revisadas |
| 3 | Contraste | script de contraste | `evidence/T151/contrast.txt` | ≥ 4.5:1 |
| 4 | a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test a11y.spec.js --retries=0 2>&1` | `evidence/T151/a11y.txt` | 0 failed |
| 5 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t151 2>&1` + lint + format | `evidence/T151/unit.txt` | 0 fallos |
| 6 | E2E completa | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T151/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/index.css` | MODIFY (`--nav-h`, `scroll-padding-bottom`, tokens de la píldora en claro y los dos bloques oscuros) |
| `frontend/src/components/Layout.jsx`, `Layout.module.css` | MODIFY |
| `frontend/src/components/Toast.module.css`, `frontend/src/pages/InventoryPage.module.css` | MODIFY (desplazamientos) |
| `frontend/src/components/__tests__/Layout.test.jsx` | MODIFY |
| `e2e/tests/a11y/scenes.js` | MODIFY (escena con contenido bajo la barra) |
| `docs/plans/mobile-routines-visual-polish.md` | MODIFY (nota de reversión) |

## Execution evidence

**Date**: 2026-11-20
**Branch**: `feat/ux-phase2-buttons` (same branch as T150: phase 2 ships as one PR at T157)
**Modified files**:
- `frontend/src/index.css` — `--nav-h: calc(40px + 0.9rem)` (6 px + 26 px icon + 2 px + 12 px label at line-height 1.2 + 6 px; the label part is rem so the bar grows with «Text size» and never clips the label); `scroll-padding-bottom` reads it.
- `frontend/src/components/Layout.module.css` — bar V2: every tab labelled at `--fs-xs` (T105's collapse, its transitions and its reduced-motion block removed), 26 px icons, a pill behind the active icon (`::before` of the icon box, `color-mix` of `--c-primary` 16 %), active label 600 weight, inactive tabs `--c-text-2` (was `--c-text-3`), tab height `--nav-h`, background `--c-surface` at 92 % + `backdrop-filter: blur(12px) saturate(1.4)`; dots re-anchored to the 26 px icon; `.main` bottom padding from `--nav-h`.
- `frontend/src/components/Toast.module.css` — toast stack sits `--nav-h` + safe area + 0.75rem from the bottom.
- `frontend/src/components/__tests__/Layout.test.jsx` — every tab carries its own label as text.
- `e2e/tests/bottomnav-visual.spec.js` — was a capture with no assertion; now two tests at a phone width: every tab shows its label whole; only the active tab carries the pill.
- `e2e/tests/a11y/scenes.js` — scene `nav__content-underneath` (m412): inventory with rows under the bar, asserted before axe runs.
- `docs/plans/mobile-routines-visual-polish.md` — the T105 phone-label decision marked as overturned by T151.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `--nav-h` defined once, used by every offset; no literal bar height; T105 collapse gone | `docs/tasks/evidence/T151/greps.txt` | PASS — 1 definition, 4 uses; the only `3.5rem` left is `IntervalPicker`'s input width |
| 2 | Labels at 320 / 412 / 1280 px, light and dark, Normal and Extra large | `docs/tasks/evidence/T151/nav/*.png`, `nav_report.json` | PASS — 12 combinations, 48 labels shown, 0 clipped; bar 55 px (Normal) / 59 px (Extra large), every tab 54 / 58 px tall |
| 3 | Inactive label contrast over content underneath | `docs/tasks/evidence/T151/contrast.txt` (`navcontrast.py`) | PASS — worst case (92 % surface over the most distant palette colour): 5.54:1 light, 6.87:1 dark |
| 4 | a11y scene with content under the bar; a11y spec | `docs/tasks/evidence/T151/a11y.txt` | PASS — 126 passed (124 + the new scene × light/dark) |
| 5 | T105 decision annotated | `docs/plans/mobile-routines-visual-polish.md` | PASS |
| 6 | Unit + coverage, `darkTheme.test.js`, ESLint, Prettier | `docs/tasks/evidence/T151/unit.txt` | PASS — 2157 tests; 98.89 / 97.51 / 98.67 / 99.57; darkTheme 4/4; lint and format exit 0 |
| 7 | Full E2E (dev + preview, no `BASE_URL`, preview restarted, fresh seed) | `docs/tasks/evidence/T151/e2e.txt`, `backend_reloads.txt` | PASS — 272 passed; reloads 28 → 28 |
| — | Bottom-bar spec ×3 | `docs/tasks/evidence/T151/bottomnav_spec_x3.txt` | PASS — 2/2 each |

### Design decisions

- **`--nav-h` mixes px and rem**: the icon and paddings stay fixed (targets, not text), the label line scales. A pure-px height clipped the label's descenders at Extra large in T149; a pure-rem one would grow the icon box for no reason.
- **No new colour token for the pill**: a `color-mix` of `--c-primary` follows the theme on its own (navy tint in light, lilac tint in dark), so the two dark blocks of `index.css` need nothing and `darkTheme.test.js` is untouched.
- **92 % opacity, not 88 %**: the margin keeps the worst case above 5.5:1 in light; the blur is cosmetic.
- **Inactive tabs moved to `--c-text-2`**: `--c-text-3` over a translucent background would not hold 4.5:1 in the worst case.
- **The bottom-bar spec is pinned to 412 px**: at the default 1280 px viewport T105 also showed every label, so the test could not have caught a regression on phones.
- **Test drift fixed in the spec, not the app**: its first label selector matched the Settings dot (a span inside the icon box) before the label; anchored with `:scope`.
