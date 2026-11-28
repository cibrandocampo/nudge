# T098 — Regenerar los screenshots de inventario

## Context

`docs/screenshots/inventory.png` muestra la pantalla vieja: cuatro bloques de
alerta y tarjetas de producto con desglose de lotes. Tras esta serie no existe
nada de eso. El README y la landing (`site/`) consumen esos screenshots — la
landing los copia desde `docs/screenshots` en un hook de prebuild — así que
ambos publicarían una pantalla que el producto ya no tiene.

La serie T085-T089 hizo exactamente este trabajo y sirve de referencia
directa: `e2e/screenshots.js` es el script de captura y T087 documenta el
procedimiento y sus trampas.

Plan: `docs/plans/inventory-at-scale.md` (consecuencia no prevista en el plan,
añadida al crear las tareas).

**Dependencies**: T097.

## Objective

Los screenshots publicados muestran la pantalla de inventario real, y ningún
texto del README ni de la landing describe la versión anterior.

## Step 1 — Auditar qué screenshots caduca la serie

`inventory.png` es el evidente. Revisa **los trece** por si alguno más incluye
la lista de inventario o alguna de sus piezas:

```
conflict-modal  dashboard  dashboard-sharing  history  inventory
login  lot-selection  new-routine  offline-banner  routine-detail
scan-lot  settings  shared-dashboard  stock-detail
```

`stock-detail` cambia también: T095 le añade el botón de alfiler.

Deja escrita la lista de los que hay que recapturar antes de tocar nada.

## Step 2 — Comprobar que la seed muestra lo nuevo

Los escenarios de la seed tienen que dar lugar a una captura que enseñe lo que
la serie aporta: suficientes productos para que la lista compacta se entienda,
al menos un producto en atención para que el banner tenga contenido, y al
menos uno fijado para que Destacados aparezca.

Si la seed actual no produce eso, ajústala — es exactamente lo que hizo T085
antes de capturar. **No** montes un estado a mano en el navegador: la captura
tiene que ser reproducible desde la seed.

Recuerda que no hace falta pedir confirmación para ejecutar comandos de seed.

## Step 3 — Capturar

Con el stack de dev levantado y la seed cargada, ejecuta el script de capturas
(`e2e/screenshots.js`, `npm run screenshots` dentro del contenedor de e2e).

**La trampa de la rama**, que gobernó T087: captura desde un árbol que
contenga exactamente lo que se va a publicar. Si hay ramas sin fusionar que
cambien la UI, no deben estar presentes.

## Step 4 — Revisar una por una

No des por buena una captura porque el script terminó en verde. Ábrelas y
comprueba que cada una muestra lo que pretende: el banner plegado se ve como
banner y no como una línea perdida, los chips no salen cortados, la fila
compacta se lee.

## Step 5 — README y landing

- `README.md`: si el texto describe la pantalla de inventario, actualízalo. La
  serie añade buscador, filtros y destacados, que son argumento de producto y
  probablemente merecen mención.
- `site/`: revisa que ningún copy describa la lista vieja. Compila para
  verificar que el prebuild recoge los screenshots nuevos — es Astro 7 +
  Tailwind 4 y **no está en el compose de dev**, así que se construye en un
  one-off de `node:24-alpine`:

```
docker run --rm -v "$PWD/site":/app -w /app node:24-alpine sh -c 'npm ci && npm run build'
```

`npm run build` encadena copy-screenshots → astro check → astro build.

## DoD — Definition of Done

1. La lista del paso 1 está escrita y todos los screenshots que incluía están recapturados.
2. `inventory.png` muestra el banner de alertas, el buscador con chips, la sección de destacados y filas compactas.
3. `stock-detail.png` muestra el botón de alfiler.
4. Cada captura revisada visualmente una por una, no solo generada.
5. El texto del README no describe la pantalla anterior.
6. `site/` compila y su build recoge los screenshots nuevos.
7. Las capturas se hicieron desde un árbol sin ramas de UI sin fusionar.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Árbol limpio | `git status --porcelain ; git log --oneline -1` | `tree_state.txt` | Sin cambios de UI sin fusionar |
| 2 | Capturas regeneradas | `ls -la docs/screenshots/` | `screenshots_ls.txt` | Fechas actualizadas en las de la lista |
| 3 | Inventario nuevo | Revisión visual de `docs/screenshots/inventory.png` | `inventory.png` | Banner, buscador, chips, destacados y filas compactas visibles |
| 4 | Detalle con alfiler | Revisión visual de `docs/screenshots/stock-detail.png` | `stock-detail.png` | El alfiler se ve |
| 5 | Landing compila | `docker run --rm -v "$PWD/site":/app -w /app node:24-alpine sh -c 'npm ci && npm run build' 2>&1 \| tail -15` | `site_build.txt` | Build correcto |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/screenshots/inventory.png` | MODIFY |
| `docs/screenshots/stock-detail.png` | MODIFY |
| `docs/screenshots/*.png` | MODIFY (los que salgan de la auditoría del paso 1) |
| `README.md` | MODIFY (si describe la pantalla vieja) |
| `site/src/**` | MODIFY (si el copy describe la pantalla vieja) |
| `backend/apps/routines/management/commands/` | MODIFY (seed, solo si el paso 2 lo exige) |

## Execution evidence

**Date**: 2026-08-11

**Modified files**:
- `backend/apps/core/management/commands/seed.py` — three stocks pinned for `cibran`
  (`metformin`, `hidroferol`, `pump_cannulas`), `UserStockPin` added to the imports and to
  the wipe block. Without this the Destacados section — a headline feature of the series —
  would have been absent from the capture.
- `docs/screenshots/*.png` — all fourteen regenerated; eleven changed.
- `README.md` — a feature bullet for finding things at twenty items.
- `site/src/pages/index.astro` — two `alt` texts corrected; one claimed the list showed
  per-lot expiry dates, which moved to the detail page in T092.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Captured from the tree that will publish; no unmerged UI branch | `evidence/T098/tree_state.txt` | PASS |
| 2 | All fourteen regenerated; eleven changed, three byte-identical | `evidence/T098/changed.txt`, `screenshots_ls.txt` | PASS |
| 3 | `inventory.png` shows search, chips, banner, Destacados and compact rows | `evidence/T098/inventory.png` | PASS |
| 4 | `stock-detail.png` shows the pin, filled because Metformin is pinned | `evidence/T098/stock-detail.png` | PASS |
| 5 | Landing builds; prebuild picked up the fresh screenshots and the new copy | `evidence/T098/site_build.txt` | PASS |
| 6 | Backend suite still green after the seed change: 759 tests, OK | (re-run inline, see notes) | PASS |
| 7 | Seed pins are per user — maria's inventory is unaffected | (API check, see notes) | PASS |

Verified through the API before capturing: `cibran pinned: ['Hidroferol drops',
'Insulin pump cannulas', 'Metformin 850mg']`, `maria pinned: []`. The landing's
`inventory.png` is byte-identical across `docs/screenshots` → `site/public` → `site/dist`,
so the prebuild hook did copy the new file rather than serving a cached one.

### Design decisions

- **The seed needed three pins, and that is in scope.** The section only renders when
  something is pinned, so an unpinned fixture would have published a screenshot missing the
  feature. Three rather than the maximum of four, so it reads as a deliberate shortcut and
  not a filled quota, and chosen to span the states a row can show: one healthy with a
  consumption rate, one with a batch expiring soon, one out of stock.
- **Eleven screenshots changed, not the three the audit predicted.** The extra eight
  (dashboard, history, routine-detail, new-routine, conflict-modal, lot-selection,
  offline-banner, dashboard-sharing) are not inventory screens; they differ because the
  fixture's times are relative to the capture ("In 2h", "Overdue by 7 days") and the
  previous capture is weeks old. Checked visually rather than assumed — `dashboard.png`
  renders correctly, only the relative labels moved.
- **`scan-lot.png` was recaptured deliberately.** The audit flagged it because it is taken
  on the stock detail page: the scanner modal covers the middle, but the header behind it
  now carries the pin button, which is visible in the new capture.
- **The backend suite was re-run after touching the seed.** `manage.py test` exercises the
  seed command, so a fixture change is a code change like any other: 759 tests, OK.
- **The README gained a bullet rather than a rewrite.** Its feature list describes stock
  *behaviour*, which the series did not change; what it lacked was any mention that the
  inventory is now navigable at scale, which is the whole point of T090–T096.
- **`site/public/screenshots/` and `site/dist/` are gitignored**, so the only tracked site
  change is the copy in `index.astro` — the build output is reproducible from
  `docs/screenshots` by the prebuild hook.
