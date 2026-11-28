# T135 — Auditoría UX: recorrido en el teléfono Android real

## Context

Plan: [docs/plans/frontend-ux-audit.md](../plans/frontend-ux-audit.md),
sección «Pass 4 — Real device walk-through».

La emulación mide cajas pero no sabe qué se alcanza con el pulgar, si un
deslizamiento se dispara sin querer al hacer scroll, si el teclado tapa el
botón de guardar o cómo se ve la app instalada. Esta tarea recorre la app en el
**móvil Android del usuario**, con capturas reales y notas contrastadas con la
lista de comprobación de T132.

Necesita el teléfono **conectado por USB y autorizado para adb** (el
2026-11-18 `adb devices` salía vacío). Si no lo está, pedírselo al usuario
antes de empezar; no sustituir el dispositivo por emulación.

**Dependencies**: T132 (usa los IDs de `docs/plans/frontend-ux-audit/checklist.md`).

## Objective

Dejar en `docs/plans/frontend-ux-audit/device/` capturas del dispositivo y un
`NOTES.md` en español con observaciones por pantalla, cada una enlazada a un
ítem de la lista de comprobación, que T137 convertirá en hallazgos.

## Step 1 — Conectar el dispositivo

1. `adb devices -l` muestra el teléfono como `device` (no `unauthorized`). Si
   no, pedir al usuario que acepte el diálogo de depuración USB.
2. `adb reverse tcp:15173 tcp:15173` y abrir `http://localhost:15173` en Chrome
   del móvil (localhost es contexto seguro, así que la cámara funciona).
3. Registrar modelo, versión de Android, Chrome, tamaño y densidad:
   `adb shell getprop ro.product.model`, `adb shell getprop ro.build.version.release`,
   `adb shell wm size`, `adb shell wm density`,
   `adb shell dumpsys package com.android.chrome | grep versionName`.
4. Semilla limpia: `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py seed`.

## Step 2 — Herramientas de captura y toque

- Captura: `adb exec-out screencap -p > device/<pantalla>__<estado>.png`.
- Toques y gestos reproducibles: `adb shell input tap X Y` y
  `adb shell input swipe X1 Y1 X2 Y2 <ms>`. Para inspeccionar el DOM o leer
  cajas, Chrome DevTools remoto por CDP (`adb forward tcp:9222 localabstract:chrome_devtools_remote`),
  como en la memoria «Android touch QA».
- Si hace falta que el usuario toque algo (permiso de cámara, instalar la PWA),
  pedírselo con instrucciones concretas y esperar a que confirme.

## Step 3 — Recorrido

Para cada punto, captura(s) y una nota con: qué se hizo, qué pasó, ítem(s) de
la lista y una valoración (✅ cumple / ⚠️ dudoso / ❌ falla).

| # | Qué comprobar | Cómo |
|---|---------------|------|
| 1 | **Alcance del pulgar** de la acción principal en Hoy, Inventario, Producto, formularios y modales | superponer en la captura las zonas de pulgar (T132) y anotar dónde cae cada acción principal |
| 2 | **Deslizar para completar** una rutina | descubribilidad sin saber el gesto; ¿hay alternativa de un toque (WCAG 2.5.7)?; ¿se dispara al hacer scroll vertical? (`input swipe` diagonal) |
| 3 | **Consumir desde inventario y producto** | el botón −1/consumir y su respuesta; tiempo hasta ver el cambio |
| 4 | **Teclado en pantalla** | en el formulario de lote, de producto, de rutina, el login y los modales: ¿tapa el campo activo o el botón de guardar? |
| 5 | **Cámara y escáner** | permiso, «Automático», salida «Introducir a mano», qué pasa al denegar el permiso |
| 6 | **Letra del sistema al máximo** | Ajustes de Android → tamaño de fuente y de pantalla al máximo (o `adb shell settings put system font_scale 1.3`, restaurando después a su valor original, leído antes con `settings get`): Hoy, Inventario, Producto, Ajustes |
| 7 | **App instalada (standalone)** | instalar la PWA (con permiso del usuario), abrirla: barra de estado, zonas seguras, botón atrás de Android en cada pantalla y en modales |
| 8 | **Sin conexión** | modo avión: banner, rutas bloqueadas, acciones encoladas, vuelta a la conexión |
| 9 | **Feedback táctil** | ¿todo lo que se toca responde visiblemente en < 100 ms (estado *pressed*)? |
| 10 | **Errores** | credenciales incorrectas, formulario con campo obligatorio vacío, cantidad no válida |

Al terminar, **restaurar** cualquier ajuste del teléfono que se haya cambiado
(escala de fuente) y anotarlo.

## Step 4 — Notas

`device/NOTES.md`: cabecera con el dispositivo (Step 1.3), luego una sección
por punto del Step 3 con la tabla «Observación · Captura · Ítem · Valoración».
Sin propuestas de solución (T137).

## DoD — Definition of Done

1. Dispositivo registrado: `head -20 docs/plans/frontend-ux-audit/device/NOTES.md` muestra modelo, Android, Chrome, tamaño y densidad.
2. Los 10 puntos tienen sección: `grep -cE "^## [0-9]+\." docs/plans/frontend-ux-audit/device/NOTES.md` = 10.
3. Cada observación cita un ítem existente de la lista: todo ID citado en `NOTES.md` aparece en `checklist.md` (comparar `grep -oE "\b[A-Z]{1,2}-[0-9]{2}\b"` de ambos ficheros; ningún ID huérfano).
4. Al menos una captura por punto: `ls docs/plans/frontend-ux-audit/device/*.png | wc -l` ≥ 10, y toda captura citada existe.
5. Ajustes restaurados: `adb shell settings get system font_scale` igual al valor inicial anotado.
6. `git status --short` sin ficheros nuevos de esta tarea.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Dispositivo | comandos del Step 1.3 | `evidence/T135/device.txt` | modelo, Android, Chrome, tamaño, densidad |
| 2 | Secciones | grep del DoD 2 | `evidence/T135/sections.txt` | 10 |
| 3 | IDs válidos | comparación del DoD 3 | `evidence/T135/ids.txt` | sin huérfanos |
| 4 | Capturas | `ls device/*.png` + comprobación de citadas | `evidence/T135/screens.txt` | ≥ 10, todas existen |
| 5 | Ajustes restaurados | `adb shell settings get system font_scale` antes y después | `evidence/T135/restore.txt` | iguales |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/plans/frontend-ux-audit/device/*.png` | CREATE |
| `docs/plans/frontend-ux-audit/device/NOTES.md` | CREATE |

## Execution evidence

**Date**: 2026-11-18 (17:55–18:13)
**Branch**: `feat/add-lot-entry-modes` (uncommitted PR #105 `/fix` changes present; this task adds nothing to the repo tree)
**Device**: Samsung Galaxy S23+ (SM-S916B), Android 17, Chrome 157.0.8103.78, 411 × 799 CSS px
**Modified files** (all gitignored):
- `docs/plans/frontend-ux-audit/device/NOTES.md` — CREATED: device header + the 10 points, every observation with screenshot, checklist IDs and rating.
- `docs/plans/frontend-ux-audit/device/*.png` (53) and `01__thumb-*.json` (element boxes per screen) — CREATED.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Device recorded | `docs/tasks/evidence/T135/device.txt`, `notes_header.txt` | PASS |
| 2 | The 10 points have a section | `docs/tasks/evidence/T135/sections.txt` | PASS (10) |
| 3 | Every cited ID exists in the checklist | `docs/tasks/evidence/T135/ids.txt` | PASS (51 IDs, 0 orphans) |
| 4 | ≥ 10 screenshots, every cited one exists | `docs/tasks/evidence/T135/screens.txt` | PASS (53 files, 46 cited, 0 missing) |
| 5 | Phone settings restored | `docs/tasks/evidence/T135/restore.txt`, `pwa_restore.txt` | PASS — font_scale 1.0 → 2.0 → read back 1.0 at 18:06; re-checked 1.0 again at 19:59 after the phone was reconnected. The test PWA was uninstalled; WebAPK list identical to before |
| 6 | No new repo files | `docs/tasks/evidence/T135/git_status.txt` | PASS (only the 9 pre-existing `/fix` files) |

### Design decisions

- **Real input, read-only inspection**: taps, swipes, holds and typing go through Android (`adb shell input …`); DevTools remote (`connectOverCDP`) is used only to read the DOM and positions. Playwright locators do not work against this remote Chrome; `page.evaluate` does.
- **Choosing the tab**: the phone keeps several app tabs that all report `visible`; the helper picks the one whose `requestAnimationFrame` fires. A duplicate `/login` tab of the dev app opened by `am start` was closed.
- **Offline**: airplane mode is useless with `adb reverse` (the server comes over USB) and CDP network emulation proved unreliable (ends with the session; the banner cleared after 20 s while still emulated). The app's dev reachability hook was used; the real queued state is covered by T133.
- **Camera permission denied: not verified on the device.** The CDP permission override does not block `getUserMedia` on Android Chrome, and the user's site settings were deliberately not changed. Recorded as ⚠️ in NOTES §5.
- **The user's password manager (Bitwarden) offered to save the test password twice; it was dismissed ("Non, grazas"), nothing was saved.**
- **The dev DB was reseeded at the start and at the end**, so the phone's session is stale: the next visit asks to log in (401 → login, no error).
- **Emulation caveat found**: the real phone renders the 4 px touch strip on routine cards; Playwright's emulated contexts rendered the wide mouse strip. Noted at the top of NOTES.md for T137.
