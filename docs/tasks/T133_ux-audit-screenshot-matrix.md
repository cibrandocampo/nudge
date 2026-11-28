# T133 — Auditoría UX: matriz de capturas de todas las pantallas

## Context

Plan: [docs/plans/frontend-ux-audit.md](../plans/frontend-ux-audit.md),
sección «Pass 2 — Screen inventory and screenshot matrix».

La auditoría necesita ver **cada ruta y cada estado relevante** en tres anchos
(360, 412 y 1280 px), de forma reproducible. Esta tarea escribe el script que
recorre la app y guarda las capturas; T134 reutiliza su navegación para medir.

No se modifica nada del repositorio. El script vive en el scratchpad de la
sesión y se ejecuta en la imagen `nudge-e2e` montándolo **dentro de `/e2e`**
(MEMORY: «Ad-hoc browser checks»; un script bajo `/work` falla con
`ERR_MODULE_NOT_FOUND`). Las capturas quedan en
`docs/plans/frontend-ux-audit/screens/` (gitignored).

**Dependencies**: None.

## Objective

Un script `capture.mjs` que, partiendo de la semilla, produzca la matriz de
capturas completa y un índice `screens/INDEX.md` que liste cada captura con su
pantalla, estado, ancho e idioma.

## Step 1 — Preparar el entorno

1. Stack de desarrollo arriba:
   `docker compose --env-file .env -f dev/docker-compose.yml up -d` y
   `curl -s -o /dev/null -w '%{http_code}' http://localhost:15173/` → `200`.
2. Imagen al día: `docker build -f e2e/Dockerfile -t nudge-e2e ./e2e`.
3. Semilla limpia antes de capturar (estados reproducibles):
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py seed`.
   No lanzar la suite E2E mientras se captura: comparte la base de datos.
4. Zona horaria fija: contexto con `timezoneId: 'Europe/Madrid'`, `locale: 'es-ES'`.

## Step 2 — Escribir `capture.mjs`

En `<scratchpad>/ux-audit/capture.mjs`. Reutilizar las técnicas que ya
funcionan en el repo, **leyéndolas, sin importarlas desde fuera de `/e2e`**:

- Login: `e2e/tests/helpers/session.js` (`loginAs`: Email → Continuar →
  Contraseña → Entrar; usar selectores por placeholder o `type`, porque la UI
  está en español).
- Estados sin conexión y modal de conflicto: los *hooks*
  `__NUDGE_REACHABILITY_*` que usa `e2e/screenshots.js` (solo en el servidor de
  desarrollo).
- Escáner: la cámara falsa (Y4M) de `e2e/screenshots.js`.
- Usuarios: `cibran@nudge.test` (principal) y `maria@nudge.test` (vista de
  destinatario de un elemento compartido); contraseña `change-me`.

Anchos:

| Nombre | Viewport | Contexto |
|--------|----------|----------|
| `s360` | 360×780 | `isMobile: true, hasTouch: true, deviceScaleFactor: 2` |
| `m412` | 412×915 | `devices['Pixel 7']` |
| `d1280` | 1280×800 | escritorio, sin táctil |

Nombre de fichero: `<area>__<estado>__<ancho>[__<idioma>].png`, p. ej.
`product__add-lot-form__m412.png`. Captura de **página completa**
(`fullPage: true`) salvo modales y *toasts*, que se capturan en el viewport.

## Step 3 — Cubrir pantallas y estados

Como mínimo, la tabla del plan:

| Área | Estados |
|------|---------|
| `login` | paso email, paso contraseña, error de credenciales |
| `today` | con rutinas pendientes/vencidas/al día, vacío (usuario sin rutinas: `laura@nudge.test` si no tiene; si no, documentar el estado como no alcanzable), modal de fecha (`LogDateModal`), modal de selección de lote, badge de pendientes de sincronizar (offline + acción encolada) |
| `routine` | detalle, formulario nuevo, formulario editar con fases, modal de compartir |
| `inventory` | lista con grupos y fijados, búsqueda con resultados y sin resultados, chip de filtro activo, banner de alertas plegado y desplegado |
| `product` | detalle con datos regulatorios (hidroferol), sin datos regulatorios, como destinatario (maria), tabla de lotes, entrada «Añadir lote», formulario abierto con «Más campos», escáner abierto, modal de consumo, selector de grupo, confirmación de borrar lote |
| `stock-form` | nuevo, editar |
| `groups` | página de grupos |
| `history` | lista, filtros, selector de rango de fechas, editor de notas |
| `settings` | página completa, modal de cambiar contraseña |
| `global` | banner offline, ruta bloqueada offline, *toast* de éxito y de error, `ConflictModal`, `ConfirmModal`, banner/hoja de instalación |

Cada estado en los tres anchos. Además, **en `m412` y en gl y en**
(`locale` + idioma de la app, cambiado desde Ajustes o por `localStorage`
según use la app) para: `today`, `inventory`, `product__detail`,
`product__add-lot-form`, `settings`.

Si un estado no se puede reproducir, no forzarlo con cambios en la app:
anotarlo en `INDEX.md` como «no alcanzable» con el motivo.

## Step 4 — Ejecutar e indexar

```bash
docker run --rm --network host \
  -v <scratchpad>/ux-audit/capture.mjs:/e2e/capture.mjs \
  -v "$PWD/docs/plans/frontend-ux-audit/screens":/work/out \
  -w /e2e nudge-e2e node /e2e/capture.mjs 2>&1 | tee docs/tasks/evidence/T133/capture_run.txt
```

El script escribe `screens/INDEX.md`: tabla «Fichero · Área · Estado · Ancho ·
Idioma · Notas», con los «no alcanzable» al final. Copiar `capture.mjs` a
`docs/plans/frontend-ux-audit/tools/capture.mjs` para que T134 y T136 lo
reutilicen (el scratchpad puede borrarse).

Revisar a ojo una muestra (al menos `today`, `product__detail` y un modal en
los tres anchos) con la herramienta de lectura de imágenes para confirmar que
la captura muestra lo que dice su nombre.

## DoD — Definition of Done

1. La ejecución termina sin errores no controlados: `grep -cE "Error|Timeout" evidence/T133/capture_run.txt` = 0, o cada uno corresponde a un «no alcanzable» documentado.
2. Las 10 áreas existen en los tres anchos:
   `for a in login today routine inventory product stock-form groups history settings global; do for w in s360 m412 d1280; do ls docs/plans/frontend-ux-audit/screens/${a}__*__${w}*.png >/dev/null 2>&1 || echo "FALTA $a $w"; done; done` vacío.
3. Capturas gl y en: `ls docs/plans/frontend-ux-audit/screens/*__m412__{gl,en}.png | wc -l` = 10.
4. `screens/INDEX.md` lista todos los PNG: número de filas de la tabla = `ls screens/*.png | wc -l`.
5. `docs/plans/frontend-ux-audit/tools/capture.mjs` existe.
6. Árbol del repo limpio: `git status --short` sin ficheros nuevos de esta tarea (en especial, nada vacío y de root en `e2e/`).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Ejecución | `docker run … node /e2e/capture.mjs` (Step 4) | `evidence/T133/capture_run.txt` | sin errores no documentados |
| 2 | Cobertura | bucle del DoD 2 | `evidence/T133/coverage.txt` | vacío |
| 3 | Idiomas | comando del DoD 3 | `evidence/T133/locales.txt` | 10 |
| 4 | Índice | `wc -l` de filas de `INDEX.md` y `ls screens/*.png \| wc -l` | `evidence/T133/index_count.txt` | iguales |
| 5 | Revisión visual | lista de las capturas revisadas a ojo y qué se comprobó | `evidence/T133/visual_check.md` | ≥ 9 capturas, ninguna discrepancia |
| 6 | Árbol | `git status --short` | `evidence/T133/git_status.txt` | sin ficheros nuevos |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/plans/frontend-ux-audit/tools/capture.mjs` | CREATE |
| `docs/plans/frontend-ux-audit/screens/*.png` | CREATE |
| `docs/plans/frontend-ux-audit/screens/INDEX.md` | CREATE |

## Execution evidence

**Date**: 2026-11-18
**Branch**: `feat/add-lot-entry-modes` (uncommitted PR #105 `/fix` changes present; this task adds nothing to the repo tree)
**Modified files** (all gitignored):
- `docs/plans/frontend-ux-audit/tools/capture.mjs` — CREATED: 45 scenes × 3 widths in Spanish + 5 scenes in gl/en at m412, reseeding before each width and at the end.
- `docs/plans/frontend-ux-audit/screens/*.png` — CREATED: 137 screenshots.
- `docs/plans/frontend-ux-audit/screens/INDEX.md` — CREATED: one row per PNG, plus the "No alcanzables" table.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Run with no unhandled errors | `docs/tasks/evidence/T133/capture_run.txt`, `errors.txt` | PASS (0 FAIL/Error/Timeout lines; "137 screenshots, 0 failed scene runs, 3 known unreachable") |
| 2 | 10 areas × 3 widths | `docs/tasks/evidence/T133/coverage.txt` | PASS (0 missing) |
| 3 | gl + en captures | `docs/tasks/evidence/T133/locales.txt` | PASS (10) |
| 4 | INDEX lists every PNG | `docs/tasks/evidence/T133/index_count.txt` | PASS (137 rows = 137 files) |
| 5 | `tools/capture.mjs` exists | `docs/tasks/evidence/T133/tool.txt` | PASS |
| 6 | Visual check of ≥ 9 captures | `docs/tasks/evidence/T133/visual_check.md` | PASS (11 reviewed, 0 discrepancies) |
| 7 | Repo tree clean | `docs/tasks/evidence/T133/git_status.txt` | PASS (only the 9 pre-existing `/fix` files; no empty root-owned file in `e2e/`) |

### Design decisions

- **Spanish forced through the profile**: the seed gives cibran `language: "en"`, and Settings applies the profile language. The script PATCHes `/api/auth/me/` and sets `i18nextLng` per locale; the final reseed restores the seed's values.
- **`s360` uses Playwright's `Galaxy S8`** (360×740, Android UA) instead of a bare viewport: the install banner is shown by user agent, and a real small Android is the more faithful subject.
- **Three states recorded as not reachable**, without changing the app: a swipe frozen mid-gesture (→ T135), `GroupPickerModal` (unused by every page), and the install banner/sheet on desktop (hidden by design).
- **Script fixes found while running, none in the app**: offline buttons are `aria-disabled`, which Playwright refuses to click (`force: true` = the user's tap); offline, Settings in the nav is a button that only toasts, so the locked placeholder is reached with `pushState`; only single-box lots have a trash button.
- **The container writes as root**: the files were chowned back to the user afterwards; the script header documents it.
