# T136 — Auditoría UX: paleta de colores y modo oscuro

## Context

Plan: [docs/plans/frontend-ux-audit.md](../plans/frontend-ux-audit.md),
sección «Palette and dark mode evaluation».

El usuario dejó la paleta **abierta a rediseño, color principal incluido**, y
pidió valorar el modo oscuro, que hoy no existe. Para decidir hacen falta dos
cosas: saber qué falla en la paleta actual (contraste, roles, significados
mezclados) y **ver alternativas sobre pantallas reales**, no en muestras de
color sueltas.

Las alternativas se aplican **sobrescribiendo las variables CSS en el navegador
durante la captura** (`page.addStyleTag`). No se cambia nada en
`frontend/src/`.

**Dependencies**: T132 (ítems C-xx y D-xx de la lista), T134 (`measurements/contrast.json` y `css_inventory.json`).

## Objective

Dejar en `docs/plans/frontend-ux-audit/palette/` la valoración de la paleta
actual, 2–3 paletas alternativas completas (claro + oscuro) con su contraste
verificado, capturas comparativas de las tres pantallas clave y la valoración
del coste del modo oscuro.

## Step 1 — Valorar la paleta actual

Con `contrast.json` y una lectura de dónde se usa cada token
(`grep -rn "var(--c-<token>)" frontend/src`):

1. **Roles**: asignar cada token a un rol M3 (primary, on-primary,
   primary-container, secondary, surface, surface-variant, outline, error,
   y los de estado: success, warning, danger, y los propios de Nudge: shared,
   brand). Señalar los roles que **faltan** (p. ej. no hay «on-success» ni un
   texto de estado legible) y los tokens **con más de un significado**.
2. **Contraste**: tabla ✅/❌ frente a 4.5 y 3.0 (tomar de T134).
3. **Problemas de significado**: colores que el usuario no distingue de
   «deshabilitado» (gris sobre gris, rosa pálido de borrar, azul pálido del pin
   antiguo), colores de estado que solo se distinguen por el tono (WCAG 1.4.1),
   y simulación de daltonismo (deuteranopía y protanopía) del verde/ámbar/rojo
   de estado con la emulación de Chromium
   (`page.emulateVisionDeficiency` vía CDP: `Emulation.setEmulatedVisionDeficiency`).

Salida: `palette/current.md`.

## Step 2 — Diseñar las alternativas

Tres propuestas, cada una como un bloque de variables CSS completo (todos los
tokens `--c-*` de `index.css`) en claro y en oscuro:

| Opción | Idea |
|--------|------|
| **A — Identidad actual corregida** | Mismo navy `#454961` y amarillo `#fcd34d`; corregir los tokens que fallan y añadir los roles que faltan |
| **B — Rediseño 1** | Nuevo color principal con más carácter y mejor diferenciado de los colores de estado; justificar la elección (salud/cuidado, legibilidad para mayores) |
| **C — Rediseño 2** (opcional) | Una dirección distinta de B (p. ej. cálida frente a fría), solo si aporta una alternativa real |

Requisitos para cada opción (claro y oscuro):
- todo texto ≥ 4.5:1 y todo elemento no textual (bordes de controles, iconos,
  foco) ≥ 3:1 sobre su fondo real;
- estados distinguibles con deuteranopía y protanopía;
- «deshabilitado» claramente distinto de «secundario» y de «activo».

Generar los bloques con el método de las paletas tonales de M3 o a mano, pero
**verificar siempre** el contraste con un script (salida:
`palette/options_contrast.json`).

## Step 3 — Renderizar sobre pantallas reales

Con la navegación de `tools/capture.mjs`, capturar **Hoy**, **Inventario** y
**Producto (hidroferol, con datos regulatorios)** en `m412`, para: la paleta
actual, A, B y C si existe, en claro y en oscuro. El modo oscuro se simula
sobrescribiendo las variables y `color-scheme: dark`. Anotar los sitios donde
el oscuro **se rompe** porque hay colores fijos fuera de los tokens (son los
que cuenta `css_inventory.json`).

Salida: `palette/screens/<opción>__<modo>__<pantalla>.png` y una hoja
`palette/compare.html` que muestre las capturas en rejilla (opción × pantalla)
para comparar de un vistazo.

## Step 4 — Coste del modo oscuro

`palette/dark-mode.md`: número de colores fijos fuera de tokens por fichero (de
T134), qué componentes se rompen en las capturas oscuras, qué haría falta
(tokens nuevos, `prefers-color-scheme`, selector en Ajustes, `theme-color` del
manifiesto e iconos de la PWA) y una estimación S/M/L. Sin implementarlo.

## DoD — Definition of Done

1. `palette/current.md` cubre los tres apartados del Step 1 (`grep -cE "^## " …` ≥ 3) y asigna un rol a **cada** token `--c-*` de `index.css`.
2. Cada opción tiene claro y oscuro con todos los tokens: para cada bloque, el conjunto de nombres `--c-*` = el de `index.css`.
3. `palette/options_contrast.json` sin ninguna pareja por debajo de su umbral en ninguna opción (el script lo comprueba y sale con código ≠ 0 si falla).
4. Capturas completas: `ls palette/screens/*.png | wc -l` = (opciones + 1 actual) × 2 modos × 3 pantallas.
5. `palette/compare.html` abre y muestra todas las capturas (comprobado abriéndolo con Playwright y contando `img` cargadas = número de capturas).
6. `palette/dark-mode.md` incluye la estimación S/M/L.
7. `git status --short` sin ficheros nuevos y `git diff --quiet frontend/` → 0.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Roles completos | comparación de tokens de `index.css` frente a `current.md` | `evidence/T136/roles.txt` | ningún token sin rol |
| 2 | Tokens por opción | comparación del DoD 2 | `evidence/T136/tokens.txt` | iguales en todas |
| 3 | Contraste de las opciones | script de verificación | `evidence/T136/contrast_check.txt` | código 0, sin fallos |
| 4 | Daltonismo | capturas con deuteranopía/protanopía de los estados | `evidence/T136/cvd/*.png` | estados distinguibles (anotado) |
| 5 | Capturas | recuento del DoD 4 | `evidence/T136/screens.txt` | número esperado |
| 6 | Hoja comparativa | conteo de `img` cargadas | `evidence/T136/compare.txt` | todas cargadas |
| 7 | Repo intacto | `git diff --stat frontend/; git status --short` | `evidence/T136/git_status.txt` | vacío |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/plans/frontend-ux-audit/palette/current.md` | CREATE |
| `docs/plans/frontend-ux-audit/palette/options.css` | CREATE |
| `docs/plans/frontend-ux-audit/palette/options_contrast.json` | CREATE |
| `docs/plans/frontend-ux-audit/palette/screens/*.png` | CREATE |
| `docs/plans/frontend-ux-audit/palette/compare.html` | CREATE |
| `docs/plans/frontend-ux-audit/palette/dark-mode.md` | CREATE |
| `docs/plans/frontend-ux-audit/tools/palette.mjs` | CREATE |

## Execution evidence

**Date**: 2026-11-18
**Branch**: `feat/add-lot-entry-modes` (uncommitted PR #105 `/fix` changes present; this task adds nothing to the repo tree)
**Modified files** (all gitignored):
- `docs/plans/frontend-ux-audit/tools/palette.mjs` — CREATED: contrast/CVD gate, renders with token override, CVD captures, compare sheet and its check (STEPS=contrast,screens,cvd,compare).
- `docs/plans/frontend-ux-audit/palette/options.css` — CREATED: options A (navy corrected), B (cobalt), C (warm neutral), light + dark, 24 tokens each, plus `@ext` blocks with the missing roles.
- `docs/plans/frontend-ux-audit/palette/current.md` — CREATED: roles (all 24 tokens), contrast, meaning problems.
- `docs/plans/frontend-ux-audit/palette/options_contrast.json`, `render_checks.json` — CREATED.
- `docs/plans/frontend-ux-audit/palette/screens/*.png` (24), `compare.html` — CREATED.
- `docs/plans/frontend-ux-audit/palette/dark-mode.md` — CREATED: cost, estimate M.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Every `--c-*` token has a role; current.md has the 3 sections | `docs/tasks/evidence/T136/roles.txt` | PASS (24/24, 0 missing; 3 `## `) |
| 2 | Each option block has exactly the index.css token set | `docs/tasks/evidence/T136/tokens.txt` | PASS (6 blocks × 24, all equal) |
| 3 | No option pair under its threshold (script exits ≠ 0 on failure) | `docs/tasks/evidence/T136/contrast_check.txt` | PASS (exit 0; 38 role + 77 CSS-rule + 6 extension pairs, CVD and disabled checks, 0 gated failures in 6 blocks) |
| 4 | Status colours under deuteranopia/protanopia | `docs/tasks/evidence/T136/cvd/*.png` (24), `cvd/NOTES.md` | PASS for A/B/C (min ΔE 0.082 / 0.108); current fails (0.052, amber ≈ red) — recorded |
| 5 | Screenshots = (3 + 1) × 2 × 3 | `docs/tasks/evidence/T136/screens.txt` | PASS (24) |
| 6 | compare.html shows every capture | `docs/tasks/evidence/T136/compare.txt` | PASS (24/24 loaded) |
| 7 | dark-mode.md has the S/M/L estimate | `docs/plans/frontend-ux-audit/palette/dark-mode.md` §4 | PASS (Total M) |
| 8 | Repo untouched | `docs/tasks/evidence/T136/git_status.txt` | PASS — only the 9 pre-existing `/fix` files; `git diff --quiet frontend/` is 1 because of them, T136 touched none |
| 9 | Full pipeline run (extra) | `docs/tasks/evidence/T136/palette_run.txt` | exit 0 |

### Design decisions

- **The status colours are the same in A, B and C** (teal `#0f766e`, amber `#a16207`, crimson `#9f1239`; dark `#2dd4bf`/`#fbbf24`/`#f87171`). With text at ≥ 4.5:1 all three have nearly the same luminance, so the first attempt (emerald/orange/red) collapsed amber and red under deuteranopia (ΔE 0.018). Separation comes from the blue–yellow axis (teal) and from a darker danger. Status meaning should not change with the brand.
- **CVD and "disabled ≠ secondary" gates are my own heuristics** (OKLab ΔE ≥ 0.08 per pair; secondary text ≥ 1.8× the disabled contrast). WCAG gives no number; both are stated in current.md.
- **Missing roles live in separate `@ext` blocks** so DoD 2 (set equal to index.css) holds and the main blocks can be dropped over the app as-is. They are contrast-checked but cannot show in captures until components use them.
- **"Current dark" is Chromium's auto dark mode** (`Emulation.setAutoDarkModeOverride`), i.e. what a user forcing dark pages sees today. axe is not run on it: it reads CSS, while auto dark recolours at paint time, so its numbers would repeat the light ones (marked n/a).
- **Option B primary moved from `#1d4ed8` to `#1e40af`**: axe on the render found the inventory chip count (white at 75 % opacity) at 4.48:1 — a translucency the token pairs cannot see. This is why every render also runs axe.
- **Light-patch scan ignores fills that come from the palette's own tokens** (a light primary button on dark is intended); it found 0 fixed light patches on the three screens. The breaks listed in dark-mode.md come from the CSS literals, the shadows and native controls, in states the captures do not reach (hover, modals, date pickers).
- **New findings for T137**: `--c-primary` doubles as heading/link text (visible only with a non-navy primary: B turns the leaflet headings blue); `--c-error` is undefined, so `.phaseError` always uses the literal `#e53e3e`; `theme-color` `#1a1a2e` is no token and the manifest `background_color` is white.
