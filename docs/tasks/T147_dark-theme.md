# T147 — Tema oscuro

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 1,
«Dark theme». Hallazgo UX-008.

Paleta elegida por el usuario (decisión U, 2026-11-18): **oscuro = opción A**,
con el amarillo del logo también en los textos de aviso, y el texto de tiempo
de las rutinas en gris normal. Valores en
`docs/plans/frontend-ux-audit/palette/options.css`, bloques `@palette u dark`
(tokens base) y `@ext a dark` (funciones nuevas). Lo que se rompe en oscuro
está medido en `docs/plans/frontend-ux-audit/palette/dark-mode.md`.

Esta tarea hace que la app **siga el tema del sistema** (`prefers-color-scheme`).
El selector «Sistema / Claro / Oscuro» y su guardado en el perfil son de T148,
que solo tendrá que poner `data-theme` en `<html>`.

**Dependencies**: T145 (cada color con una sola función; sin eso, el oscuro
deja texto oscuro sobre botones lilas).

## Objective

Con el sistema en oscuro, toda la app usa la paleta oscura elegida, sin
fondos claros sueltos, con controles nativos oscuros y la barra del navegador a
juego, y axe en verde en oscuro.

## Step 1 — Tokens oscuros

En `index.css`, los mismos nombres de token con sus valores oscuros, en dos
selectores con el mismo bloque:

```css
@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) { /* valores oscuros */ }
}
:root[data-theme='dark'] { /* los mismos valores */ }
```

(T148 pondrá `data-theme="light"` o `"dark"` cuando el usuario elija uno fijo;
sin atributo, manda el sistema.) Para no duplicar el bloque a mano, se puede
usar un único bloque con `:root[data-theme='dark'], :root:not([data-theme]) …`
dentro de la media query y otro fuera; elegir lo más legible y justificarlo.

Valores:
- Base (`@palette u dark`): `--c-primary #b9bde0`, `--c-primary-hover #d3d6ee`,
  `--c-bg #14161d`, `--c-surface #1d2029`, `--c-text #e6e7ef`,
  `--c-text-2 #b8bccc`, `--c-text-3 #9a9fb2`, `--c-border #343849`,
  `--c-border-inner #262a35`, `--c-ring #8e93a6`, `--c-success #2dd4bf`,
  `--c-warning #fcd34d`, `--c-danger #f87171`, `--c-shared #a5b4fc`,
  `--c-shared-light #7d84a6`, bordes de estado del bloque.
- `--c-warning-text`: `#fcd34d` (el amarillo del logo se lee sobre oscuro).
- `--c-text-accent`: `#e6e7ef`.
- Funciones (`@ext a dark`): `--c-on-primary #1d2029`, `--c-outline #6f7590`,
  `--c-disabled-bg #23262f`, `--c-disabled-text #6c7186`, contenedores de
  estado y sus «on-».
- `--c-scrim`: `rgba(0, 0, 0, 0.6)`.
- `--c-brand` / `--c-brand-text`: iguales que en claro (el banner amarillo).
- Sombras: en oscuro, `--shadow-*` a `none` o casi; la separación la dan las
  tres superficies (`--c-bg`, `--c-surface`, `--c-border-inner` como relleno).

## Step 2 — Lo que se rompe con solo cambiar tokens

De `dark-mode.md`, comprobar y arreglar cada uno:

1. **Hover de tarjeta en `#fdfdfd`** (o cualquier color claro fijo que quede):
   `grep -rnE "#f[0-9a-f]{2,5}\b|white" frontend/src --include=*.css`. Pasar a
   `color-mix` de tokens.
2. **Rellenos `rgba(0,0,0,.03)`** y parecidos: desaparecen en oscuro. Pasar a
   `--c-border-inner` o a `color-mix(in srgb, var(--c-text) 5%, transparent)`.
3. **Sombras invisibles**: tarjetas que solo se separan por sombra deben tener
   borde `--c-border` en oscuro.
4. **Controles nativos**: `color-scheme: light` en `:root` y `color-scheme: dark`
   en el bloque oscuro (fechas, horas, `select`, barras de scroll).
5. **SVG e iconos** con `fill`/`stroke` fijos: deben usar `currentColor`.
6. **Escáner**: su fondo negro es intencional; la máscara también.

## Step 3 — Barra del navegador

`<meta name="theme-color">` en `frontend/index.html` vale `#1a1a2e` (no es
ningún token). Sustituir por dos metas con `media`:

```html
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
<meta name="theme-color" content="#1d2029" media="(prefers-color-scheme: dark)" />
```

(los valores son `--c-surface`, que es el color de la cabecera; comprobarlo).
T148 las actualizará desde JS cuando el tema sea fijo. El manifiesto
(`vite.config.js`, `theme_color`/`background_color`) queda en claro con valores
de token (`#ffffff` / `#fafafa`): no admite variante oscura.

## Step 4 — axe en oscuro

En `e2e/tests/a11y.spec.js`, una tercera entrada en `WIDTHS`:
`m412dark: { ...pixel7, colorScheme: 'dark' }`. Las 42 escenas se ejecutan
también en oscuro a anchura de móvil (~+1.7 min). Todas en verde.

## Step 5 — Revisión visual

Capturas en oscuro de las 42 escenas de la auditoría a 412 px (puede usarse el
spec a11y con capturas adjuntas, o `docs/plans/frontend-ux-audit/tools/capture.mjs`
con `colorScheme: 'dark'`). Revisarlas todas buscando: fondos claros, texto
ilegible, bordes desaparecidos, iconos negros. Hoja de contacto en la
evidencia. Comparar Hoy, Inventario y Producto con
`docs/plans/frontend-ux-audit/palette/screens/u__dark__*.png` (lo que eligió el
usuario).

## DoD — Definition of Done

1. Con `colorScheme: 'dark'`, `getComputedStyle(document.body).backgroundColor` es `rgb(20, 22, 29)` y los tokens tienen sus valores oscuros.
2. Con `data-theme="light"` y el sistema en oscuro, la app se ve en claro; con `data-theme="dark"` y el sistema en claro, en oscuro (prueba unitaria o E2E).
3. Spec a11y con `m412dark`: 124 tests (42 × 3 menos los excluidos por `widths`), todos en verde.
4. Hoja de contacto de las escenas en oscuro revisada, sin fondos claros sueltos.
5. Dos metas `theme-color` por `media`; manifiesto con valores de token.
6. Suite unitaria, ESLint y Prettier en verde.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tokens en oscuro | script Playwright con `colorScheme: 'dark'` leyendo estilos computados | `evidence/T147/dark_tokens.txt` | valores oscuros |
| 2 | `data-theme` manda | prueba del DoD 2 | `evidence/T147/data_theme.txt` | pasa |
| 3 | a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev a11y.spec.js` | `evidence/T147/a11y.txt` | 0 fallos |
| 4 | Revisión visual | hoja de contacto | `evidence/T147/dark_sheet.png` | revisada |
| 5 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` + eslint + prettier | `evidence/T147/vitest.txt` | 0 fallos |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/index.css` | MODIFY |
| `*.module.css` con colores claros fijos o rellenos `rgba` | MODIFY |
| `frontend/index.html` | MODIFY |
| `frontend/vite.config.js` | MODIFY (manifiesto) |
| `e2e/tests/a11y.spec.js` | MODIFY |

## Execution evidence

**Date**: 2026-11-19
**Branch**: `feat/appearance-phase1`
**Modified files**:
- `frontend/src/index.css` — `color-scheme: light` on `:root`; the dark tokens (palette U dark = option A, plus the T145 roles from `@ext a dark`) in two identical blocks: `@media (prefers-color-scheme: dark) { :root:not([data-theme='light']) }` and `:root[data-theme='dark']`. Dark shadows off (except the modal one); `--c-on-success`/`--c-on-danger` dark text on the light dark-mode fills; new `--c-warning-ring` (see decisions).
- `frontend/src/styles/cards.module.css`, `components/RoutineCard.module.css` — the warning ring uses `--c-warning-ring`.
- `frontend/src/test/darkTheme.test.js` (new) — the two dark blocks are identical, `color-scheme` switches, dark only redefines existing tokens, and every light colour token has a dark value (except the documented four that stay).
- `frontend/index.html` — two `theme-color` metas by `media` (`--c-surface` of each theme) instead of `#1a1a2e`.
- `frontend/vite.config.js` — manifest `theme_color` `#ffffff`, `background_color` `#fafafa` (light tokens).
- `e2e/tests/a11y.spec.js` — passes instead of widths; new `m412dark` pass (Pixel 7, `colorScheme: 'dark'`), scenes filtered by the pass's width so the install scenes run in dark too.
- `e2e/tests/dark-theme.spec.js` (new) — dark tokens with a dark device; `data-theme` wins in both directions.
- `docs/plans/frontend-ux-audit/tools/capture.mjs` (gitignored) — `COLOR_SCHEME` and `MATRIX` env options, used for the review sheets.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Dark tokens with a dark device | `docs/tasks/evidence/T147/dark_tokens.txt`, `data_theme.txt` | PASS (body `rgb(20, 22, 29)`, surface `#1d2029`, `color-scheme: dark`) |
| 2 | `data-theme` wins both ways | `docs/tasks/evidence/T147/data_theme.txt` | PASS (4 tests × 3 runs = 12 passed) |
| 3 | a11y with `m412dark` | `docs/tasks/evidence/T147/a11y.txt` | PASS (124 passed: 82 light + 42 dark; 5.3 min vs 3.5) |
| 4 | Visual review of every scene in dark | `docs/tasks/evidence/T147/dark_sheet_{1,2,3}.png`, `chosen_vs_built.png` | PASS — 42 scenes, no light patches, no unreadable text; Today/Inventory/Product match the chosen `u__dark` screens |
| 5 | `theme-color` metas and manifest | `docs/tasks/evidence/T147/build.txt` | PASS (production build exit 0; metas and manifest values in `dist/`) |
| 6 | Unit suite, ESLint, Prettier; guard bites | `docs/tasks/evidence/T147/vitest.txt`, `guard_bite.txt` | PASS (2150); with one value changed in one block the guard fails |

### Design decisions

- **Two blocks, not `light-dark()`.** `light-dark()` would have kept one list, but a custom property holding it is valid at parse time and unset at compute time on browsers without it (Safari < 17.5): the whole app would lose its colours rather than fall back to light. The duplication is guarded by `darkTheme.test.js`, which was checked to fail on a drifted value.
- **`--c-warning-ring`, a token the task did not list.** In dark, warning TEXT is the logo yellow (user's decision), and T145's ring used `--c-warning-text`: in dark the ring would have been the fill's own colour and vanished. The ring is now the dark yellow in both themes (3.41:1 against the fill; on the dark surface it outlines the dot).
- **`--c-pressed` in dark mixes towards white** (the dark primary is a light lilac, so pressed goes lighter instead of darker).
- **Step 2's breakages were already gone.** The `#fdfdfd` hover and the `rgba(0,0,0,.03)` fills measured by the audit were removed in T139/T145; the only literal colours left are the scanner's black (video) and the select chevron `#9ca3af`, which reads on both surfaces (6.4:1 on dark). Native controls follow `color-scheme`.
- **The dark a11y pass runs at the phone width only**: CI's E2E job grows by ~1.8 min (it took 15.9 min on #109).
- **Capture artefact, not a dark bug**: the audit tool's full-page capture of Today shows the 44 px mouse version of the check strip, in light too (`today_lightdark.png`); the viewport captures show the 4 px strip.
- **One audit scene no longer exists** (`inventory__alerts-expanded`, the banner removed in PR #107); the capture tool still lists it, so its run fails. The a11y spec's scenes are current.
