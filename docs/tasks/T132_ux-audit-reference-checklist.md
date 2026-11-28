# T132 — Auditoría UX: marco de referencia y lista de comprobación

## Context

Plan: [docs/plans/frontend-ux-audit.md](../plans/frontend-ux-audit.md),
sección «Pass 1 — Reference framework».

La auditoría puntúa cada hallazgo contra una guía concreta. Antes de mirar
pantallas hace falta esa vara de medir: una **lista de comprobación única**,
con fuentes actuales y verificadas, adaptada a Nudge (PWA móvil, usuarios que
incluyen **personas mayores**, WCAG 2.2 AA obligatorio). Las tareas T135, T136
y T137 la usan; los IDs de sus ítems son los que citarán los hallazgos.

Esta tarea **no toca el código de la app** ni el repositorio fuera de
`docs/plans/` (gitignored).

**Dependencies**: None.

## Objective

Dejar en `docs/plans/frontend-ux-audit/checklist.md` una lista de comprobación
en español, agrupada por tema, en la que cada ítem tiene ID, criterio
verificable, umbral numérico cuando existe, fuente con URL y cómo se comprueba
(automático en T134, en dispositivo en T135 o revisión experta en T137).

## Step 1 — Investigar las fuentes (versiones actuales)

Consultar las fuentes primarias, no resúmenes de terceros, y anotar la versión
y la fecha de consulta:

| Fuente | Qué extraer |
|--------|-------------|
| NN/g — 10 Usability Heuristics | Las 10 heurísticas y la escala de severidad 0–4 de Nielsen |
| W3C — WCAG 2.2 (Recommendation) + «Understanding» | Criterios A/AA aplicables a una PWA: 1.3.x, 1.4.1, 1.4.3, 1.4.4, 1.4.10, 1.4.11, 1.4.12, 1.4.13, 2.1.1, 2.4.3, 2.4.6, 2.4.7, 2.4.11, 2.5.1, 2.5.2, 2.5.3, 2.5.7, 2.5.8, 3.2.x, 3.3.1–3.3.3, 3.3.7, 3.3.8, 4.1.2, 4.1.3 |
| Material Design 3 (m3.material.io) | Tamaño mínimo de objetivo (48 dp), roles de color (primary/on-primary/container/surface/error…), escala tipográfica, *state layers* (hover/pressed/disabled), estados deshabilitados |
| Apple HIG | Objetivo 44 pt, Dynamic Type y tamaños de texto base, convenciones de navegación |
| Laws of UX (lawsofux.com) | Fitts, Hick, Jakob, proximidad, región común, Doherty (≤ 400 ms) |
| NN/g + W3C WAI — usuarios mayores | Tamaño de texto de cuerpo, contraste, etiquetas frente a iconos solos, gestos, tolerancia a errores |
| Zona del pulgar (Hoober / estudios de alcance) | Zonas fáciles/difíciles en móviles de 6–7" |

Usar `WebSearch` para localizar la página vigente y el agente `web-fetch` para
leerla. Si una fuente no carga, usar otra primaria (p. ej. la *Understanding*
de W3C en vez de un blog) y anotarlo.

## Step 2 — Redactar la lista

`docs/plans/frontend-ux-audit/checklist.md`, en español, con esta forma:

```markdown
## A. Accesibilidad (WCAG 2.2 AA — obligatorio)

| ID | Criterio | Umbral | Fuente | Cómo se comprueba |
|----|----------|--------|--------|-------------------|
| A-01 | Contraste de texto normal | ≥ 4.5:1 | WCAG 1.4.3 (URL) | Automático (T134: axe + matriz de tokens) |
| A-07 | Gestos de arrastre con alternativa de un toque | — | WCAG 2.5.7 (URL) | Dispositivo (T135) + revisión |
```

Grupos mínimos: **A** Accesibilidad · **H** Heurísticas de Nielsen (una fila
por heurística, con qué buscar en Nudge) · **T** Táctil y gestos · **TY**
Tipografía · **C** Color y roles · **CO** Coherencia de componentes ·
**F** Formularios y errores · **N** Navegación y arquitectura ·
**M** Usuarios mayores · **D** Escritorio y modo oscuro.

Reglas:
- Cada ítem es **verificable** (un número, un sí/no observable), nunca
  «es intuitivo».
- Donde M3 y HIG difieren (48 dp frente a 44 pt), anotar ambos y fijar la
  **meta de Nudge**: AA (24 px) como mínimo obligatorio y 44 px como meta de
  usabilidad, según el plan.
- Añadir una sección final **«Escala de severidad»**: Nielsen 0–4, y la regla
  del plan «todo fallo de WCAG AA es ≥ 3».
- Añadir **«Decisiones previas de diseño»**: las de
  `docs/plans/mobile-routines-visual-polish.md` y
  `docs/plans/inventory-at-scale.md` (tabla «Decisions confirmed with user»)
  que la auditoría debe respetar o cuestionar de forma explícita.

## Step 3 — Fuentes

Sección «Fuentes» al final: URL, título, versión/fecha de la página y fecha
de consulta (2026-11-xx). Ningún ítem sin fuente.

## DoD — Definition of Done

1. Existe `docs/plans/frontend-ux-audit/checklist.md`:
   `test -s docs/plans/frontend-ux-audit/checklist.md`.
2. Contiene los 10 grupos: `grep -cE "^## (A|H|T|TY|C|CO|F|N|M|D)\. " docs/plans/frontend-ux-audit/checklist.md` = 10.
3. Las 10 heurísticas de Nielsen tienen fila: `grep -cE "^\| H-(0[1-9]|10) " …` = 10.
4. Los criterios WCAG 1.4.3, 1.4.11, 2.5.7 y 2.5.8 aparecen:
   `grep -oE "(1\.4\.3|1\.4\.11|2\.5\.7|2\.5\.8)" … | sort -u | wc -l` = 4.
5. Todo ítem tiene fuente: ninguna fila de tabla de ítems con la columna
   Fuente vacía (`grep -E "^\| [A-Z]+-[0-9]+ .*\|\s*\|\s*[^|]*\|$"` vacío).
6. Existen las secciones «Escala de severidad», «Decisiones previas de diseño»
   y «Fuentes».
7. `git status --short` no muestra cambios nuevos fuera de lo que ya hubiera
   (`docs/plans/` y `docs/tasks/` están ignorados).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Grupos | `grep -E "^## " docs/plans/frontend-ux-audit/checklist.md` | `evidence/T132/sections.txt` | los 10 grupos + Escala + Decisiones + Fuentes |
| 2 | Heurísticas y WCAG clave | greps del DoD 3 y 4 | `evidence/T132/coverage.txt` | 10 y 4 |
| 3 | Ítems sin fuente | grep del DoD 5 | `evidence/T132/no_source.txt` | vacío |
| 4 | Recuento | `grep -cE "^\| [A-Z]+-[0-9]+ " docs/plans/frontend-ux-audit/checklist.md` | `evidence/T132/count.txt` | ≥ 50 ítems |
| 5 | Árbol | `git status --short` | `evidence/T132/git_status.txt` | sin ficheros nuevos de esta tarea |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/plans/frontend-ux-audit/checklist.md` | CREATE |

## Execution evidence

**Date**: 2026-11-18
**Branch**: `feat/add-lot-entry-modes` (the uncommitted PR #105 `/fix` changes are present; this task adds nothing to the repo tree)
**Modified files**:
- `docs/plans/frontend-ux-audit/checklist.md` — CREATED (gitignored): 98 items in 10 groups, severity scale, prior design decisions, sources.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Checklist exists | `docs/tasks/evidence/T132/exists.txt` | PASS |
| 2 | The 10 groups + Escala + Decisiones + Fuentes | `docs/tasks/evidence/T132/sections.txt` | PASS (10 groups, 13 sections) |
| 3 | 10 Nielsen heuristics, WCAG 1.4.3/1.4.11/2.5.7/2.5.8 | `docs/tasks/evidence/T132/coverage.txt` | PASS (10 and 4) |
| 4 | No item without a source | `docs/tasks/evidence/T132/no_source.txt` | PASS (0 rows) |
| 5 | Item count ≥ 50 | `docs/tasks/evidence/T132/count.txt` | PASS (98) |
| 6 | Every cited source key is defined (extra check) | `docs/tasks/evidence/T132/source_keys.txt` | PASS (empty) |
| 7 | No new repo files from this task | `docs/tasks/evidence/T132/git_status.txt` | PASS (only the 9 pre-existing `/fix` files) |

### Design decisions

- **Target-size goal 44 px**, AA floor 24 px (2.5.8 with its spacing exception). M3 says 48 dp and HIG 44 pt (28 pt minimum); the plan fixed 44 px as Nudge's usability goal.
- **Body text ≥ 16 px rests on M3 (body-large 16) and HIG (17 pt)**, not on NN/g: the "16 pt for seniors" attributed to NN/g is not in the 2019 article, which is qualitative.
- **M3 disabled opacities (38 % / 12 %) are not used as a threshold**: m3.material.io is JavaScript-rendered and no readable page confirmed them. C-04/C-05 require distinguishability without a number.
- **Thumb zone uses Hoober 2013** plus his centre-preference note; the claim that he retracted the chart in 2022 was only found second-hand.
- **Already flagged tension for T137**: the 10 px bottom-bar label shown only on the active tab (decision in `mobile-routines-visual-polish.md`) conflicts with TY-02, N-04 and M-03.
