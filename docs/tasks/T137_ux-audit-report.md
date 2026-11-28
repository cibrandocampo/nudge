# T137 — Auditoría UX: informe final y propuesta de planes de mejora

## Context

Plan: [docs/plans/frontend-ux-audit.md](../plans/frontend-ux-audit.md),
sección «Synthesis — the report».

T132–T136 dejan la vara de medir, las capturas, las mediciones, las notas del
dispositivo y la evaluación de la paleta. Esta tarea las convierte en lo que el
usuario va a leer y decidir: **hallazgos priorizados con evidencia**, un top 10,
las opciones de paleta y una propuesta de cómo repartir las mejoras en planes.

El informe está en **español**. Se publica como **página privada de claude.ai**
con capturas, y también queda en Markdown en `docs/plans/`. No se arregla nada:
cada problema es un hallazgo.

**Dependencies**: T133, T134, T135, T136 (y por tanto T132).

## Objective

`docs/plans/frontend-ux-audit-report.md` y la página publicada, con todos los
hallazgos en el formato del plan, el top 10, la sección de paleta y modo oscuro
y los planes de mejora propuestos, listos para que el usuario apruebe cuáles se
hacen.

## Step 1 — Extraer los hallazgos

Recorrer en este orden y anotar cada problema una sola vez (fusionar los
duplicados entre fuentes y conservar todas las evidencias):

1. `measurements/SUMMARY.md` y los JSON (axe, contraste, objetivos, CSS, escala);
2. `device/NOTES.md` (todo ⚠️ y ❌);
3. `palette/current.md` y `dark-mode.md`;
4. revisión experta de las capturas de `screens/` contra cada grupo de
   `checklist.md` (H, CO, F, N, M y D sobre todo, que no se miden solos).

Formato de cada hallazgo (el del plan):

```markdown
### UX-012 — Los botones de icono parecen deshabilitados

| Campo | |
|---|---|
| Dónde | `.btnIcon` (buttons.module.css) — Producto (pin), Historial (notas)… |
| Evidencia | ![](frontend-ux-audit/screens/product__detail__m412.png) contraste del icono 2.56:1 |
| Guía | C-04, H-04, WCAG 1.4.11 |
| Severidad | 3 |
| Esfuerzo | S |
| Propuesta | … (diseño, no código) |
```

Reglas:
- Todo fallo WCAG AA tiene **severidad ≥ 3** (regla del plan).
- Si un hallazgo contradice una **decisión previa** (sección de la lista de
  comprobación), decirlo y citar la decisión y su plan.
- Los hallazgos ya corregidos en el `/fix` sin commitear del PR #105 (botones
  de entrada de lote, pin, etiqueta de grupo, chips de uno en uno, «Añadir lote»
  fuera de la tabla) se listan aparte como «corregido, pendiente de publicar».

## Step 2 — Priorizar

- Puntuación = severidad × alcance (número de pantallas afectadas, 1–3) ÷
  esfuerzo (S = 1, M = 2, L = 3).
- **Top 10** al principio del informe, con una línea por hallazgo y enlace a su
  ficha.

## Step 3 — Paleta y modo oscuro

Sección propia: resumen de `palette/current.md`, las opciones A/B(/C) con su
rejilla de capturas claro/oscuro, la tabla de contraste de cada opción y una
**recomendación razonada**. La decisión es del usuario: el informe recomienda,
no elige.

## Step 4 — Planes de mejora propuestos

Agrupar los hallazgos en planes candidatos, cada uno con su objetivo, los
hallazgos que cierra, sus dependencias y el tamaño (S/M/L). Orientación, a
validar con los datos:

- tokens y escala tipográfica (base de casi todo lo demás);
- botones y objetivos táctiles (reducir variantes de `buttons.module.css`);
- paleta y modo oscuro (según la opción elegida);
- gestos y alternativas (WCAG 2.5.7), y su relación con T130 (deslizar para
  consumir), que está pendiente;
- formularios, errores y teclado;
- accesibilidad en CI (añadir axe a la E2E), si los datos lo justifican.

Indicar en qué orden conviene hacerlos y qué tareas pendientes (T124–T131) se
ven afectadas.

## Step 5 — Escribir y publicar

1. `docs/plans/frontend-ux-audit-report.md` con: resumen ejecutivo (5–8 líneas),
   metodología (enlace a la lista de comprobación, dispositivos y anchos), top
   10, hallazgos por tema, paleta y modo oscuro, planes propuestos y anexos
   (cifras de T134).
2. La página: cargar el skill `artifact-design` antes de escribirla. Construirla
   en HTML a partir del informe (no transcribir el Markdown), con las capturas
   como ficheros del artefacto (`files`) y redimensionadas para no pasar de
   16 MB en total. Diseño legible en móvil. Publicarla con la herramienta
   Artifact (privada) y anotar la URL en el informe Markdown.
3. Las capturas solo muestran datos de la semilla (personas y productos
   ficticios). Comprobarlo antes de publicar: ningún dato personal real.

## DoD — Definition of Done

1. `docs/plans/frontend-ux-audit-report.md` existe con las secciones: Resumen,
   Metodología, Top 10, Hallazgos, Paleta y modo oscuro, Planes propuestos,
   Anexos (`grep -cE "^## " …` ≥ 7).
2. Todo hallazgo tiene los siete campos del formato: ningún bloque `### UX-` sin
   las filas Dónde/Evidencia/Guía/Severidad/Esfuerzo/Propuesta (comprobado
   con un script que cuenta filas por bloque).
3. Todo ID de guía citado existe en `checklist.md` (ningún huérfano).
4. Toda imagen enlazada existe (`grep -oE "\]\([^)]+\.png\)"` → `test -f` por cada una).
5. Ninguna violación axe de impacto `serious`/`critical` de T134 queda sin
   hallazgo: cada id de regla de esas aparece en algún hallazgo.
6. Todo hallazgo con guía WCAG tiene severidad ≥ 3.
7. Top 10 con exactamente 10 filas, cada una enlazada a un hallazgo existente.
8. La página está publicada: la URL de claude.ai consta en el informe y la
   herramienta Artifact devolvió éxito; total de ficheros publicados < 16 MB.
9. `git status --short` sin ficheros nuevos de esta tarea.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Secciones | `grep -E "^## " docs/plans/frontend-ux-audit-report.md` | `evidence/T137/sections.txt` | las 7 |
| 2 | Formato de hallazgos | script del DoD 2 | `evidence/T137/findings_format.txt` | 0 incompletos |
| 3 | IDs e imágenes | comprobaciones del DoD 3 y 4 | `evidence/T137/refs.txt` | sin huérfanos ni imágenes rotas |
| 4 | Cobertura axe | comprobación del DoD 5 | `evidence/T137/axe_coverage.txt` | todas cubiertas |
| 5 | Severidad WCAG | comprobación del DoD 6 | `evidence/T137/wcag_severity.txt` | 0 por debajo de 3 |
| 6 | Publicación | URL + tamaño total de los ficheros publicados | `evidence/T137/publish.txt` | URL presente, < 16 MB |
| 7 | Árbol | `git status --short` | `evidence/T137/git_status.txt` | sin ficheros nuevos |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/plans/frontend-ux-audit-report.md` | CREATE |
| `<scratchpad>/ux-audit/report/index.html` (+ capturas redimensionadas) | CREATE (fuente de la página publicada) |

## Execution evidence

**Date**: 2026-11-18
**Branch**: `feat/add-lot-entry-modes` (uncommitted PR #105 `/fix` changes present; this task adds nothing to the repo tree)
**Published page**: https://claude.ai/artifact/RT8mx6nKG8DZboaB6YS1m8 (private)
**Modified files** (all gitignored or outside the repo):
- `docs/plans/frontend-ux-audit-report.md` — CREATED: summary, methodology, top 10, 41 findings by theme (+ what works, + fixed-pending-publish), palette and dark mode with recommendation, 8 proposed plans with order and impact on T124–T131, annexes.
- `docs/plans/frontend-ux-audit/tools/report_page.mjs` — CREATED: builds the published page from the Markdown (same content, no hand transcription) and the resized JPEG captures. Source copy also in the session scratchpad (`ux-audit/report/`).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | The 7 sections | `docs/tasks/evidence/T137/sections.txt` | PASS (7) |
| 2 | Every finding has the 7 fields | `docs/tasks/evidence/T137/findings_format.txt` | PASS (41 findings, 0 incomplete) |
| 3 | Cited checklist IDs exist | `docs/tasks/evidence/T137/refs.txt` | PASS (76 IDs, 0 orphans) |
| 4 | Linked images exist | `docs/tasks/evidence/T137/refs.txt` | PASS (48 links, 0 missing) |
| 5 | Every serious/critical axe rule has a finding | `docs/tasks/evidence/T137/axe_coverage.txt` | PASS (6/6) |
| 6 | WCAG findings have severity ≥ 3 | `docs/tasks/evidence/T137/wcag_severity.txt` | PASS (0 below 3) |
| 7 | Top 10: exactly 10 rows, linked to existing findings | `docs/tasks/evidence/T137/wcag_severity.txt` | PASS |
| 8 | Page published, URL in report, < 16 MB | `docs/tasks/evidence/T137/publish.txt` | PASS (1.54 MB, 41 files) |
| 9 | No new repo files | `docs/tasks/evidence/T137/git_status.txt` | PASS (only the 9 pre-existing `/fix` files) |

### Design decisions

- **Scoring and ties**: score = severity × reach ÷ effort; nine findings tie at 9 and six at 6, so ties go WCAG failures first, then ID order. UX-038 (scanner without close), UX-020, UX-027 and UX-019 are listed under the top 10 as severity-3 items to keep in view.
- **UX-020 is already planned** by T128/T129; the report says so instead of proposing a new plan for it.
- **Palette recommendation: A** (cheapest, keeps identity, closes every contrast failure), with B's affordance advantage stated; the decision is left to the user.
- **Privacy before publishing**: the seed profile uses the user's real name, so its one appearance (change-password capture) is blurred; real-phone captures are cropped below the Android status bar (notification icons). Emulated Settings captures are not published.
- **No Python/Node on the host**: page build in `nudge-e2e` (sharp), report checks with the `nudge-dev-backend` image's Python (`--entrypoint python`, its default entrypoint waits for the DB).

### Revision after user review (2026-11-18, page version 2)

- **UX-012 reworked** with the user: Spotify's bar measured on the phone (all four tabs labelled ~11–12 px, ~26 px icons, gradient), four variants rendered over Nudge with `tools/nav.mjs` (`frontend-ux-audit/nav/`), proposal V2 (26 px icons, all labels 12 px, pill on the active icon, translucent blurred bar) with its condition: bar opacity ≥ 88 % and palette A's `#575c75` (5.43:1 worst case; current grey 3.98:1). Moved to P2.
- **Palette reference** added: `palette/PALETTE.md`, generated by `tools/palette_doc.mjs` from `options.css` + `options_contrast.json` (34 roles, 8 families, use / never-for / A light-dark / contrast / today, then B and C). Report section «Paleta propuesta: colores y usos»; page section «Colores» with swatches.
- **UX-042, UX-043, UX-044** found by the user on the phone (adb reverse lost → app served from SW cache): stacked sticky banners overlap; the leaflet reads as an error offline; SW cache fallbacks (200) flip reachability to true (`api/client.js` `setReachable(true)` on any non-5xx; `X-From-Cache` only set for gateway errors), which makes the banner flicker and the official-name offer reappear. New plan row F (immediate `/fix`). Top 10 recomputed: UX-042 in, UX-005 out (tie-break), UX-044 listed below.
- Checks re-run: `docs/tasks/evidence/T137/report_checks_v2.txt` (44 findings, 0 incomplete, 0 orphans, 0 missing images, axe 6/6, 0 WCAG below 3, top 10 = 10).
