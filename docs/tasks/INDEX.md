# Task index — Nudge

## Series T001–T002 — App version display in Settings

Plan: [docs/plans/app-version-display.md](../plans/app-version-display.md)

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T001 | Frontend: mostrar versión en Settings | — | Completed | — |
| T002 | Infra: inyectar versión en build de CI | — | Completed | — |

### Execution order

```
T001 ──┐
       ├──→ (PR)
T002 ──┘
```

---

## Series T003–T006 — Per-user stock group assignment

Plan: [docs/plans/per-user-stock-group.md](../plans/per-user-stock-group.md)

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T003 | Fix: show other recipients alongside owner in StockDetailPage | — | Completed | Approved |
| T004 | Backend: `UserStockGroup` model, migration and signal extension | — | Completed | Approved |
| T005 | Backend: effective group in serializer and `my-group` action | T004 | Completed | — |
| T006 | Frontend: `useSetMyStockGroup` hook and group picker in StockDetailPage | T005 | Completed | — |

### Execution order

```
T003 (independent fix)

T004 ──→ T005 ──→ T006
```

---

## Series T007 — Effective date display for history entries

Plan: [docs/plans/effective-date-display.md](../plans/effective-date-display.md)

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T007 | Frontend: effective date display for history entries | — | Completed | — |

### Execution order

```
T007 (standalone)
```

---

## Series T008–T012 — Dynamic interval phases

Plan: [docs/plans/dynamic-interval-phases.md](../plans/dynamic-interval-phases.md)

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T008 | Backend: model `interval_phases` + migración + `next_due_at()` | — | Completed | — |
| T009 | Backend: serializer — exponer y validar `interval_phases` | T008 | Completed | — |
| T010 | Backend: tests de lógica de fases (model + serializer) | T008, T009 | Completed | — |
| T011 | Frontend: editor de fases en `RoutineFormPage` + i18n | T009 | Completed | — |
| T012 | Frontend: tests de `RoutineFormPage` con fases | T011 | Completed | — |

### Execution order

```
T008 ──→ T009 ──→ T010 (backend tests)
              └──→ T011 (frontend form + i18n) ──→ T012 (frontend tests)
```

---

## Series T013–T019 — Dependency upgrades (keep LTS)

Plan: [docs/plans/dependency-upgrades.md](../plans/dependency-upgrades.md)

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T013 | Backend: bump non-Django deps (gunicorn 23→26, redis-py 5→6, …), keep Django 5.2 LTS | — | Completed | Approved |
| T014 | Frontend: non-breaking minor bumps (tanstack, msw, testing-library, lucide, …) | — | Completed | Approved |
| T015 | Frontend toolchain majors: Node 24, Vite 8, Vitest 4, vite-plugin-pwa 1.x, ESLint 10 | T014 | Completed | Approved |
| T016 | Frontend runtime majors: React 19, react-router 7, i18next 26, drop `uuid` | T015 | Completed | Approved |
| T017 | E2E: Playwright 1.58→1.61 (package + base image) | — | Completed | Approved |
| T018 | Site: Astro 4→7, Tailwind 3→4 (`@tailwindcss/vite`), TypeScript 6 | — | Completed | Approved |
| T019 | Infra sweep + end-to-end verification (compose pins, full-stack boot, all suites) | T013, T016, T017, T018 | Completed | Approved |

### Execution order

```
T013 (backend) ─────────────────────────────────┐
                                                 │
T014 ──→ T015 ──→ T016 (frontend chain) ─────────┤
                                                 │
T017 (e2e/playwright) ───────────────────────────┤
                                                 │
T018 (site) ─────────────────────────────────────┤
                                                 ▼
                                        T019 (infra sweep + verify)
```

---

## Series T020–T021 — Backdate routine completion

Plan: [docs/plans/backdate-routine-completion.md](../plans/backdate-routine-completion.md)

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T020 | Frontend: back-date primitives — `clientCreatedAt` in `useLogRoutine` + `LogDateModal` + i18n + unit tests | — | Completed | Approved |
| T021 | Frontend: integration in `RoutineDetailPage` — split both action buttons + 🕐 button, wire modal, lot-selection carry-through, tests | T020 | Completed | Approved |

### Execution order

```
T020 ──→ T021
```

---

## Series T022–T028 — Scan a GS1 DataMatrix to create a stock lot

Plan: [docs/plans/scan-lot-from-datamatrix.md](../plans/scan-lot-from-datamatrix.md)

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T022 | Backend: `serial_number` + `raw_scan` on `StockLot`, partial unique constraint, no-merge guard on create | — | Completed | — |
| T023 | Backend: serial in the `consumed_lots` snapshot + no-merge undo restore | T022 | Completed | — |
| T024 | Frontend: GS1 parser `utils/gs1.js` (AIs, GS separator, date rules, check digit, Digital Link) | — | Completed | — |
| T025 | Frontend: lot grouping + two-step (lot → pack) selection in both modals + serial in history | T022 | Completed | — |
| T026 | Frontend: `BarcodeScannerModal` (zxing-wasm), SW runtime cache, `useScannerAvailable` | — | Completed | — |
| T027 | Frontend: grouped, expandable lot list in `StockDetailPage` | T022, T025 | Completed | — |
| T028 | Frontend: scan → prefill the add-lot form (guards: expired, duplicate serial) | T024, T026, T027 | Completed | — |

### Execution order

```
T022 ──┬──→ T023  (backend: consumption + undo)
       │
       └──→ T025 ──→ T027 ──┐
                            │
T024 (parser) ──────────────┼──→ T028  (integration)
                            │
T026 (scanner + SW) ────────┘
```

---

## Series T029–T033 — GTIN and default lot quantity on Stock

Plan: [docs/plans/gtin-and-default-lot-quantity.md](../plans/gtin-and-default-lot-quantity.md)

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T029 | Backend: `gtin` + `default_lot_quantity` on `Stock`, writable + validated, admin, tests | — | Completed | — |
| T030 | Frontend: pure reconciliation helper `utils/stockScanReconcile.js` | — | Completed | — |
| T031 | Frontend: confirmation modal for product-value changes (current vs new per field) | T030 | Completed | — |
| T032 | Frontend: both fields in `StockFormPage`, batch prefill, assign-on-create (no prompt) | T029 | Completed | — |
| T033 | Frontend: add-lot prefill, unconditional `raw_scan`, reconciliation + modal on submit | T029, T030, T031, T032 | Completed | — |

### Execution order

```
T029 (backend) ──┬──────────────→ T032 ──┐
                 │                       │
                 └───────────────────────┼──→ T033
                                         │
T030 (helper) ───────→ T031 ─────────────┘
```

---

## Series T034–T036 — History card: readable lot/serial, and a notes editor that behaves

Plan: [docs/plans/history-card-legibility-and-notes-editor.md](../plans/history-card-legibility-and-notes-editor.md)

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T034 | Lot and serial told apart: `LOT · SN` inline in compact, labelled lines in extended | — | Completed | — |
| T035 | Note at rest: plain text, no hidden touch target, pencil beside the comment | — | Completed | — |
| T036 | Note while editing: save button, discard confirmation on Escape and click-outside | T035 | Completed | — |

### Execution order

```
T034 (lot/serial) ──────────────── independent

T035 (note at rest) ──→ T036 (note while editing)
```

---

## Series T037–T046 — Stock frontend refactor

Plan: [docs/plans/stock-frontend-refactor.md](../plans/stock-frontend-refactor.md)

Prepares the ground for [manual-serial-and-faster-lot-entry.md](../plans/manual-serial-and-faster-lot-entry.md).
**Series complete (2026-08-08).** That plan was re-based against the new
structure by T046 and is ready for `/dev-2-tasks`.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T037 | `StockLotsList` out of `StockDetailPage` | — | Completed | — |
| T038 | `AddLotForm` out of `StockDetailPage`, promise-based submit contract | T037 | Completed | — |
| T039 | `LotRow` shared by `StockCard` and `StockLotsList`, one grid contract | T037 | Completed | — |
| T040 | `Combobox` free-text mode, adopted by the lot-number field | T038 | Completed | — |
| T041 | One lot consumption flow (`LotConsumeModal`), one skip rule | — | Completed | — |
| T042 | Serial visible when a group holds a single identified pack | T041 | Completed | — |
| T043 | `StockAlertCard` for the four inventory alerts | — | Completed | — |
| T044 | Guard test for CSS-module class references | — | Completed | — |
| T045 | Split `shared.module.css` by role, no class renamed | T039, T040, T042, T043, T044 | Completed | — |
| T046 | Re-base the feature plan against the new structure | T045 | Completed | — |

### Execution order

```
T037 ──┬──→ T038 ──→ T040 ──────────┐
       │                            │
       └──→ T039 ───────────────────┤
                                    │
T041 ──→ T042 ──────────────────────┼──→ T045 ──→ T046
                                    │
T043 ───────────────────────────────┤
                                    │
T044 ───────────────────────────────┘
```

---

## Series T047–T053 — Manual serial entry and faster lot entry

Plan: [docs/plans/manual-serial-and-faster-lot-entry.md](../plans/manual-serial-and-faster-lot-entry.md)

Re-based against the post-refactor tree by T046. i18n and tests are **not**
separate tasks: each task carries its own keys in all three locales and its own
DoD, so no task lands untranslated or unverifiable.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T047 | Helper `lotSuggestions`: suggestions carry their expiry, expired ones dropped | — | Completed | — |
| T048 | The serial becomes a form field, not a scan artefact | — | Completed | — |
| T049 | Quantity and expiry always; lot and serial behind `+ campos` | T048 | Completed | — |
| T050 | Picking a suggested lot inherits its expiry and locks the field | T047 | Completed | — |
| T051 | "Guardar y añadir otro" | T049 | Completed | — |
| T052 | The last identified box can still be read (expander when serialized) | — | Completed | — |
| T053 | The same fields when creating a product | T048, T049 | Completed | — |

### Execution order

```
T047 ────────────────→ T050

T048 ──→ T049 ──┬────→ T051
   └────────────┴────→ T053

T052  (independent — resolves the case that motivated the feature)
```

**Series complete (2026-08-09).**

### Notes

- **T052 has no dependencies and is the smallest.** It fixes the problem the user
  stated literally ("if I need to look up the serial of a product it would be
  impossible if it is the last one"), observed on a real box during T028's
  manual verification. Worth pulling forward if early value matters.
- **T048 and T049 together** are what puts a typeable serial and the `+ campos`
  control on screen.
- `lockedInput` / `lockBadge` move to `styles/forms.module.css` inside **T050**,
  its only new consumer, rather than as a task of their own. The T044 guard is
  the check that the move stranded nothing.

---

## Series T054–T084 — Remediación de la revisión técnica

Plan: [docs/plans/technical-review-remediation.md](../plans/technical-review-remediation.md) (local only: security review, not in the repository)
Hallazgos: [docs/plans/technical-review.md](../plans/technical-review.md) (local only)

Diez oleadas (A–J). Cada oleada deja `main` desplegable. **Advertencia de
caducidad**: las tareas de las oleadas E–J (T066+) se escribieron contra el
árbol de 2026-08-09; las oleadas B–D modifican ese código. Antes de ejecutar
cualquier tarea ≥ T066, releerla contra el árbol real y re-basarla si los
anclajes ya no existen (precedente: T046).

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T054 | Higiene de repo: .gitignore para .pem/celerybeat, borrado de residuos | — | Completed | Approved |
| T055 | Cabeceras de seguridad + CSP en nginx | — | Completed | Approved |
| T056 | Excepciones de dominio + exception handler DRF | — | Completed | Approved |
| T057 | Invariante consumido==solicitado + ConsumeInputSerializer | T056 | Completed | Approved |
| T058 | Frontend: manejo del 422 insufficient_stock | T057 | Completed | Approved |
| T059 | E2E: regresión de consumo con stock insuficiente | T058 | Pending | — |
| T060 | Logout con revocación del refresh token | — | Completed | — |
| T061 | Doble candado del endpoint de seed | — | Completed | — |
| T062 | Fuerza bruta: throttle change_password + lockout por cuenta | — | Completed | — |
| T063 | Matriz de permisos y privacidad: doc + tests que la congelan | — | Pending | — |
| T064 | Sync worker: 409 reintentable (cliente tolerante primero) | — | Pending | — |
| T065 | Idempotencia reserva-primero | T064 | Pending | — |
| T066 | services.py en routines: log_routine, consume_stock, undo_entry | T057 | Pending | — |
| T067 | check_precondition compartida (mixin + me) | — | Pending | — |
| T068 | routines_for_user: queryset compartido viewset/dashboard | — | Pending | — |
| T069 | stock_metrics.py: partición y severidades | T066 | Pending | — |
| T070 | stock_metrics.py: tasas de consumo y agotamiento | T069 | Pending | — |
| T071 | Push de sharing/contactos vía Celery | — | Pending | — |
| T072 | Trocear routines/tests.py en paquete | T070 | Pending | — |
| T073 | Trocear users/ y notifications/tests.py en paquetes | T071 | Pending | — |
| T074 | contact_delete vía through + límite de diseño del dashboard | — | Pending | — |
| T075 | SettingsPage en secciones autocontenidas | — | Pending | — |
| T076 | useRoutineForm + secciones para RoutineFormPage | — | Pending | — |
| T077 | Mismo patrón en RoutineDetailPage y StockFormPage | T076 | Pending | — |
| T078 | Job de CI test-e2e con chromium-preview | — | Completed | — |
| T079 | requirements.in + requirements.lock con hashes | — | Completed | — |
| T080 | Auditoría de dependencias en CI + Dependabot | T079 | Completed | — |
| T081 | Backend: refresh token en cookie httpOnly | T060 | Pending | — |
| T082 | Frontend: access token en memoria, refresh por cookie | T081 | Pending | — |
| T083 | E2E de la migración de auth | T082, T078 | Pending | — |
| T084 | Retirar signals: efectos explícitos en servicios | T066 | Pending | — |

### Execution order

```
A:  T054        T055                          (independientes)

B:  T056 ──→ T057 ──→ T058 ──→ T059
                │
E:              └──→ T066 ──→ T069 ──→ T070 ──→ T072      T067   T068
                       │
J:                     └──→ T084

C:  T060   T061   T062   T063                 (independientes)
      │
J:    └──→ T081 ──→ T082 ──→ T083
                               ↑
I:  T078 ──────────────────────┘      T079 ──→ T080

D:  T064 ──→ T065              (frontend tolerante ANTES que backend)

G:  T071 ──→ T073          T074       (T074 independiente)

H:  T075        T076 ──→ T077
```

### Notes

- **Orden de despliegue acoplado**: T064 antes que T065 (el cliente debe
  tratar 409 como reintentable antes de que el servidor lo emita); T081
  mantiene compatibilidad body/cookie para que el frontend pre-T082 siga
  funcionando.
- **T066, T069, T070, T072, T081, T084 llevan aviso de re-lectura** en su
  Context: dependen de código que tareas anteriores de la serie reescriben.
- La rama en vuelo `feat/manual-serial-and-faster-lot-entry` toca lotes;
  mergearla antes de arrancar la oleada B (T056+).
  (Ya mergeada: #77, en `main`.)

### Revisión de vigencia — 2026-11-07

Repasadas las 30 tareas contra `main` (`ab5f1ba`, tras T085–T108). Ninguna está
hecha: no existe ningún fichero que creen (`services.py`, `stock_metrics.py`,
`exception_handler.py`, `dependabot.yml`, `auth_cookies.py`…).

- **Vigentes tal cual (hallazgo comprobado en el código):** T055 (nginx sin
  cabeceras de seguridad), T056–T057 (`models.py` importa `serializers`;
  `consume_lots` hace `min()` y consume menos sin avisar, la vista registra la
  cantidad pedida), T058–T059, T061 (seed `AllowAny` + env var), T062
  (`change_password` sin throttle, sigue usado por `ChangePasswordModal`),
  T064–T065 (hallazgo abierto de la revisión de seguridad local; detalle fuera
  del repositorio), T066–T070, T071 (push de
  sharing/contactos en línea), T072–T074, T078–T084.
- **Anclajes desplazados — actualizados el mismo día:** los números de línea de T066–T070,
  T074 y T084 ya no coinciden (p. ej. `dashboard` en `views.py:549`,
  `delete_empty_lot` en `models.py:310`). Anclar por nombre, como ya pedía el
  aviso de caducidad.
- **T060 — ajustada el mismo día (Steps 1–3):** `logout()` ya es `async`,
  da de baja el push, vacía la cola y la caché persistida, pero sigue sin
  revocar el refresh en el servidor. El POST de logout va después de
  `unsubscribeFromPush` (aún autenticado) y antes de borrar los tokens.
- **T063 — ajustada el mismo día (Context, Steps 2–3):** la asimetría «crear lote = solo
  owner» ya no existe. `fix: let the recipient of a shared stock add lots to
  it` (#81) deja crear lotes al usuario compartido, y para un tercero devuelve
  404, no 403. El test 2 del Step 3 y el razonamiento del Step 2 están al revés.
- **T075 — ajustada el mismo día (Context, Steps 1–3, DoD 2):** el hueco de cobertura de ramas
  ya no existe (`d1ce689` cubre el 100 % de `SettingsPage`), y T104 añadió la
  sección de cerrar sesión (703 líneas). El troceo sigue teniendo sentido por
  diseño, no por cobertura.
- **T078 — más urgente que cuando se escribió:** 31 specs, y la falta de E2E en
  CI ya dejó tres specs rotos durante meses (#84 → arreglado en #91).

Ajustes aplicados (2026-11-07): números de línea actualizados en T056, T057,
T062, T065–T070 y T084 (con nota «Anclajes actualizados» en cada una), recuentos
en T072 y T078; T060 encaja en el `logout()` de T104 y su endpoint no exige el
access token; T063 parte de #81 (lotes ya cubiertos) y deja 4 tests nuevos;
T075 reparte las nueve secciones actuales sin perder el 100 % de cobertura.

---

## Series T085–T089 — Release v2.8.1: documentation parity

Plan: [docs/plans/release-v2.8.1-documentation.md](../plans/release-v2.8.1-documentation.md)

Documentation-only release. `v2.8.0` shipped GS1 scanning (PR #74) and neither
the README nor the landing mentions it; twelve of the thirteen screenshots
predate the feature. No product code changes in this series.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T085 | Seed audit: every current scenario visible from the UI | — | Completed | — |
| T086 | Scanning capture scene: fake camera, generated DataMatrix, stalled decoder | — | Completed | — |
| T087 | Regenerate every screenshot and review each one | T085, T086 | Completed | — |
| T088 | Document scanning in the README and the landing | T087 | Completed | — |
| T089 | Cut v2.8.1: tag, release and verify what it published | T088 | Completed | — |

### Execution order

```
T085 ──┐
       ├──→ T087 ──→ T088 ──→ T089
T086 ──┘
```

### Notes

- **The branch trap governs T087.** Screenshots must be captured from a tree
  cut from `main`. The unmerged `feat/manual-serial-and-faster-lot-entry`
  changes the add-lot form's shape (T048/T049/T051), so capturing with it
  checked out would publish UI that v2.8.1 does not ship. T087 step 1 is the
  guard.
- **T085 and T086 are parallel.** The DataMatrix is generated from the GS1
  payload the seed already defines (`_DEMO_GTIN`, `_gs1_payload`), so the
  capture scene does not wait for the audit.
- **README and landing are one task (T088)** so the scanning story is written
  once and placed twice, rather than described in two voices.
- **Latent coupling with the remediation series**: `e2e/screenshots.js` reads
  `localStorage.getItem('access_token')` in its `api()` helper. T082 moves the
  access token into memory and will break it — update the script in that task.

---

## Series T090–T098 — Inventory at scale

Plan: [docs/plans/inventory-at-scale.md](../plans/inventory-at-scale.md)

La pantalla de inventario está construida para mirar un producto, no para
encontrar uno. Cada `StockCard` mide 105–160 px y con 20 productos la lista son
~2 600 px (3,8 pantallas), sin buscador, filtro ni orden, y con un bloque de
alertas que duplica la lista y crece con el problema. La serie la convierte en
un buscador: banner de alertas resumido, fila compacta, búsqueda en cliente,
destacados fijados por el usuario y grupos que por fin compensan.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T090 | Banner único de alertas agrupado por producto | — | Completed | — |
| T091 | Componente `StockRow`: la fila compacta | — | Completed | — |
| T092 | Cablear `StockRow` y retirar `StockCard` | T090, T091 | Completed | — |
| T093 | Buscador y chips de filtro | T092 | Completed | — |
| T094 | `UserStockPin`: modelo, serializer, endpoint y limpieza | — | Completed | — |
| T095 | Destacados: alfiler en el detalle y sección en la lista | T093, T094 | Completed | — |
| T096 | Grupos utilizables y restauración de scroll | T093 | Completed | — |
| T097 | Regresión completa de la serie | T095, T096 | Completed | — |
| T098 | Regenerar los screenshots de inventario | T097 | Completed | — |

### Execution order

```
T090 ──┐
       ├──→ T092 ──→ T093 ──┬──→ T096 ──┐
T091 ──┘                    │           │
                            ↓           │
T094 ──────────────────────→ T095 ──────┤
                                        ↓
                                      T097 ──→ T098
```

### Notes

- **T094 es paralelo desde el minuto cero.** El backend del alfiler no depende
  de nada del frontend; es el único camino fuera de la cadena principal.
- **T090 → T091 no existe como dependencia lógica**, y por eso son paralelas:
  T091 construye `StockRow` aislado, sin tocar `InventoryPage`. Las dos
  convergen en T092, que es quien reescribe la página. Ese orden evita que dos
  tareas grandes editen el mismo fichero.
- **T092 es la única con radio de impacto real en e2e.** Verificado por grep:
  `product-card` está en 4 specs + `helpers/locators.js` + `helpers/stocks.js`,
  `shared-badge` en 2 specs y `group-box` en 1. Los testids de alerta
  (`alert-box`, `critical-stock-alert`, …) y los de lote (`card-lot-row`,
  `consumption-row`, `depletion-date`) **no aparecen en e2e**, solo en tests
  unitarios — por eso T090 no arrastra riesgo de e2e.
- **Conservar `product-card` y `shared-badge` en la fila nueva es deliberado.**
  Renombrarlos obligaría a tocar los dos helpers y las cuatro specs sin ganar
  nada; los nombres siguen describiendo lo que son.
- **El gate que más riesgo corre es el de ramas (93, no 95).** El código de la
  serie es rico en ramas: prioridad de severidad, línea 2 condicional,
  predicados de chip y matching de búsqueda. Y Codecov comenta con cobertura de
  **parche**, que es un gate distinto del global.
- **Dos capas pegajosas se pisan.** La barra de búsqueda (T093) y las cabeceras
  de grupo (T096) necesitan `top` y `z-index` coordinados; T096 paso 2 lo
  cierra y lo verifica a 360 px.
- **`navigate(-1)` quedó descartado** tras encontrar tres puntos de entrada al
  detalle: desde `StockFormPage` un *back* devolvería al formulario recién
  enviado. T096 restaura el scroll y conserva el `<Link>`.
- **T098 no estaba en el plan.** Se añadió al crear las tareas: la serie deja
  obsoletos `inventory.png` y `stock-detail.png`, que el README y la landing
  publican. T087 es la referencia de cómo se hace, incluida la trampa de la
  rama.

---

## Series T099–T103 — Swipe to complete routines

Plan: [docs/plans/swipe-to-complete-routines.md](../plans/swipe-to-complete-routines.md)

Completar una rutina hoy es un botón de 32 px dentro de la tarjeta, solo en
«Hoy». La serie lo cambia por el modelo de Gmail en el móvil: deslizar la
tarjeta a la derecha la completa, con un fondo verde que crece con el dedo y
confirma al pasar el umbral. Con ratón la tarjeta reposa entreabierta y el ✓ del
fondo se pulsa con la misma animación. Las rutinas de «Próximas» también se
pueden completar, y el «Deshacer» de 5 s sustituye a cualquier confirmación.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T099 | Actualización optimista al completar una rutina de «Próximas» | — | Completed | Approved |
| T100 | Hook `useSwipeAction`: el gesto de deslizar | — | Completed | Approved |
| T101 | `RoutineCard` de dos capas: el fondo de acción | T100 | Completed | Approved |
| T102 | `DashboardPage`: flujo completo de completar deslizando | T099, T101 | Completed | Approved |
| T103 | E2E del gesto, regresión completa y screenshots | T102 | Completed | Approved |

### Execution order

```
T099 ─────────────────────┐
                          ├──→ T102 ──→ T103
T100 ──→ T101 ────────────┘
```

### Notes

- **T101 mantiene la paridad a propósito.** Construye la tarjeta nueva pero solo
  pinta la capa en rutinas `is_due`, como el botón actual. Abrir «Próximas» es
  un cambio de comportamiento y va entero en T102, con su helper e2e.
- **La etiqueta «Mark as done» no rompe los tests existentes.** Los unitarios
  buscan `/done/i` y Playwright compara `{ name: 'Done' }` por subcadena sin
  distinguir mayúsculas, así que ambos encuentran el ✓ nuevo sin tocarlos.
- **El ✓ bloqueado usa `aria-disabled`, no `disabled`**, para que el clic
  llegue y haga el tirón. Playwright lo trata como deshabilitado
  (`toBeDisabled` pasa y `.click()` esperaría para siempre); jest-dom no:
  en unitarios, afirmar el atributo.
- **Los specs e2e que pulsan el botón**: `routine-completion` (vía
  `markRoutineDone`) y, directamente, `offline-mutations`, `offline-read`,
  `offline-sync` y `pendingbadge-mobile-visual`. Este último mide un
  `boundingBox`, no compara capturas.
- **Lo que no se puede automatizar** (scroll frente a gesto en Safari/Chrome
  reales, VoiceOver/TalkBack con el ✓ semitapado) queda como checklist para el
  usuario en T103.

## Series T104–T108 — Mobile routines: visual polish, bottom bar and sign-out

Plan: [docs/plans/mobile-routines-visual-polish.md](../plans/mobile-routines-visual-polish.md)

La revisión de la pantalla de rutinas en móvil encontró elementos con forma de
botón que no lo son (el chevron y el indicador de compartida en cajas de 32 px)
y colores que se contradicen (franja verde junto a punto rojo, el tiempo en rojo
por falta de stock). La serie deja un significado por color, quita las cajas,
añade respuesta al toque, rotula la pestaña activa de la barra inferior sin
cambiar su alto y lleva el cierre de sesión al final de Ajustes, vaciando los
datos del usuario en el dispositivo.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T104 | Cerrar sesión limpio, al final de Ajustes | — | Completed | Approved |
| T105 | Barra inferior: texto solo en la pestaña activa, mismo alto, iconos nuevos | — | Completed | Approved |
| T106 | Colores de la tarjeta y del detalle: tiempo por tiempo, stock en su línea, franja con el estado de tiempo en reposo | — | Completed | Approved; revisión 2026-11-06 con defecto (T108 B1, corregido en `c3ffb45`) |
| T107 | Aspecto de tarjeta y fila: chevron suelto, respuesta al toque, icono de compartida sin caja | T106 | Completed | Approved |
| T108 | Verificación final: suites, E2E, capturas, emulación Android y revisión visual | T104, T105, T107 | Completed | Approved (QA4, 2026-11-07) |

### Execution order

```
T104 ──────────────────┐
T105 ──────────────────┼──→ T108
T106 ──→ T107 ─────────┘
```

### Notes

- **Requisito de la serie:** T099–T103 aprobadas por QA y con commit; la rama
  de esta serie sale de ahí.
- **T104 y T105 no tocan la tarjeta**; T106 y T107 sí, y van en orden.
- **El gesto no cambia** en ninguna tarea; el script Android de
  `docs/tasks/evidence/fix-auth-and-sync/android.mjs` lo vigila en T107 y T108.

---

## Series T109–T120 — Regulatory product data (CIMA/AEMPS)

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md)

Enlaza cada stock con los datos oficiales de su medicamento en CIMA (AEMPS) a
través del Código Nacional, que va dentro del GTIN español o se escribe a mano.
La página de producto muestra el nombre oficial, el suministro, la autorización,
las notas de seguridad y el prospecto por secciones. Además, se propone el
nombre oficial la primera vez. Una sincronización diaria detecta los cambios y
los envía en un push al día. El modelo de datos es genérico (`source`, nombres
neutros) y el código solo sirve a CIMA (`clients/aemps.py`).

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T109 | Cliente de la AEMPS (CIMA) y formato estándar de datos | — | Completed | Approved |
| T110 | Modelos regulatorios, enlace del stock, consulta asíncrona y refresco diario | T109 | Completed | Approved |
| T111 | API regulatoria del stock, backfill y semilla | T110 | Completed | Approved |
| T112 | CN en el formulario y desde el escaneo, y propuesta de nombre oficial | T111 | Completed | Approved |
| T113 | Sección «Información del medicamento» en la página de producto | T112 | Completed | Approved |
| T114 | E2E de la fase 1: CN, información del medicamento y propuesta de nombre | T113 | Completed | Approved |
| T115 | Prospecto en el backend: descarga, saneado, almacenamiento y endpoint | T111 | Completed | Approved |
| T116 | Prospecto en el frontend: acordeón de secciones | T113, T115 | Completed | Approved |
| T117 | Detección de cambios regulatorios: eventos y entregas | T111 | Completed | Approved |
| T118 | Push diario con los cambios regulatorios | T117 | Completed | Approved |
| T119 | Alertas regulatorias en el inventario y apertura desde la notificación | T118 | Completed | Approved |
| T120 | Verificación final de la serie regulatoria | T114, T116, T119 | Completed | Approved |

### Execution order

```
T109 ──→ T110 ──→ T111 ──┬──→ T112 ──→ T113 ──┬──→ T114 ─────────┐
                         │                    │                  │
                         ├──→ T115 ───────────┴──→ T116 ─────────┼──→ T120
                         │                                       │
                         └──→ T117 ──→ T118 ──→ T119 ────────────┘
```

### Notes

- **Fases**:
  - fase 1 = T109–T114; se puede publicar sola, porque T114 cierra con su
    propia E2E;
  - fase 2 = T115–T116;
  - fase 3 = T117–T119.

  Las fases 2 y 3 no dependen entre sí.
- **Frontera de CIMA**: fuera de `backend/apps/regulatory/clients/aemps.py`,
  nada lee nombres de campos de CIMA ni el JSON de `raw`. Cada tarea lo
  comprueba con grep.
- **Sin red en tests ni en E2E**: `REGULATORY_FETCH_ENABLED=false` en el modo
  test, en `test_settings` y en el `.env` de CI. Solo T111 (DoD 8), T113, T115
  y T120 hacen comprobaciones manuales contra la CIMA real en dev.
- **T109 puede corregir el plan**: sus cinco comprobaciones contra CIMA (dígito
  de control del CN, tipos de suministro, unicidad de las notas, rehabilitación
  y condiciones de reutilización) se resuelven antes de crear las tablas. Si
  las condiciones de reutilización impiden el uso previsto, la serie se para.
- **Semilla** (T111): el «Ibuprofen 600mg» deja el GTIN de FIASP; entran
  «Fast-acting insulin» (FIASP, problema de suministro activo, propuesta de
  nombre pendiente) y el CN de Hidroferol gotas en «Hidroferol drops».

## Series T121 — Añadir lote: elegir «Automático» o «Manual»

Plan: [docs/plans/add-lot-entry-mode.md](../plans/add-lot-entry-mode.md)

La entrada única «Añadir lote» se sustituye por dos botones del mismo peso:
«Automático» abre la cámara directamente y «Manual» abre el formulario. El
formulario se cierra al guardar: desaparecen el botón de escanear dentro de él
y «Guardar y añadir otro». El escáner gana una salida «Introducir a mano» y
deja de ofrecerse en equipos sin cámara. Solo frontend y E2E.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T121 | Escáner: icono QR, comprobación de cámara y salida «Introducir a mano» | — | Completed | — |
| T122 | `AddLotForm`: elegir «Automático» o «Manual» antes del formulario | T121 | Completed | — |
| T123 | E2E y capturas de la nueva entrada de lotes | T122 | Completed | — |

### Execution order

```
T121 ──→ T122 ──→ T123
```

### Notes

- **Publicar la serie entera**: T122 cambia testids y el texto del botón de
  enviar, y la CI ejecuta la E2E; hasta T123 la E2E falla. `/push` después de
  T123.
- Respecto al plan: además de `helpers/stocks.js` e `inventory.spec.js`, usan la
  entrada `csp.spec.js` (escáner bajo la CSP), `regulatory.spec.js` y la escena
  `scan-lot` de `e2e/screenshots.js`; están en T123.

## Series T124 — Consumir stock: las unidades correctas, y deslizar para consumir

Plan: [docs/plans/consume-stock-rules-and-swipe.md](../plans/consume-stock-rules-and-swipe.md)

Fase 1 (T124–T127): un solo orden de consumo en servidor y cliente — nunca un
lote caducado, dentro de un lote la caja empezada primero —; el selector
pregunta el lote, nunca la caja, y solo cuando hay más de un lote consumible;
`422 lot_expired`. Fase 2 (T128–T131): deshacer un consumo de stock, un flujo
único con «Deshacer» para el inventario y la página de producto, y el gesto de
deslizar en la fila del inventario, que sustituye al −1.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T124 | Backend: orden de consumo, nada caducado y cuándo hay elección | — | Completed | — |
| T125 | Frontend: el selector pregunta el lote, nunca la caja | — | Completed | — |
| T126 | Frontend: las rutinas solo preguntan si hay elección, y `lot_expired` | T124, T125 | Completed | — |
| T127 | Fase 1 de punta a punta: semilla y E2E de las reglas de consumo | T126 | Completed | — |
| T128 | Backend: deshacer un consumo de stock | T124 | Completed | — |
| T129 | Frontend: un único flujo para consumir una unidad, con «Deshacer» | T126, T128 | Completed | — |
| T130 | Frontend: deslizar una fila del inventario para consumir una unidad (revisada: serie T200) | T129, T205 | Completed | — |
| T131 | Cierre: E2E del gesto, «Deshacer», 320 px y capturas (revisada: serie T200) | T127, T130, T206 | Completed | — |

### Execution order

```
T124 ──┬──────────────→ T126 ──→ T127 ─────────────────┐
T125 ──┘                 │                              ├──→ T131
T124 ──→ T128 ──────────┴──→ T129 ──→ T130 ───────────┘
```

### Notes

- **Fases publicables**: la fase 1 se puede publicar sola tras T127; la fase 2,
  tras T131.
- **Tres copias del FEFO** hoy: `Stock.consume_lots` (backend),
  `lotsForSelection.js` y la optimista de `useConsumeStock.js`. Las dos últimas
  se unifican en una (T125); la del backend es la referencia (T124).
- **La página de producto deja de bloquear el consumo sin conexión** (T129): el
  consumo es encolable y se comporta como en el inventario (sin «Deshacer»).
- Independiente de la serie T121 (añadir lote): solo comparten i18n y alguna
  spec E2E.

---

## Series T132–T137 — Auditoría UX del frontend

Plan: [docs/plans/frontend-ux-audit.md](../plans/frontend-ux-audit.md)

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T132 | Auditoría UX: marco de referencia y lista de comprobación | — | Completed | — |
| T133 | Auditoría UX: matriz de capturas de todas las pantallas | — | Completed | — |
| T134 | Auditoría UX: mediciones automáticas (axe, contraste, objetivos, CSS, escala) | T133 | Completed | — |
| T135 | Auditoría UX: recorrido en el teléfono Android real | T132 | Completed | — |
| T136 | Auditoría UX: paleta de colores y modo oscuro | T132, T134 | Completed | — |
| T137 | Auditoría UX: informe final y propuesta de planes de mejora | T133, T134, T135, T136 | Completed | — |

### Execution order

```
T132 ──┬───────────────────────→ T135 ──┐
       └──────────────┐                 │
T133 ──→ T134 ────────┴──→ T136 ────────┴──→ T137
```

### Notes

- **Nada cambia en la app.** Scripts y evidencias viven en
  `docs/plans/frontend-ux-audit/` (gitignored); axe se instala solo en el
  contenedor desechable.
- **T135 necesita el teléfono conectado y autorizado para adb.**
- **No solapar** las capturas/mediciones con una ejecución de la E2E: comparten
  la base de datos sembrada.
- Las capturas se hacen sobre el `/fix` sin commitear del PR #105.

## Series T138 — Accessibility in CI (UX audit plan P7)

Plan: [docs/plans/a11y-ci.md](../plans/a11y-ci.md)

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T138 | E2E: axe sobre los 42 estados de la auditoría, bloqueante | — | Completed | — |
| T139 | Contraste en claro con la paleta elegida (U) | T138 | Completed | — |
| T140 | Etiquetas y nombres accesibles | T138 | Completed | — |
| T141 | Tamaño de los objetivos táctiles | T138 | Completed | — |
| T142 | Cierre: suite completa con axe bloqueante en verde | T139, T140, T141 | Completed | — |
| T143 | Fallos encontrados fuera de P7: reordenar categorías sin arrastre, segunda pista para «aviso» | — | Absorbida (T145 / fase 2) | — |

### Execution order

```
T138 ──┬──→ T139 ──┐
       ├──→ T140 ──┼──→ T142
       └──→ T141 ──┘
```

Todo se publica en un único PR al cerrar T142 (axe es bloqueante: `main` nunca
debe quedar en rojo).

## Series T144 — UX audit roadmap, fase 1: color, tipografía, modo oscuro y tamaño del texto (P1 + P6)

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md)

Fase 1 de 6. Las fases 2–6 (botones y barra inferior; modales; formularios e
idioma; avisos y deshacer; escritorio) se dividen en tareas al llegar a ellas.
T143 queda repartida: su pista de forma para «aviso» entra en T145 y el
reordenar sin arrastre en el modo «Editar» de la fase 2.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T144 | Perfil: campos `theme` y `text_size` | — | Completed | — |
| T145 | Funciones de color en claro y pista de forma para «aviso» | — | Completed | — |
| T146 | Escala tipográfica | — | Completed | — |
| T147 | Tema oscuro | T145 | Completed | — |
| T148 | Apariencia: tema, tamaño del texto e idioma en toda la app | T144, T146, T147 | Completed | — |
| T149 | Fase 1: cierre en verde y revisión en el móvil | T144–T148 | Completed | — |

### Execution order

```
T144 (backend) ───────────────────────────────┐
T145 (funciones de color) ──→ T147 (oscuro) ───┼──→ T148 (apariencia + Ajustes) ──→ T149 (cierre)
T146 (tipografía) ────────────────────────────┘
```

## Series T150 — UX audit roadmap, fase 2: botones, objetivos táctiles, barra inferior y acciones (P2)

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md)

Fase 2 de 6. Cierra UX-003, 006 (resto), 009, 012, 013, 014, 015 (resto), 017,
018, 032, 034, 035, 036 y 037, y la parte 1 de T143 (reordenar sin arrastre).

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T150 | Sistema de botones: cinco variantes, dos tamaños, objetivos de 44 px | — | Completed | — |
| T151 | Barra inferior V2 y variable `--nav-h` | — | Completed | — |
| T152 | Menú «Más» (`OverflowMenu`) y cabeceras de Producto y Rutina | T150 | Completed | — |
| T153 | Modo «Editar»: lotes de un producto y contactos | T150 | Completed | — |
| T154 | Categorías: modo «Editar» con Arriba/Abajo | T153 | Completed | — |
| T155 | Una sola franja de avisos y banner de instalación descartable | T151 | Completed | — |
| T156 | Estados vacíos con acción, icono del escáner y nombres en dos líneas | T150 | Completed | — |
| T158 | Barrido de «Extra grande» a 320 px: texto que se solapa | T150–T156 | Completed | — |
| T157 | Fase 2: cierre en verde, capturas y revisión en el móvil | T150–T156, T158 | Completed | — |

### Execution order

```
T150 (botones) ──┬──→ T152 (menú «Más» + cabeceras) ─────────────────────┐
                 ├──→ T153 («Editar»: lotes, contactos) ──→ T154 (categorías ↑↓) ──┤
                 └──→ T156 (vacíos, escáner, nombres) ────────────────────┤
T151 (barra V2) ─────→ T155 (franja de avisos) ───────────────────────────┴──→ T158 (Extra grande 320) ──→ T157 (cierre)
```

### Notes

- T155 depende de T151 solo porque las dos tocan `Layout.jsx`/`.module.css`.
- Cada tarea pasa la suite E2E completa una vez (mueven controles que
  `helpers/*.js` y `e2e/screenshots.js` usan); T157 hace las tres pasadas, las
  capturas y el móvil.
- T158 (añadida 2026-11-21, tras T153) barre todas las pantallas a 320 px con
  «Extra grande» antes del cierre: los solapamientos de texto no los ve ninguna
  comprobación automática, solo las capturas.
- Un único PR al cerrar T157, como en la fase 1.

---

## Series T200 — Inventario: una lista con filtros, varias categorías y deslizar para consumir

Plan: [docs/plans/inventory-rework.md](../plans/inventory-rework.md)

Va **antes** de las fases 3 y 4 del roadmap UX. Incluye T128–T131 de la serie T124
(T130 y T131 revisadas). Numeración desde T200 porque el código cita T159–T197 de
una numeración antigua.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T128 | Backend: deshacer un consumo de stock | T124 | Completed | — |
| T129 | Frontend: un único flujo para consumir una unidad, con «Deshacer» | T126, T128 | Completed | — |
| T200 | Backend: varias categorías por producto, modelo y migración | — | Completed | — |
| T201 | Backend: API de varias categorías y destacados sin límite | T200 | Completed | — |
| T202 | Frontend: elegir varias categorías y verlas en el producto | T201 | Completed | — |
| T203 | Frontend: un único semáforo para cada producto | — | Completed | — |
| T204 | Frontend: una sola lista con filtros y búsqueda global | T201, T203 | Completed | — |
| T205 | Frontend: fila de inventario limpia y alineada | T203, T204 | Completed | — |
| T130 | Frontend: deslizar hasta 1/3 para consumir | T129, T205 | Completed | — |
| T206 | Frontend: página de producto reordenada, con las alertas visibles | T202, T203 | Completed | — |
| T131 | Cierre: E2E, accesibilidad, 320 px, capturas y móvil | T127, T130, T206 | Completed | — |

### Execution order

```
T128 ──→ T129 ───────────────────────┐
                                     ▼
T200 ──→ T201 ──→ T204 ──→ T205 ──→ T130 ──→ T131
           │        ▲        ▲                ▲
           │  T203 ─┴────────┘                │
           │    └──────────┐                  │
           └──→ T202 ──→ T206 ────────────────┘
```

### PRs

1. **Deshacer:** T128, T129.
2. **Categorías:** T200, T201, T202.
3. **Inventario nuevo:** T203, T204, T205, T130 (juntas: la fila no queda sin botón ni gesto).
4. **Detalle y cierre:** T206, T131.

### Notes

- Cada tarea deja la suite E2E en verde y actualiza sus propias specs.
- La columna `Stock.group` y los campos antiguos de la API se eliminan en la versión
  siguiente, fuera de esta serie.
- T157 y T158 siguen pendientes para el resto de pantallas; T131 cubre inventario y
  producto.

---

## Series T207 — UX audit roadmap, fase 3: modales, «atrás» y teclado (P3)

Plan: [docs/plans/ux-phase-3-modals-back-keyboard.md](../plans/ux-phase-3-modals-back-keyboard.md)

Cierra UX-015 (botones de cerrar), 019, 023, 026, 027, 031 y 038, y el «atrás» del
menú «Más» encontrado en T157.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T207 | Pila de overlays: «atrás» de Android y Escape | — | Completed | — |
| T208 | `ModalFrame`: botón de cerrar, foco y toque fuera | T207 | Completed | — |
| T209 | «Más», pendientes, fechas, instalación y escáner en la pila | T208 | Completed | — |
| T210 | E2E de «atrás» y revisión en el móvil | T209 | Completed | — |
| T211 | Teclado: viewport, alto del modal y barra inferior | T208 | Completed | — |
| T212 | `FormActions`: un único orden de botones | T208 | Completed | — |
| T213 | Foco en el campo inválido, etiquetas y autofocus en táctil | T212 | Completed | — |
| T214 | Fase 3: cierre en verde, capturas y móvil | T210, T211, T213 | Completed | — |

### Execution order

```
T207 ──→ T208 ──→ T209 ──→ T210 ──────┐
           ├────→ T211 ───────────────┤
           └────→ T212 ──→ T213 ──────┴──→ T214
```

### PRs

1. **Modales y «atrás»:** T207, T208, T209, T210.
2. **Teclado y botones:** T211, T212.
3. **Formularios y cierre:** T213, T214.

### Notes

- El historial es lo más arriesgado: va primero y en su propia PR, con sus E2E.
- Sin iPhone para probar: el comportamiento del teclado solo se verifica en Android.

---

## Series T215 — Versiones mayores, probadas una a una

Plan: [docs/plans/major-dependency-upgrades.md](../plans/major-dependency-upgrades.md)

Tras mergear la fase 3 de UX y los límites de Dependabot (#142, #145), antes de la fase 4. Django sigue en 5.2 LTS; `python-dateutil` se mueve cuando Celery lo permita.

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T215 | GitHub Actions: checkout 7, setup-python 7, setup-node 7, codecov 7 | — | Completed | — |
| T216 | Vitest 5 y coverage-v8 5 | T215 | Completed | — |
| T217 | redis-py 8 | T216 | Completed | — |
| T218 | gunicorn 27 | T217 | Completed | — |
| T219 | i18next 27 y react-i18next 18 | T218 | Completed | — |
| T220 | vite-plugin-pwa 2 y assets-generator 2 | T219 | Pending | — |
| T221 | TypeScript 7 en el site | T220 | Pending | — |

### Execution order

```
T215 ──→ T216 ──→ T217 ──→ T218 ──→ T219 ──→ T220 ──→ T221
```

### PRs

Una por tarea, mergeada antes de empezar la siguiente, para aislar cualquier regresión.

## Series T222 — Template alignment, phase 1: Claude Code setup

Plan: [docs/plans/template-alignment-and-release.md](../plans/template-alignment-and-release.md)

Fase 1 de 4 del plan maestro (las fases 2–4 tendrán su propia serie). Una rama (`chore/claude-template-alignment`), un commit por tarea, un PR al terminar la serie (cierra #153).

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| T222 | Version plans and tasks, with security exclusions | — | Completed | Approved |
| T223 | CLAUDE.md principles, versioned settings and git conventions | T222 | Completed | Approved |
| T224 | QA subagent and commands, with the Refuting step | T223 | Completed | Approved |
| T225 | Project skills: architecture, API design, security, CI, memory | T223 | Completed | Approved |
| T226 | Vendored design and security skills, and nudge's visual system | T223 | Completed | Approved |
| T227 | Versioned MEMORY.md from the auto-memory | T225 | Completed | Approved |
| T228 | README "Development" section and docs/development.md | T224, T225, T226, T227 | Completed | Approved |

### Execution order

```
T222 ──→ T223 ──┬──→ T224 ────────────────┐
                ├──→ T225 ──→ T227 ───────┼──→ T228 ──→ /push (one PR)
                └──→ T226 ────────────────┘
```
