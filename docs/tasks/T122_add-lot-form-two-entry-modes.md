# T122 — `AddLotForm`: elegir «Automático» o «Manual» antes del formulario

## Context

Plan: [docs/plans/add-lot-entry-mode.md](../plans/add-lot-entry-mode.md),
secciones «Decisions confirmed with user» y «Design proposal».

Hoy, en la página de producto, `AddLotForm`
(`frontend/src/components/AddLotForm.jsx`) empieza con un único botón «Añadir
lote» (`data-testid="add-lot-toggle"`). Al pulsarlo se despliega todo el
formulario, con un botón «Escanear la caja» (`scan-lot`) arriba y tres botones
abajo: Cancelar, «Guardar y añadir otro» (`add-and-another`) y «Añadir lote».
Problemas:

1. **Escanear cuesta dos pasos y un rodeo**: quien tiene la caja en la mano
   abre el formulario, mira campos que no va a escribir y pulsa escanear.
2. **«Guardar y añadir otro» no se entiende**: el usuario prefiere que el
   formulario se cierre al guardar.

La solución es preguntar *cómo* antes de enseñar *qué*: dos botones del mismo
peso, «Automático» (cámara) y «Manual», y el formulario solo aparece una vez
elegido el modo.

Estado actual del componente:
- `open: boolean` y `scannerOpen: boolean`;
- `keepOpenRef` para «Guardar y añadir otro»;
- `handleDecoded(raw)` rellena solo lo que trae el código, revela solo esos
  campos, aplica los bloqueos (caducado / serie duplicada) y devuelve `false`
  para rechazar una lectura sin tocar el estado;
- `handleSubmit`: `onSubmit` resuelve → se cierra; rechaza → se queda abierto
  con todo dentro;
- sin conexión, el botón se ve deshabilitado (`aria-disabled` + `.disabled`) y
  pulsarlo muestra el toast `offline.pageUnavailable`.

T121 ya dejó `i-qr-code` en el sprite, la comprobación de cámara en
`useScannerAvailable` y la prop `onManual` en `BarcodeScannerModal`.

**Dependencies**: T121.

## Objective

Al terminar, la sección empieza con el título «Añadir lote» y dos botones del
mismo peso: QR + «Automático» y lápiz + «Manual» (solo «Manual» si no hay
escáner). «Automático» abre la cámara directamente; una lectura aceptada abre el
formulario rellenado; cerrar la cámara vuelve a los dos botones; «Introducir a
mano» abre el formulario vacío. «Manual» abre el formulario vacío. El
formulario tiene Cancelar + «Guardar» y se cierra al guardar. Desaparecen el
botón de escanear dentro del formulario y «Guardar y añadir otro». Todo con
tests y traducido.

**Esta tarea rompe la E2E hasta T123** (cambian testids y el texto del botón de
enviar), y la CI ejecuta la E2E: no publiques T122 sola.

## Step 1 — Estado `mode`

Sustituye `open` y `scannerOpen` por un único
`mode: 'closed' | 'scanning' | 'form'`:

```
closed ──Automático──▶ scanning ──lectura aceptada──▶ form (rellenado)
   ▲                      │  └──cerrar / Esc──────────▶ closed
   │                      └──«Introducir a mano»──────▶ form (vacío)
   ├──────Manual──────────────────────────────────────▶ form (vacío)
   └──── Cancelar / guardado resuelto ◀──────────────── form
```

- **Cuidado con el orden de las llamadas del modal.** Al aceptar una lectura,
  `BarcodeScannerModal` llama a `onDecoded(raw)` y justo después a `onClose()`.
  `handleDecoded` pasa a `mode = 'form'`; el `onClose` del modal **no** puede
  devolverlo a `closed`. Usa una actualización funcional que solo cierre si
  seguimos escaneando: `setMode((m) => (m === 'scanning' ? 'closed' : m))`. Un
  test lo cubre (Step 6).
- **«Introducir a mano»** (`onManual` del modal): `mode = 'form'` con el
  formulario vacío. Una lectura rechazada nunca escribe en el formulario, así
  que no hay nada que arrastrar.
- **Guardar**: `onSubmit` resuelve → `close()` → `closed`; rechaza →
  `mode` sigue en `form` con todos los valores (el contrato de hoy).
- `close()` hace lo de hoy (resetear valores y `disclosure`) y pone `closed`.

El formulario rellenado tras un escaneo es **el mismo formulario** que el
manual: no hay componente de revisión aparte. `handleDecoded` no cambia en lo
que ya hace (valores, campos revelados, bloqueos); solo añade el paso a `form`.

## Step 2 — Entrada con dos botones

En `closed` (y detrás del modal en `scanning`):

- Un título «Añadir lote» (`inventory.addLot`, con el estilo de título de
  sección que use la página para «Lotes»).
- Debajo, en una fila, dos botones del **mismo peso visual siempre** (nada de
  destacar uno según el GTIN u otra propiedad):
  - `<Icon name="qr-code" />` + «Automático» (`inventory.addLotScan`),
    `data-testid="add-lot-scan"`;
  - `<Icon name="pencil" />` + «Manual» (`inventory.addLotManual`),
    `data-testid="add-lot-manual"`.
- Si `useScannerAvailable()` es `false`, solo se renderiza «Manual».
- Sin conexión: los dos se ven deshabilitados (`aria-disabled`, clase
  `buttons.disabled`, `title` con `offline.pageUnavailable`) y pulsar cualquiera
  muestra el toast `offline.pageUnavailable`, igual que el botón de hoy.

## Step 3 — Formulario

- Se quita el botón «Escanear la caja» (`scan-lot`) del formulario.
- Se quita «Guardar y añadir otro»: el botón `add-and-another`, `keepOpenRef` y
  la rama `keepOpen` de `handleSubmit`. El comentario de `close()` que habla de
  «save-and-continue» ya no aplica: reescríbelo.
- El botón de enviar dice «Guardar» (`common.save`) y, mientras guarda,
  «Añadiendo…» (`inventory.adding`), como hoy.
- Quedan: cantidad, caducidad, campos plegados + «Más campos», bloqueos,
  Cancelar + Guardar.
- `BarcodeScannerModal` se monta solo en `scanning` y recibe
  `onManual`.

## Step 4 — CSS (`AddLotForm.module.css`)

- La fila de dos botones y el título sustituyen a `.addLotToggle`.
- Los dos botones ocupan el **mismo ancho**, uno junto al otro, y se leen bien
  a 375 px (icono + texto sin cortar).
- Se borra `.scanBtn` y cualquier clase que deje de usarse (el guard de
  referencias de CSS Modules de la memoria del proyecto falla si una clase
  usada no existe; no deja clases huérfanas, revísalo a mano).

## Step 5 — i18n

En `frontend/src/i18n/{en,es,gl}.json`:

| Clave | en | es | gl |
|-------|----|----|----|
| `inventory.addLotScan` (nueva) | Automatic | Automático | Automático |
| `inventory.addLotManual` (nueva) | Manual | Manual | Manual |
| `inventory.addAndAnother` | **borrar** | **borrar** | **borrar** |
| `scan.button` | **borrar** | **borrar** | **borrar** |

`inventory.addLot` se queda (ahora es el título). Antes de borrar una clave,
comprueba con `grep -rn` que nadie más la usa.

## Step 6 — Tests

- `frontend/src/components/__tests__/AddLotForm.test.jsx`: reescribe la entrada
  y los flujos alrededor del modo; un concepto por test:
  - en `closed` se ven el título y los dos botones; sin escáner, solo «Manual»;
  - «Manual» → formulario vacío con Cancelar + Guardar y sin botón de escanear;
  - «Automático» → modal abierto sin formulario detrás;
  - lectura aceptada → formulario rellenado, **sigue abierto aunque el modal
    llame a `onClose` después** (el caso del Step 1);
  - cerrar el modal (sin lectura) → vuelve a los dos botones;
  - «Introducir a mano» → formulario vacío;
  - guardar resuelto → se cierra y vuelven los dos botones; guardar rechazado →
    se queda con los valores;
  - sin conexión, los dos botones dan el toast y no abren nada;
  - se borran los tests de «Guardar y añadir otro» y del botón de escanear del
    formulario; los demás (bloqueos, herencia de caducidad, cantidad por
    defecto, campos plegados) se adaptan a abrir por «Manual» o «Automático»
    y siguen probando lo mismo.
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx`: `add-lot-toggle` →
  `add-lot-manual` (o `add-lot-scan` en los casos de escaneo); `scan-lot` ya no
  existe (el escaneo empieza en `add-lot-scan`); el botón de enviar se busca por
  «Save».
- La cobertura de ramas no puede bajar del umbral (93): quitar ramas cubiertas
  obliga a cubrir las transiciones nuevas.

## DoD — Definition of Done

1. Tests afectados en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/AddLotForm.test.jsx src/pages/__tests__/StockDetailPage.test.jsx src/components/__tests__/BarcodeScannerModal.test.jsx`
2. `AddLotForm.jsx` sin líneas descubiertas.
3. Suite completa con cobertura y umbrales en verde
   (`--coverage.reportsDirectory=/tmp/coverage-t122`).
4. Lint y formato limpios.
5. Paridad i18n; `inventory.addLotScan` e `inventory.addLotManual` presentes;
   `inventory.addAndAnother` y `scan.button` ausentes en los tres idiomas.
6. Nada en `frontend/src` usa lo que se quitó:
   `grep -rnE "add-lot-toggle|'scan-lot'|add-and-another|addAndAnother|keepOpenRef|scan\.button" frontend/src` vacío.
7. Revisión en el navegador (dev, 375 px y 1280 px): los dos botones con el
   mismo ancho y legibles; «Manual» abre el formulario; Cancelar vuelve a los
   botones; guardar un lote cierra el formulario y el lote aparece. Capturas en
   la evidencia. (El escaneo real con cámara no se puede probar en headless;
   lo cubren los tests y T123.)

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | Comando del DoD 1 `2>&1` | `evidence/T122/unit.txt` | 0 failed |
| 2 | Cobertura de `AddLotForm.jsx` | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/AddLotForm.test.jsx src/pages/__tests__/StockDetailPage.test.jsx --coverage --coverage.reportsDirectory=/tmp/coverage-t122-files --coverage.include=src/components/AddLotForm.jsx 2>&1` | `evidence/T122/coverage_files.txt` | `Uncovered Line #s` vacío |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t122 2>&1` | `evidence/T122/coverage.txt` | umbrales superados |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T122/lint.txt` | exit 0 |
| 5 | i18n | `node -e` en el contenedor, como en T121, comprobando las dos claves nuevas presentes y las dos borradas ausentes | `evidence/T122/i18n.txt` | paridad `true`, claves como el DoD 5 |
| 6 | Restos | grep del DoD 6 | `evidence/T122/leftovers.txt` | vacío |
| 7 | Navegador | Script Playwright ad hoc (patrón de la memoria: `/e2e/x.mjs`) a 375 y 1280 px | `evidence/T122/visual/*.png` | lo descrito en el DoD 7 |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/AddLotForm.jsx` | MODIFY |
| `frontend/src/components/AddLotForm.module.css` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/components/__tests__/AddLotForm.test.jsx` | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-11-12
**Branch**: `feat/add-lot-entry-modes` (on top of T121, uncommitted — the series ships after T123)
**Modified files**:
- `frontend/src/components/AddLotForm.jsx` — `open` + `scannerOpen` → one `mode` (`closed | scanning | form`). Entry: `layout.sectionTitle` "Add batch" + `add-lot-scan` (qr-code, "Automatic", only when `useScannerAvailable()`) and `add-lot-manual` (pencil, "Manual"); both share disabled/`aria-disabled`/`title`/toast handling offline. `openForm` (default quantity → `form`), `startScan`, `closeScanner` (functional update: only `scanning → closed`). `handleDecoded` additionally sets `form`. The modal mounts only in `scanning` and gets `onManual={openForm}`. Removed the in-form scan button, "Save and add another", `keepOpenRef` and the `keepOpen` branch; submit says `common.save` / `inventory.adding`. Header, `close()` and `handleDecoded` comments rewritten.
- `frontend/src/components/AddLotForm.module.css` — `.entry`, `.entryButtons` (grid, `grid-auto-columns: 1fr` → equal widths, one button takes the row), `.entryBtn`; removed `.scanBtn` and `.addLotToggle`. JSX `s.*` ↔ CSS classes cross-checked: no orphans, none missing.
- `frontend/src/i18n/{en,es,gl}.json` — `inventory.addLotScan`, `inventory.addLotManual` added; `inventory.addAndAnother`, `scan.button` removed (grepped first: no other user in `frontend/src` or `e2e`).
- `frontend/src/components/__tests__/AddLotForm.test.jsx` — entry (heading, both buttons with their icons; only Manual without scanner); Manual → empty form with Cancel + Save and no scan button; offline refuses both (aria-disabled, title, toast, nothing opens); new describe "Automatic, the camera first": camera with no form behind, accepted read → prefilled form that survives the modal's `onClose` right after, close without read → buttons, "Enter it by hand" → empty form, saved scan → closed and the next open is clean. Removed the "Save and add another" block, the in-form scanner test and "does not blank a typed serial" (a scan can no longer follow typing). Every other test now opens via Manual or Automatic. Added "sends a typed serial for a product that has no lots yet" to keep the `stock.lots ?? []` branch covered. Stub modal gained `by hand` and `accept` (onDecoded then onClose, as the real modal does).
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx` — `add-lot-toggle` → `add-lot-manual`, toggle + `scan-lot` → `add-lot-scan`, submit by "Save"; "does not offer the camera" checks the entry; the partial-payload test scans from the entry (expiry stays empty); the unrecognised-code test asserts no form opens behind the camera.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests | `docs/tasks/evidence/T122/unit.txt` | PASS — 3 files, 224 passed |
| 2 | `AddLotForm.jsx` coverage | `docs/tasks/evidence/T122/coverage_files.txt` | PASS — 100/100/100/100, `Uncovered Line #s` empty |
| 3 | Full suite + thresholds | `docs/tasks/evidence/T122/coverage.txt` | PASS — 113 files, 2128 tests; 98.89 stmts / 97.42 branches |
| 4 | Lint + format | `docs/tasks/evidence/T122/lint.txt` | PASS — exit 0 |
| 5 | i18n | `docs/tasks/evidence/T122/i18n.txt` | PASS — `596 596 596 parity true new true removed true` |
| 6 | Leftovers | `docs/tasks/evidence/T122/leftovers.txt` | PASS — empty |
| 7 | Browser 375/1280 | `docs/tasks/evidence/T122/visual/run.txt` + `*.png` | PASS — see below |

DoD 7 detail (`run.txt`, Chromium with a fake camera so a `videoinput` is listed, stock "Ibuprofen 600mg"):
- 375 px: both buttons 147 px wide, `scrollWidth ≤ clientWidth` (no clipping) — `375-entry.png`. 1280 px: both 259 px — `1280-entry.png`.
- Manual opens the form and hides the entry; Cancel returns to the buttons (both widths) — `375-form.png`, `1280-form.png` (the 1280 crop is overlapped by the fixed bottom nav; Cancel/Save are visible in `375-form.png`).
- Save with quantity 2 and batch `QA-T122`: the form closes and the lot is listed — `375-after-save.png`. (That lot stays in the dev DB; the next seed reset removes it.)
- Chromium with no camera: `add-lot-scan` absent, Manual takes the full row (301 px) — `375-no-camera.png`.
- Real camera scanning is not testable headless; covered by unit tests and T123.

A mutation check backs the Step 1 trap: replacing `closeScanner` with an unconditional `setMode('closed')` makes "an accepted read opens the prefilled form, even though the modal closes right after" fail (1 failed / 49 passed); restored afterwards.

### Design decisions

- **Entry heading uses `layout.sectionTitle`**, the same style as "Lots" above the card, inside an `.entry` block that carries the card's inner border, as the old toggle did.
- **Equal widths by grid** (`grid-auto-flow: column; grid-auto-columns: 1fr`), not flex-basis: equal whatever the label lengths in each language, and a lone Manual fills the row with no special case.
- **"Enter it by hand" reuses `openForm`**: same start as Manual (product default quantity), so both ways into an empty form match.
- **E2E breaks until T123**, as the task says: `helpers/stocks.js`, `inventory.spec.js`, `csp.spec.js`, `regulatory.spec.js` and `e2e/screenshots.js` still use `add-lot-toggle` / `scan-lot` / "Add batch".
