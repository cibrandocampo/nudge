# T112 — CN en el formulario y desde el escaneo, y propuesta de nombre oficial

## Context

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md),
secciones 4 (reglas de `national_code`), 5 y 7.

T111 dejó en la API del stock:

- `national_code`, que se puede escribir, y `national_code_source`, de solo
  lectura;
- `regulatory`, un resumen de solo lectura:
  `{source, code, display_name, attribution, language, official_name,
  fetch_status, fetched_at, marketed, status, supply_severity,
  name_offer_pending}`, o `null`;
- `POST /api/stock/{id}/regulatory/name-offer/` con `{"accept": bool}`: solo
  el propietario; devuelve `200` con el stock, o `409`
  `{"code": "official_name_unavailable"}`.

Las reglas del CN las aplica el backend:
- si el GTIN español da un CN, ese CN manda;
- un CN tecleado solo vale si el GTIN no da ninguno;
- borrar el GTIN conserva el CN;
- los errores llegan como `{"national_code": ["…"]}` con los códigos
  `national_code_mismatch` / `invalid_national_code`.

**Dos tipos de caja española** (T109, `docs/tasks/evidence/T109/research.md`
§1). Las que usan **NTIN** (`0847000…`) llevan el CN dentro del código, y el
backend lo deriva del GTIN. Las que usan el **GTIN propio del fabricante**
llevan el CN solo en el **AI 712** del DataMatrix, en 7 dígitos con dígito de
control. `utils/gs1.js` ya lo extrae: `parseGs1()` devuelve
`nhrn: {ai, value}`. Sin esta tarea, esas cajas solo se enlazarían si el
usuario escribe el CN a mano.

Esta tarea cubre los sitios donde **el CN entra en el stock y el usuario
decide**:

1. **Formulario** (`pages/StockFormPage.jsx`): un campo «CN» opcional, solo
   para el propietario. Cuando el GTIN es español, el CN aparece calculado y de
   solo lectura. Hoy el bloque de campos del propietario está en
   `StockFormPage.jsx:291-321`; el GTIN es `type="text" inputMode="numeric"
   maxLength=14`.
2. **Propuesta de nombre** (`pages/StockDetailPage.jsx`). Cuando
   `regulatory.name_offer_pending` es verdadero, el usuario es el propietario,
   hay conexión y `fetch_status === 'ok'`, se reutiliza
   `components/StockValuesConfirmModal.jsx` con una diferencia en `name`. Hoy
   el modal tiene:
   - props `discrepancies` / `onConfirm` / `onCancel`;
   - etiquetas en `FIELD_LABELS` (`gtin`, `default_lot_quantity`);
   - un texto de introducción (`stockValues.intro`) que habla de lotes.

3. **Escaneo de un lote** (`utils/stockScanReconcile.js`). Un AI 712 en el
   DataMatrix aporta el CN con las mismas reglas que hoy sigue el GTIN:
   - si está vacío, se rellena sin preguntar;
   - si es igual, no pasa nada;
   - si es distinto, se pregunta en `StockValuesConfirmModal`.

   Hoy la función reconcilia `gtin` y `default_lot_quantity` campo a campo y
   devuelve `{silent, discrepant}`. `StockDetailPage` escribe `silent`, y las
   diferencias aceptadas, con un PATCH (`StockDetailPage.jsx:152-165`).

La sección con la información del medicamento y «Actualizar información» es
T113. Aquí la propuesta solo aparece por datos que ya vienen del servidor; en
los tests se fuerzan con MSW.

Convenciones que hay que respetar:

- **Mutación solo con conexión**, como `hooks/mutations/useToggleStockPin.js`:
  un `useMutation` normal (no `useOfflineMutation`), control según
  `useServerReachable`, y captura de `OfflineError`.
- **E2E**: `e2e/tests/helpers/stocks.js` localiza el nombre por
  `getByPlaceholder(/ibuprofen/i)`, así que el placeholder del CN no puede
  coincidir con eso. Pulsa botones por nombre exacto (`Create`, `Save`,
  `Edit`, `Delete stock`), así que no los reutilices. `addLot` cierra
  `stock-values-keep` si aparece.
- `e2e/tests/stockform-buttons-visual.spec.js` mide la geometría de los
  botones en `/inventory/new`: un campo nuevo desplaza el formulario.

**Dependencies**: T111.

## Objective

Al terminar, el propietario ve y edita el CN en el formulario: calculado y de
solo lectura si el GTIN es español, editable si no, con el error del servidor
debajo si lo rechaza. Escanear una caja con GTIN del fabricante y AI 712
rellena el CN del stock, o pregunta si ya tenía otro. En la página de producto, un stock con propuesta
pendiente abre el modal «¿Usar el nombre oficial?» con el nombre actual frente
al oficial. «Actualizar» renombra y «Mantener» lo descarta; en los dos casos
la propuesta deja de aparecer. Todo está cubierto por tests unitarios y
traducido a los tres idiomas.

## Step 1 — Campo CN en `StockFormPage`

1. `EMPTY_FORM` gana `national_code: ''`. En edición se rellena con
   `stock.national_code ?? ''`.
2. En el bloque de campos del propietario, después del GTIN, añade un
   `FormField` con:
   - etiqueta `stockForm.nationalCodeLabel` («CN (España)»);
   - `type="text" inputMode="numeric" maxLength={8}`;
   - placeholder `stockForm.nationalCodePlaceholder` (por ejemplo
     `728514.4`);
   - texto de ayuda `stockForm.nationalCodeHelp`.
3. **CN derivado.** Si el GTIN escrito es válido (`isValidGtin`) y empieza
   por `0847000`, el campo muestra `gtin.slice(7, 13)`, de solo lectura
   (`readOnly`, no `disabled`, para que se pueda seleccionar), con la ayuda
   `stockForm.nationalCodeDerived`. Esta regla es la única copia en el
   frontend de `code_from_gtin`: ponla en `utils/gs1.js` como
   `spanishCnFromGtin(gtin)` con un comentario que apunte a
   `apps/regulatory/clients/aemps.py`, igual que `isValidGtin` apunta a
   `is_valid_gtin`. El backend sigue siendo la autoridad.
4. **Envío.**
   - Crear: añade `national_code` al cuerpo, recortado.
   - Editar (propietario): añade `national_code` al patch **solo si no es
     derivado**. Si es derivado, el backend lo calcula y enviarlo sería
     redundante.

   Comprueba en `hooks/mutations/useCreateStock.js` y `useUpdateStock.js` que
   el campo llega al cuerpo. Si `useCreateStock` construye el cuerpo campo a
   campo (hoy recibe `{name, group, gtin, defaultLotQuantity}`), añade
   `nationalCode`.
5. **Errores.** Si el servidor responde 400 con `national_code`, muestra su
   mensaje en el campo, como ya se hace con el resto de errores del servidor
   en este formulario. No valides el formato en el cliente más allá de lo que
   evita un envío vacío: la normalización (`728514.4` → `728514`) es del
   backend.

## Step 2 — `StockValuesConfirmModal` para el nombre

1. `FIELD_LABELS` gana `name: 'stockValues.fieldName'`.
2. Prop nueva y opcional `intro`, una clave i18n. Por defecto sigue siendo
   `stockValues.intro`, así el uso actual no cambia. Con `title` haz lo mismo
   (por defecto `stockValues.title`).
3. Los `data-testid` existentes no cambian.
4. `FIELD_LABELS` gana también `national_code: 'stockValues.fieldNationalCode'`,
   que usa el Step 3.

## Step 3 — CN desde el escaneo (`utils/stockScanReconcile.js`)

1. En `utils/gs1.js`, junto a `spanishCnFromGtin`, añade
   `spanishCnFromNhrn(nhrn)`:
   - devuelve los 6 dígitos canónicos si `nhrn?.ai === '712'` y el valor es un
     CN de 7 dígitos cuyo último dígito es el de control: el GS1 de
     `0847000` + CN, la misma regla que `normalize_code` en
     `apps/regulatory/clients/aemps.py`;
   - si no, `null`.

   Reutiliza el cálculo de `isValidGtin` (es GS1 sobre `'0847000' + cn7`): no
   dupliques la aritmética.
2. `reconcileStockFromLot` gana el campo `national_code`, con las mismas reglas
   y la misma estructura que `gtin`:
   - **solo si hubo escaneo** (`scan` no nulo): un lote tecleado no dice nada
     del CN;
   - **solo si el GTIN escaneado no es un NTIN**: si lo es, el backend deriva
     el CN del GTIN y enviarlo sería redundante;
   - el valor es `spanishCnFromNhrn(scan.nhrn)`; si es `null`, no hay
     evidencia;
   - el `national_code` guardado vacío → `silent.national_code`; igual (los
     dos en 6 dígitos) → nada; distinto →
     `discrepant.push({field: 'national_code', current, next})`.

   Actualiza el docstring del módulo: enumera los tres campos y explica por
   qué el CN solo llega de cajas con GTIN del fabricante.
3. `StockDetailPage` no necesita cambios para escribirlo: el PATCH ya envía
   `silent` más las diferencias aceptadas. El backend (T111) valida el CN y
   enlaza el stock. Comprueba que la respuesta del PATCH refresca `regulatory`
   en la caché, porque es lo que activa el sondeo de T113.
4. **Gotcha conocido** (`components/AddLotForm.jsx:145`): un escaneo sin lote,
   caducidad ni número de serie se rechaza como `scan.errorUnrecognised`. Un
   DataMatrix real de medicamento siempre lleva lote y caducidad, así que no
   cambia nada, pero no hagas depender ningún test de un escaneo que solo
   traiga GTIN y AI 712.

## Step 4 — Mutación `useAnswerNameOffer`

`hooks/mutations/useAnswerNameOffer.js`:

- `useMutation` normal, **sin cola**. Documenta por qué, como en
  `useToggleStockPin`: es una decisión que se toma con los datos delante, y
  una respuesta en cola podría llegar después de otro refresco.
- `POST /stock/{id}/regulatory/name-offer/` con `{accept}`.
- Con éxito: escribe el stock devuelto en `['stock', id]` y en la lista
  `['stock']` (usa los helpers de `_optimisticHelpers.js` si encajan), y
  después invalida las dos.
- `409 official_name_unavailable`: invalida `['stock', id]` y no muestra error.
  El modal se cierra porque el siguiente render ya no cumple las condiciones.

## Step 5 — Propuesta en `StockDetailPage`

1. Condición para mostrarla:
   `isOwner && stock.regulatory?.name_offer_pending && stock.regulatory.fetch_status === 'ok' && reachable`,
   con `reachable` de `useServerReachable`.
2. **Nombres iguales.** Si el nombre oficial ya es el del stock, no se muestra
   el modal: se llama una vez a `answer({accept: false})` para limpiar el
   flag.
3. **El modal.** Una diferencia:
   `[{field: 'name', current: stock.name, next: stock.regulatory.official_name}]`,
   con `title="stockValues.nameOfferTitle"` e
   `intro="stockValues.nameOfferIntro"`. La introducción menciona la fuente:
   interpola `display_name`, por ejemplo «El nombre oficial según
   {{source}} es distinto del que usas».
   - «Actualizar» → `accept: true`.
   - «Mantener» → `accept: false`.
   - Cerrar con la X o con Escape → **no responde**: la propuesta volverá en la
     próxima visita. Documenta esa decisión en un comentario.
4. **Prioridad.** Si a la vez hay un `pendingReconcile` (el modal de valores
   del lote), primero se resuelve ese. La propuesta espera a que no haya otro
   modal abierto, para no apilar dos.
5. **Mientras se responde**, los botones quedan desactivados. Si se pierde la
   conexión entre el render y el clic, `OfflineError` cierra el modal sin
   responder.

## Step 6 — i18n

Claves en `src/i18n/{en,es,gl}.json`, planas con puntos:

- `stockForm.nationalCodeLabel`
- `stockForm.nationalCodePlaceholder`
- `stockForm.nationalCodeHelp`
- `stockForm.nationalCodeDerived`
- `stockValues.fieldName`
- `stockValues.fieldNationalCode`
- `stockValues.nameOfferTitle`
- `stockValues.nameOfferIntro`

Comprueba la paridad de claves entre los tres ficheros.

## Step 7 — Tests

- `utils/__tests__/gs1.test.js`:
  - `spanishCnFromGtin` devuelve el CN con un GTIN español válido, `null` con
    uno no español, `null` si el dígito de control falla, y `null` con una
    entrada vacía;
  - `spanishCnFromNhrn`:
    - `{ai: '712', value: '6614266'}` → `'661426'`, y también los otros CN
      reales de T109 (`7285144`, `6057216`, `6310519`, `6501405`, `7548461`);
    - un 7.º dígito incorrecto → `null`;
    - el ejemplo ilustrativo de la AEMPS, `8722513` → `null`;
    - 6 dígitos sin control → `null` (la AEMPS exige 7 en el AI 712);
    - otro AI (`'710'`), y `null` o `undefined` → `null`.
- `utils/__tests__/stockScanReconcile.test.js`, con las reglas del CN:
  - CN guardado vacío y AI 712 válido → `silent.national_code`;
  - mismo CN → nada;
  - CN distinto → `discrepant`;
  - GTIN NTIN con AI 712 → no aporta CN;
  - lote tecleado (sin escaneo) → no aporta CN;
  - AI 712 con dígito de control incorrecto → no aporta CN;
  - los casos existentes de `gtin` y `default_lot_quantity` no cambian.
- `pages/__tests__/StockFormPage.test.jsx`:
  - crear con un CN tecleado lo envía;
  - un GTIN español muestra el CN derivado de solo lectura y no lo envía en
    la edición;
  - borrar ese GTIN deja el campo editable;
  - un error 400 en `national_code` aparece en el campo;
  - un invitado no ve el campo.
- `components/__tests__/StockValuesConfirmModal.test.jsx`: las etiquetas de
  `name` y `national_code`; `intro` y `title` personalizados; los valores por
  defecto sin cambios.
- `pages/__tests__/StockDetailPage.test.jsx`, para el escaneo:
  - guardar un lote escaneado con GTIN del fabricante y AI 712, en un stock
    sin CN, envía `national_code` en el PATCH sin preguntar;
  - con otro CN guardado, aparece el modal con la fila «CN», y «Actualizar»
    lo envía.
- `hooks/mutations/__tests__/useAnswerNameOffer.test.js`: el cuerpo enviado,
  las cachés actualizadas e invalidadas, y que un 409 invalida sin lanzar
  error.
- `pages/__tests__/StockDetailPage.test.jsx`, con MSW en estado: el POST
  cambia el flag en el handler del GET (patrón de la memoria del proyecto:
  sin estado, el refetch deshace la UI).
  - Con propuesta pendiente y `ok`, aparece el modal con nombre actual y
    oficial.
  - «Actualizar» envía `accept: true`, y el nombre de la cabecera cambia tras
    la respuesta.
  - «Mantener» envía `accept: false` y el modal no vuelve.
  - Con `pending` o `error` no aparece.
  - Un invitado no lo ve.
  - Sin conexión no aparece.
  - Con nombres iguales se envía `accept: false` sin mostrar el modal.
  - Si hay un `pendingReconcile`, primero ese y después la propuesta.
- `test/mocks/handlers.js`: el `GET /stock/:id/` por defecto incluye
  `national_code: ''`, `national_code_source: ''` y `regulatory: null`. Hay
  un handler por defecto para `name-offer`.

## DoD — Definition of Done

1. Tests afectados en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockFormPage.test.jsx src/pages/__tests__/StockDetailPage.test.jsx src/components/__tests__/StockValuesConfirmModal.test.jsx src/hooks/mutations/__tests__/useAnswerNameOffer.test.js src/utils/__tests__/gs1.test.js src/utils/__tests__/stockScanReconcile.test.js`
2. Los ficheros tocados (`StockFormPage.jsx`, `StockDetailPage.jsx`,
   `StockValuesConfirmModal.jsx`, `useAnswerNameOffer.js`, `gs1.js`,
   `stockScanReconcile.js`) sin líneas descubiertas en `Uncovered Line #s`.
3. Suite completa con cobertura y los umbrales en verde (ramas 93):
   `npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t112`.
4. Lint y formato limpios (`npm run lint && npm run format:check`).
5. Paridad i18n: mismo conjunto de claves en los tres ficheros, con las 8
   claves nuevas presentes.
6. El placeholder del CN no coincide con `/ibuprofen/i`:
   `grep -n "nationalCodePlaceholder" frontend/src/i18n/*.json` no contiene
   «ibuprofen».
7. E2E del formulario y de los lotes en verde (`chromium-dev`, `--retries=0`):
   `stockform-buttons-visual.spec.js`, `inventory.spec.js`,
   `stock-expiry.spec.js` y `helpers.smoke.spec.js`. Si
   `stockform-buttons-visual` cambia por el campo nuevo, diagnostica antes de
   tocar la spec (skill `test-discipline`): un desplazamiento esperado se
   ajusta, un solapamiento se arregla en el CSS.
8. Comprobación en el navegador (dev, 375 px), con la semilla:
   - el formulario de «Ibuprofen 600mg» muestra el CN derivado de solo
     lectura;
   - «Fast-acting insulin» abre la propuesta con el nombre de FIASP;
   - «Mantener» la descarta y no vuelve al recargar.

   Capturas en la evidencia. Después vuelve a ejecutar la semilla.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | Comando del DoD 1 `2>&1` | `evidence/T112/unit.txt` | 0 failed |
| 2 | Cobertura de los ficheros tocados | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run --coverage --coverage.reportsDirectory=/tmp/coverage-t112-files --coverage.include=src/pages/StockFormPage.jsx --coverage.include=src/pages/StockDetailPage.jsx --coverage.include=src/components/StockValuesConfirmModal.jsx --coverage.include=src/hooks/mutations/useAnswerNameOffer.js --coverage.include=src/utils/gs1.js --coverage.include=src/utils/stockScanReconcile.js <tests del DoD 1> 2>&1` | `evidence/T112/coverage_files.txt` | `Uncovered Line #s` vacío en los seis |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t112 2>&1` | `evidence/T112/coverage.txt` | umbrales superados, 0 failed |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T112/lint.txt` | exit 0 |
| 5 | Paridad i18n | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const l=['en','es','gl'].map(x=>new Set(Object.keys(require('./src/i18n/'+x+'.json'))));const k=['stockForm.nationalCodeLabel','stockForm.nationalCodePlaceholder','stockForm.nationalCodeHelp','stockForm.nationalCodeDerived','stockValues.fieldName','stockValues.fieldNationalCode','stockValues.nameOfferTitle','stockValues.nameOfferIntro'];console.log(l.map(s=>s.size), l.every(s=>[...l[0]].every(x=>s.has(x))), l.every(s=>k.every(x=>s.has(x))))"` | `evidence/T112/i18n.txt` | tamaños iguales, `true true` |
| 6 | Placeholder seguro | `grep -n "nationalCodePlaceholder" frontend/src/i18n/*.json` | `evidence/T112/placeholder.txt` | ninguna línea contiene «ibuprofen» |
| 7 | E2E del formulario y de los lotes | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test stockform-buttons-visual inventory.spec stock-expiry helpers.smoke --project=chromium-dev --retries=0 2>&1` | `evidence/T112/e2e.txt` | 0 failed |
| 8 | Revisión en el navegador | Navegador, dev en `http://localhost:15173`, a 375 px | `evidence/T112/visual/*.png` | CN derivado de solo lectura; modal con los dos nombres; no reaparece |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/StockFormPage.jsx` | MODIFY |
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY |
| `frontend/src/components/StockValuesConfirmModal.jsx` | MODIFY |
| `frontend/src/hooks/mutations/useAnswerNameOffer.js` | CREATE |
| `frontend/src/hooks/mutations/useCreateStock.js` | MODIFY (si construye el cuerpo campo a campo) |
| `frontend/src/utils/gs1.js` | MODIFY |
| `frontend/src/utils/stockScanReconcile.js` | MODIFY |
| `frontend/src/utils/__tests__/stockScanReconcile.test.js` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/test/mocks/handlers.js` | MODIFY |
| `frontend/src/pages/__tests__/StockFormPage.test.jsx` | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY |
| `frontend/src/components/__tests__/StockValuesConfirmModal.test.jsx` | MODIFY |
| `frontend/src/hooks/mutations/__tests__/useAnswerNameOffer.test.js` | CREATE |
| `frontend/src/utils/__tests__/gs1.test.js` | MODIFY |

## Execution evidence

**Date**: 2026-11-10
**Branch**: `feat/regulatory-product-data` (with T109–T111, uncommitted)
**Modified files**:
- `frontend/src/utils/gs1.js` — `spanishCnFromGtin` (NTIN → CN) and `spanishCnFromNhrn` (AI 712, 7 digits, check digit validated through `isValidGtin('0847000' + cn7)`; no duplicated arithmetic).
- `frontend/src/utils/stockScanReconcile.js` — `national_code` reconciled from AI 712, only for a scan whose GTIN is not an NTIN; same blank/equal/differ rules as `gtin`; docstring.
- `frontend/src/components/StockValuesConfirmModal.jsx` + `.module.css`:
  - `name` and `national_code` labels;
  - optional `title`, `intro`, `introValues`, `busy` and `onDismiss` props (defaults keep the lot question unchanged);
  - `.valuesText` layout for free-text values.
- `frontend/src/hooks/mutations/useAnswerNameOffer.js` — online-only answer. A 409 resolves to `null`; accepting also invalidates `dashboard`, `entries` and `stock-consumptions`, because the stock name shows there.
- `frontend/src/pages/StockDetailPage.jsx` — the official-name offer:
  - conditions: owner, `ok`, online, not dismissed, no other modal open;
  - names already equal → answered `false` once;
  - Escape/X → dismissed for this stock and fetch;
  - a failed answer hides the offer, and only a non-network failure shows a toast.
- `frontend/src/pages/StockFormPage.jsx`:
  - CN field, derived and locked when the GTIN is an NTIN; not sent when derived;
  - a rejected CN is shown under its field;
  - two unreachable fallbacks removed (see decisions).
- `frontend/src/hooks/mutations/useCreateStock.js` — `nationalCode` in the body.
- `frontend/src/i18n/{en,es,gl}.json` — 9 keys (541 per locale).
- `frontend/src/test/mocks/handlers.js` — default `national_code`, `national_code_source`, `regulatory: null`, and a `name-offer` handler.
- Tests:
  - `gs1.test.js`, `stockScanReconcile.test.js`, `StockValuesConfirmModal.test.jsx`, `useAnswerNameOffer.test.jsx` (new), `StockFormPage.test.jsx`, `StockDetailPage.test.jsx`;
  - two exact-body expectations updated for the new `national_code: ''`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests | `docs/tasks/evidence/T112/unit.txt` | PASS — 6 files, 251 tests |
| 2 | Touched files fully covered | `docs/tasks/evidence/T112/coverage_files.txt` | PASS — `Uncovered Line #s` empty for all six (lines and branches 100 %) |
| 3 | Full suite + thresholds | `docs/tasks/evidence/T112/coverage.txt` (raw: `coverage_raw.txt`) | PASS — 107 files, 2003 tests, thresholds met |
| 4 | Lint + format | `docs/tasks/evidence/T112/lint.txt` | PASS — exit 0 |
| 5 | i18n parity (9 new keys) | `docs/tasks/evidence/T112/i18n.txt` | PASS — `[541, 541, 541] true true` |
| 6 | CN placeholder ≠ `/ibuprofen/i` | `docs/tasks/evidence/T112/placeholder.txt` | PASS — `728514.4` in the three locales |
| 7 | E2E: form geometry, inventory, lots, helpers | `docs/tasks/evidence/T112/e2e.txt` | PASS — 16 passed, `--retries=0`, 0 backend reloads during the run; `stockform-buttons-visual` unaffected by the new field |
| 8 | Browser check, dev, 375 px, seed | `docs/tasks/evidence/T112/visual_check.txt`, `visual/*.png` | PASS — Ibuprofen form shows CN `661426` locked; Fast-acting insulin asks with the FIASP name; "Keep as is" → no offer after reload |

### Design decisions

- **Escape/X does not answer** (`onDismiss`, new modal prop). Without a dismissal state the modal would reopen on the next render. The dismissal is keyed `stockId:fetched_at`: the route reuses the component across stocks, and a new fetch (T113's "Refresh info") is a new offer.
- **A refused CN is shown with one translated message** (`stockForm.errorNationalCode`, a 9th key beyond the task's 8). DRF stringifies field errors, so the `national_code_mismatch`/`invalid_national_code` codes do not reach the client, and the server text is English-only.
- **The browser check found two presentation defects** that unit tests could not see. Both are fixed and re-checked:
  - the modal rendered a 60-character name in the narrow monospace column meant for 14-digit codes, wrapping "Fast-acting insulin" over three lines. Free-text fields now use `.valuesText`: proportional font, full width, current above, "→ new" below;
  - the derived CN looked editable. It now wears the form's existing `lockedInput` + lock badge, the same signal as a guest's locked name.
- **Pre-existing coverage gaps in the two touched pages were closed** rather than labelled pre-existing:
  - new tests for cancelling both delete confirmations, the connection dropping between opening a confirmation and confirming it, closing and completing the batch picker, the back and cancel buttons, a batch's expiry and lot number, and partial cached data;
  - **two unreachable fallbacks were removed** from `StockFormPage`: `form.name.trim() || stock?.name`, where the owner path is already validated non-empty, and `form.group ?? ''`, where `form.group` is always a string.
- **Test-side fixes along the way** (diagnosed, not loosened):
  - the product name is a `<span>`, not a heading;
  - the "waits for the lot question" scenario needed the mocked server to hold the offer too, because the lot save refetches the stock;
  - the CN input's intentional `maxLength={8}` truncated a test value padded with spaces.

## Code Review — APPROVED

**Date**: 2026-11-10
**Reviewed on**: `feat/regulatory-product-data` at `8fce4be` (PR #101), plus the uncommitted T110 QA fix (backend only).

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Backend lint / format | `docs/tasks/evidence/T112/qa/ruff_check.txt`, `ruff_format.txt` | PASS |
| 2 | 3.1 | Frontend lint + format (DoD 4) | `docs/tasks/evidence/T112/qa/lint_format.txt` | PASS — exit 0 |
| 3 | 3.2 | The six affected test files (DoD 1) | `docs/tasks/evidence/T112/qa/unit.txt` | PASS — 6 files, 255 tests |
| 4 | 3.2b | Coverage of the six touched files (DoD 2) | `docs/tasks/evidence/T112/qa/coverage_files.txt` | PASS — `Uncovered Line #s` empty in all six |
| 5 | 3.3 | Full suite with coverage thresholds (DoD 3) | `docs/tasks/evidence/T112/qa/coverage_full.txt` | PASS — 110 files, 2049 tests; all files 98.86 / 97.28 / 98.64 / 99.56, no threshold error |
| 6 | 3.3 | Backend full suite | `docs/tasks/evidence/T112/qa/backend_full.txt` | PASS — 972 OK |
| 7 | 3.4 | E2E form and lots, `chromium-dev`, `--retries=0` (DoD 7) | `docs/tasks/evidence/T112/qa/e2e.txt` | PASS — 16 passed, 0 failed/flaky, no backend reload |
| 8 | 3.5 | i18n parity + 8 new keys (DoD 5) | `docs/tasks/evidence/T112/qa/dod_i18n.txt` | PASS — `[577, 577, 577] true true` |
| 9 | 3.5 | Placeholder not "ibuprofen" (DoD 6) | `docs/tasks/evidence/T112/qa/dod_placeholder.txt` | PASS — `728514.4` in all three |
| 10 | 3.5 | Browser at 375 px (DoD 8) | `docs/tasks/evidence/T112/qa/dod_browser.txt`, `visual/01-ibuprofen-form-cn-derived.png`, `visual/02-insulin-name-offer.png`, `visual/03-insulin-after-keep-reload.png` | PASS — Ibuprofen CN `661426` read-only with the lock and "taken from the product code"; the insulin offer shows "Fast-acting insulin → FIASP 100 UNIDADES/ML …"; after "Keep as is" and a reload the offer count is 0 and the name is unchanged. Seed re-run afterwards |
| 11 | 4.1 | Scope | — | PASS |
| 12 | 4.2 | Code review | — | PASS — no blockers |

### Observations

- The frontend copies of the CN rules (`spanishCnFromGtin`, `spanishCnFromNhrn`) are documented as mirrors of the backend authority. A misread AI 712 returns null rather than a CN for another medicine. An NTIN sends no `national_code` at all, so the client can never contradict the backend's derivation.
- The name offer is deliberately online-only (non-queueable), with the reason written in the hook. A 409 is treated as "the offer is gone", not as an error. Its cache updates follow the existing `useToggleStockPin` / `useUpdateStock` pattern.
- *Minor, non-blocking:* `StockDetailPage.jsx` reports 96.87 % functions in the scoped run (lines and branches 100 %, no uncovered lines). The DoD criterion is lines; not worth chasing.
