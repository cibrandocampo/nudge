# T121 — Escáner: icono QR, comprobación de cámara y salida «Introducir a mano»

## Context

Plan: [docs/plans/add-lot-entry-mode.md](../plans/add-lot-entry-mode.md),
secciones «When the scanner is not available», «Scanner fallback to manual» e
«Icons».

El plan sustituye el botón «Añadir lote» por dos botones: **Automático** (abre
la cámara) y **Manual**. Antes de cambiar `AddLotForm` (T122) hacen falta tres
piezas que no cambian nada visible por sí solas:

1. **Icono.** El sprite `frontend/src/assets/icons.svg` tiene `i-pencil` pero
   ningún icono QR. El botón «Automático» lo necesita.
2. **Comprobación de cámara.** `frontend/src/hooks/useScannerAvailable.js`
   exige tres condiciones: contexto seguro, `navigator.mediaDevices.getUserMedia`
   y decodificador alcanzable (online, o WASM ya en caché). Tiene un falso
   positivo: un navegador de escritorio **sin cámara** expone `getUserMedia`,
   así que el botón aparece y luego falla con «No se ha encontrado ninguna
   cámara». Hoy es un botón escondido dentro del formulario; con «Automático»
   como botón principal, el fallo será mucho más visible.
3. **Salida a manual desde el escáner.** `BarcodeScannerModal`
   (`frontend/src/components/BarcodeScannerModal.jsx`) no ofrece forma de
   pasar a introducir los datos a mano si la cámara no funciona o el código no
   se lee.

**Dependencies**: None.

## Objective

Al terminar, el sprite tiene `i-qr-code`; `useScannerAvailable` devuelve
`false` cuando el navegador no lista ninguna cámara (`videoinput`), sin pedir
permiso y sin ocultar el escáner si la API no existe o falla; y
`BarcodeScannerModal` acepta una prop opcional `onManual` que, si se pasa,
muestra un botón «Introducir a mano» tanto en el panel de error como con la
cámara en marcha. Todo con tests y traducido.

## Step 1 — Icono `i-qr-code`

Añade a `frontend/src/assets/icons.svg` el símbolo `qr-code` de lucide como
`<symbol id="i-qr-code" viewBox="0 0 24 24">…</symbol>`, con el mismo formato
que los demás (solo los `rect`/`path` del icono, sin atributos de estilo: el
trazo lo pone `Icon`). Compruébalo con `<Icon name="qr-code" />` en el test del
Step 4.

## Step 2 — `useScannerAvailable`: hay al menos una cámara

Añade una cuarta condición: `navigator.mediaDevices.enumerateDevices()` lista
al menos un dispositivo con `kind === 'videoinput'`.

- `enumerateDevices` es asíncrono: guarda el resultado en estado, como ya se
  hace con `decoderCached`, y cancela en el cleanup del efecto.
- Los **tipos** de dispositivo se obtienen sin permiso de cámara (solo las
  etiquetas se ocultan), así que esto **no** abre ningún diálogo de permiso.
- **Si `enumerateDevices` no existe o lanza (o su promesa se rechaza), se
  asume que puede haber cámara** (comportamiento de hoy). El peor caso nunca es
  esconder el escáner en un móvil que sí tiene cámara.
- Mientras la comprobación está en curso, el estado inicial debe ser también
  «puede haber cámara», para no hacer parpadear el botón en móviles.
- Actualiza el comentario del hook: ahora son cuatro condiciones, y explica por
  qué la cuarta (el falso positivo de escritorio) y por qué el fallo de la API
  no oculta nada.

## Step 3 — `BarcodeScannerModal`: prop `onManual`

- Nueva prop opcional `onManual`. Documéntala en el bloque «Props» del
  componente.
- Si se pasa, se muestra un botón secundario (`buttons.btn`,
  `buttons.btnSecondary`) con el texto `scan.manualFallback` y
  `data-testid="scan-manual-fallback"`:
  - **en el panel de error**, debajo del mensaje (`insecure`, `permission`,
    `noCamera`, `busy`, `decoder`): la cámara no va a funcionar y es el camino
    para seguir;
  - **con la cámara en marcha**, debajo del aviso o de la pista (`scan-notice` /
    `scan.hint`): para un código rayado, una impresión que no se lee o un
    producto sin código.
- Al pulsarlo se llama a `onManual()`. **No** se llama a `onClose`: quien usa el
  modal decide qué hacer (en T122, cerrar el modal y abrir el formulario manual
  en una sola transición).
- Sin `onManual`, el modal se ve exactamente igual que hoy.
- Pulsarlo debe liberar la cámara como cualquier cierre. Comprueba que el
  desmontaje del modal ya lo hace (la limpieza del efecto de la cámara); si
  hace falta algo más, que sea en el mismo sitio.

## Step 4 — i18n

Añade `scan.manualFallback` a `frontend/src/i18n/{en,es,gl}.json`:

| Idioma | Texto |
|--------|-------|
| en | Enter it by hand |
| es | Introducir a mano |
| gl | Introducir a man |

No borres `scan.button` ni `inventory.addAndAnother` aquí: siguen en uso hasta
T122.

## Step 5 — Tests

- `frontend/src/hooks/__tests__/useScannerAvailable.test.jsx`:
  - con una cámara (`videoinput`) → disponible;
  - sin `videoinput` (solo `audioinput`) → no disponible;
  - `enumerateDevices` ausente → disponible (no se oculta);
  - `enumerateDevices` que lanza o rechaza → disponible;
  - el resto de condiciones de hoy siguen igual (sus tests, en verde).
- `frontend/src/components/__tests__/BarcodeScannerModal.test.jsx`:
  - sin `onManual` no hay `scan-manual-fallback` (ni en error ni en vivo);
  - con `onManual`, el botón aparece en el panel de error y con la cámara en
    marcha, y al pulsarlo llama a `onManual` una vez y no a `onClose`.
  - Recuerda de la memoria del proyecto: los tests de este modal comparten un
    `cameraQueue` a nivel de módulo. Resuelve siempre cada `deferred()` de
    cámara antes de que acabe el test, o se bloquean los siguientes.
- Un test de `Icon` (o en el test que ya renderice el sprite) que confirme que
  `i-qr-code` existe en `icons.svg`.

## DoD — Definition of Done

1. Tests afectados en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/hooks/__tests__/useScannerAvailable.test.jsx src/components/__tests__/BarcodeScannerModal.test.jsx`
2. `useScannerAvailable.js` y `BarcodeScannerModal.jsx` sin líneas descubiertas.
3. Suite completa con cobertura y umbrales en verde
   (`--coverage.reportsDirectory=/tmp/coverage-t121`).
4. Lint y formato limpios.
5. Paridad i18n: los tres idiomas tienen las mismas claves y `scan.manualFallback`.
6. `grep -c 'id="i-qr-code"' frontend/src/assets/icons.svg` devuelve `1`.
7. Nada visible cambia aún: `git diff --stat` no toca `AddLotForm.jsx` ni sus
   tests.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | Comando del DoD 1 `2>&1` | `evidence/T121/unit.txt` | 0 failed |
| 2 | Cobertura de los ficheros tocados | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/hooks/__tests__/useScannerAvailable.test.jsx src/components/__tests__/BarcodeScannerModal.test.jsx --coverage --coverage.reportsDirectory=/tmp/coverage-t121-files --coverage.include=src/hooks/useScannerAvailable.js --coverage.include=src/components/BarcodeScannerModal.jsx 2>&1` | `evidence/T121/coverage_files.txt` | `Uncovered Line #s` vacío |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t121 2>&1` | `evidence/T121/coverage.txt` | umbrales superados |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T121/lint.txt` | exit 0 |
| 5 | Paridad i18n | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const l=['en','es','gl'].map(x=>require('/app/src/i18n/'+x+'.json'));console.log(l.map(o=>Object.keys(o).length).join(' '), l.every(o=>Object.keys(o).sort().join()===Object.keys(l[0]).sort().join()), l.every(o=>o['scan.manualFallback']))"` | `evidence/T121/i18n.txt` | tamaños iguales, `true true` |
| 6 | Icono | `grep -c 'id="i-qr-code"' frontend/src/assets/icons.svg` | `evidence/T121/icon.txt` | `1` |
| 7 | Alcance | `git diff --stat` | `evidence/T121/scope.txt` | sin `AddLotForm` |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/assets/icons.svg` | MODIFY |
| `frontend/src/hooks/useScannerAvailable.js` | MODIFY |
| `frontend/src/components/BarcodeScannerModal.jsx` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/hooks/__tests__/useScannerAvailable.test.jsx` | MODIFY |
| `frontend/src/components/__tests__/BarcodeScannerModal.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-11-12
**Branch**: `feat/add-lot-entry-modes`
**Modified files**:
- `frontend/src/assets/icons.svg` — `i-qr-code` symbol (lucide `qr-code`), next to `i-scan-line`.
- `frontend/src/hooks/useScannerAvailable.js` — fourth condition: `enumerateDevices()` lists a `videoinput`. State starts as "camera assumed"; a missing, throwing or rejecting `enumerateDevices` leaves it so. Cancelled on cleanup. Comment rewritten (four conditions, the desktop false positive, why a failure hides nothing).
- `frontend/src/components/BarcodeScannerModal.jsx` — optional `onManual` prop (documented under Props). When given, a secondary "Enter it by hand" button (`scan-manual-fallback`, pencil icon) shows under the error message and under the notice/hint in the live view; it calls `onManual()` only, never `onClose`.
- `frontend/src/components/BarcodeScannerModal.module.css` — `.manualBtn` (centred, same spacing as the other rows).
- `frontend/src/i18n/{en,es,gl}.json` — `scan.manualFallback`.
- `frontend/src/hooks/__tests__/useScannerAvailable.test.jsx` — camera listed / not listed / still pending / API missing / throws / rejects; late answers after unmount for both effects (the decoder-cache ones were uncovered branches before).
- `frontend/src/components/__tests__/BarcodeScannerModal.test.jsx` — no button without `onManual` (live and error); button on the error panel and live, one `onManual` call and no `onClose`; camera tracks stopped when the caller unmounts after the hand-over.
- `frontend/src/components/__tests__/IconsSprite.test.jsx` — `symbol#i-qr-code` exists in the sprite.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests | `docs/tasks/evidence/T121/unit.txt` | PASS — 71 passed, 0 failed |
| 2 | Touched files fully covered | `docs/tasks/evidence/T121/coverage_files.txt` | PASS — both files 100/100/100/100, `Uncovered Line #s` empty |
| 3 | Full suite + thresholds | `docs/tasks/evidence/T121/coverage.txt` | PASS — 113 files, 2130 tests; 98.89 stmts / 97.4 branches |
| 4 | Lint + format | `docs/tasks/evidence/T121/lint.txt` | PASS — exit 0 |
| 5 | i18n parity | `docs/tasks/evidence/T121/i18n.txt` | PASS — `596 596 596 true true` |
| 6 | Icon | `docs/tasks/evidence/T121/icon.txt` | PASS — `1` |
| 7 | Scope | `docs/tasks/evidence/T121/scope.txt` | PASS — no `AddLotForm` |

### Design decisions

- **Release of the camera on hand-over** needs nothing new: the caller unmounts the modal, and the camera effect's cleanup already stops every track. A test drives exactly that (`onManual={() => unmount()}`).
- **`enumerateDevices` is called inside `Promise.resolve().then(...)`** so a synchronous throw lands in the same `catch` as a rejection. The `catch` does nothing on purpose: the state already says "camera assumed".
- **Dropped the `typeof navigator` guard** in the new effect: `navigator` exists in every browser and in jsdom, and the branch could never be taken.
- **Button placement**: in the live view it sits right under the notice/hint, above the lens hint and torch/lens controls, as the task asks.
