# T148 — Apariencia: tema, tamaño del texto e idioma en toda la app

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 1,
«Applying profile preferences» y «Settings UI». Hallazgos UX-008 (selector) y
UX-011.

Con T144 el perfil tiene `theme` (`system`/`light`/`dark`) y `text_size`
(`normal`/`large`/`xlarge`); con T146 todo el texto está en `rem`; con T147 la
app sigue el tema del sistema y obedece a `data-theme` en `<html>`. Falta
aplicar lo que dice el perfil y dejar que el usuario lo cambie.

**Fallo actual a corregir aquí**: el idioma del perfil solo se aplica cuando se
monta Ajustes (`SettingsPage.jsx`, efecto con `i18n.changeLanguage(user.language)`).
Un usuario que entra en otro dispositivo ve la app en el idioma del navegador
hasta que abre Ajustes. El mismo mecanismo que aplica el tema debe aplicar el
idioma.

**Dependencies**: T144, T146, T147.

## Objective

El tema, el tamaño del texto y el idioma del perfil se aplican en toda la app
desde el arranque, sin destello, y se cambian desde Ajustes.

## Step 1 — Aplicar antes del primer render

En `frontend/src/main.jsx`, antes de `createRoot().render`, leer de
`localStorage` la última apariencia aplicada en este dispositivo
(`nudge.appearance` = `{ theme, textSize }`) y aplicarla:

- `theme`: `light`/`dark` → `document.documentElement.dataset.theme`;
  `system` → quitar el atributo.
- `textSize`: `normal`/`large`/`xlarge` → `document.documentElement.style.fontSize`
  = `100%` / `112.5%` / `125%` (o una clase en `html`; elegir y justificar).
- Actualizar las metas `theme-color` (T147) cuando el tema es fijo.

Todo con `try/catch` (almacenamiento bloqueado → valores por defecto). La CSP
de producción no permite `<script>` en línea: esto vive en `main.jsx`, no en
`index.html`. Ponerlo en un módulo `src/appearance.js` con funciones puras
(`applyAppearance`, `readStoredAppearance`, `storeAppearance`) para poder
probarlo.

## Step 2 — `AppearanceProvider`

Componente montado en `App.jsx` dentro de los providers de auth/query. Cuando
`user` (de `AuthContext`) existe o cambia:

1. Aplica `user.theme` y `user.text_size` con `applyAppearance` y los guarda
   con `storeAppearance` (el perfil gana sobre la copia local).
2. Si `user.language` difiere de `i18n.language`, `i18n.changeLanguage`.
3. Con `theme === 'system'`, nada más: el CSS sigue a `prefers-color-scheme`.

Quitar el efecto de idioma de `SettingsPage.jsx` (ya no hace falta allí).

Al cerrar sesión, la apariencia local se mantiene (es del dispositivo) — la
pantalla de login muestra la última elegida.

## Step 3 — Controles en Ajustes

En `SettingsPage.jsx`, junto a la sección «Idioma» y con su mismo patrón
(botones de opción, `disabled` sin conexión, guardado inmediato con
`useUpdateMe`):

- Sección «Tema»: «Sistema» / «Claro» / «Oscuro».
- Sección «Tamaño del texto»: «Normal» / «Grande» / «Muy grande».

Al pulsar: aplicar al instante (optimista), `PATCH /api/auth/me/` con el
campo; si falla, volver al valor anterior y mostrar el error como hace el
idioma. Los botones son un grupo con `role="radiogroup"` / `aria-checked`, o
`aria-pressed`, el que use ya el selector de idioma (consistencia).

Textos nuevos en `en.json`, `es.json` y `gl.json` (claves planas con puntos,
`settings.theme`, `settings.themeSystem`, …).

## Step 4 — Idioma en las E2E

Al aplicar el idioma del perfil en toda la app, las sesiones de usuarios con
perfil en español o gallego (seed: María `es`, Laura `gl`) pasan a verse en su
idioma **desde el login**, no solo tras abrir Ajustes. Ejecutar la E2E completa
y, en cada spec que falle por idioma:
- si la prueba busca texto en inglés con la sesión de María/Laura, buscar por
  rol, `data-testid` o el texto en su idioma (nunca forzar el idioma de vuelta);
- documentar en la evidencia qué specs cambiaron y por qué.

## Step 5 — Tests

Unitarios:
1. `appearance.js`: cada valor aplica el atributo/tamaño correcto; almacenamiento
   que lanza → no rompe.
2. `AppearanceProvider`: con un usuario `theme: 'dark'`, `text_size: 'large'`,
   `language: 'es'` → `data-theme="dark"`, tamaño 112.5 %, idioma `es`.
3. Ajustes: pulsar «Oscuro» aplica `data-theme` y hace `PATCH` con
   `{ theme: 'dark' }`; un `PATCH` fallido revierte.

E2E (`e2e/tests/appearance.spec.js`, nuevo):
1. Elegir «Oscuro» en Ajustes → el fondo es oscuro; recargar → sigue oscuro sin
   pasar por claro (leer el color de fondo en `domcontentloaded`).
2. Elegir «Muy grande» → `getComputedStyle(html).fontSize` es `20px`; Hoy sin
   scroll horizontal a 412 px.
3. Iniciar sesión en un contexto nuevo (otro «dispositivo») → se aplica lo del
   perfil.
4. El usuario con perfil `es` ve Hoy en español sin abrir Ajustes.
5. `afterAll`: `resetSeed`.

## DoD — Definition of Done

1. `src/appearance.js` y `AppearanceProvider` con sus tests unitarios en verde.
2. Ajustes tiene los dos selectores, con textos en los tres idiomas (paridad de claves).
3. `appearance.spec.js` con los 4 casos en verde.
4. El efecto de idioma de `SettingsPage.jsx` ya no existe; el idioma se aplica desde `AppearanceProvider`.
5. E2E completa de `chromium-dev` en verde; los specs ajustados por idioma, listados.
6. Suite unitaria, ESLint, Prettier en verde; cobertura del frontend ≥ umbrales.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unitarios + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1` + eslint + prettier | `evidence/T148/vitest.txt` | 0 fallos, umbrales OK |
| 2 | i18n | conteo de claves por idioma | `evidence/T148/i18n.txt` | iguales |
| 3 | E2E apariencia | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev appearance.spec.js --repeat-each=3` | `evidence/T148/e2e_appearance.txt` | 12 passed |
| 4 | E2E completa | `… npx playwright test --project=chromium-dev --retries=0` | `evidence/T148/e2e.txt` | 0 fallos |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/appearance.js` | CREATE |
| `frontend/src/components/AppearanceProvider.jsx` | CREATE |
| `frontend/src/main.jsx` | MODIFY |
| `frontend/src/App.jsx` | MODIFY |
| `frontend/src/pages/SettingsPage.jsx` / `.module.css` | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| `frontend/src/**/__tests__/` (appearance, provider, Settings) | CREATE/MODIFY |
| `e2e/tests/appearance.spec.js` | CREATE |
| `e2e/tests/*.spec.js` que dependan del idioma | MODIFY |

## Execution evidence

**Date**: 2026-11-19
**Modified files**:
- `frontend/src/appearance.js` — NEW. Pure helpers: `applyAppearance` (`data-theme`, root font size, both `theme-color` metas), `readStoredAppearance` / `storeAppearance` (`nudge.appearance`, try/catch), `appearanceOf(user)`, value normalisation.
- `frontend/src/main.jsx` — applies the stored appearance before `createRoot().render`.
- `frontend/src/components/AppearanceProvider.jsx` — NEW. Applies + stores the profile theme/text size and switches `i18n` to `user.language` whenever the profile changes; does nothing signed out.
- `frontend/src/App.jsx` — mounts `AppearanceProvider` inside `AuthProvider`, around the router.
- `frontend/src/pages/SettingsPage.jsx` / `.module.css` — «Theme» and «Text size» sections; language/theme/size share one `OptionGroup` (`role="group"` + `aria-pressed`, disabled offline); optimistic apply, revert + error toast on a failed PATCH; profile-language effect removed. `.langRow/.langBtn*` → `.optionRow/.optionBtn*`.
- `frontend/src/i18n/{en,es,gl}.json` — 8 keys (`settings.theme*`, `settings.textSize*`).
- `frontend/src/components/StockRow.jsx` — `data-testid="row-open-detail"` on the detail chevron (E2E hook, see below).
- Tests: `src/__tests__/appearance.test.js` (NEW, 15), `components/__tests__/AppearanceProvider.test.jsx` (NEW, 4), `pages/__tests__/SettingsPage.test.jsx` (empty "switches language" test replaced; +7 language/theme/size tests).
- E2E: `e2e/tests/appearance.spec.js` (NEW, 4 cases); language-adjusted specs below.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Unit + coverage (2175 tests, thresholds met; `appearance.js`, `SettingsPage.jsx` 100 %), ESLint exit 0, Prettier clean | `docs/tasks/evidence/T148/vitest.txt` | PASS |
| 2 | i18n parity: en/es/gl 600 keys each, symmetric difference 0 | `docs/tasks/evidence/T148/i18n.txt` | PASS |
| 3 | `appearance.spec.js --repeat-each=3` → 12 passed | `docs/tasks/evidence/T148/e2e_appearance.txt` | PASS |
| 4 | Language effect gone from Settings, lives in `AppearanceProvider` | `docs/tasks/evidence/T148/language_effect.txt` | PASS |
| 5 | Full `chromium-dev --retries=0` → 246 passed, 0 failed; backend reloads 16 before / 16 after | `docs/tasks/evidence/T148/e2e.txt`, `reloads_before.txt`, `reloads_after.txt` | PASS |

The reload case of `appearance.spec.js` was checked to be discriminating: with the `applyAppearance(readStoredAppearance())` line in `main.jsx` commented out it fails (`data-theme` undefined at DOMContentLoaded); line restored afterwards.

### Specs adjusted for the profile language (Step 4)

First full run (`evidence/T148/e2e_run1.txt`): 14 failures, all because María (`es`) and Laura (`gl`) now see their language from sign-in. Fixes (none forces the language back); re-run in `e2e_failed_rerun.txt`:
- `helpers/navigation.js` — bottom-nav links found by destination (`navLink(page, path)` = `nav a[href=…]`, the app's only `<nav>`) instead of the English label; `goToStockDetail` clicks `row-open-detail` instead of «Open details». Fixed `i18n.spec` (3), `unshare.spec`, `regulatory.spec` (guest = María).
- `a11y/scenes.js` — `today__empty` / `inventory__empty` (Laura) wait for «Rutinas» / «Aínda sen artigos» (6 = 2 scenes × 3 passes).
- `sharing.spec.js`, `stock-share-grouped-bug.spec.js`, `share-couples-stock.spec.js` — María's `page2` navigates with `goToInventory(page2)`.

### Design decisions

- **Text size = inline `font-size` percentage on `<html>`** (100 / 112.5 / 125 %), not a class: every size is already a rem token (T146), a percentage keeps the user's browser base size, and the CSSOM write is allowed by the production CSP (only `style=""` in markup is blocked). No CSS needed.
- **`theme-color`**: a fixed theme writes its `--c-surface` into both metas; «System» restores each meta's own value. `appearance.test.js` asserts `THEME_COLOR` equals `--c-surface` in both `index.css` themes and the values `index.html` ships.
- **Settings keeps local appearance state** and applies it directly (instant, revertible); on success `AppearanceProvider` re-applies the same values from the refreshed `['me']`. Language keeps its existing flow (no revert), as before.
- **`aria-pressed` + `role="group"`**: the language buttons had neither; all three groups now use them (consistency, and Settings tests query by group name).
