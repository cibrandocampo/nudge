# T075 — Descomponer `SettingsPage` en secciones autocontenidas

## Context

> **Ajustada 2026-11-07** (revisión de vigencia, `INDEX.md`): el hueco de
> cobertura que motivaba en parte esta tarea ya no existe — `d1ce689` («test:
> cover every branch of SettingsPage») dejó la página al 100 % en las cuatro
> métricas. Y la página creció: T104 (#93) añadió al final la sección de
> cerrar sesión (con el aviso de cambios sin sincronizar) y está la tarjeta de
> instalar (`InstallCard`). Hoy son 703 líneas con 14 `useState` y nueve
> bloques: perfil, contactos, push (`#push`), horas de silencio, hora del
> resumen diario, idioma, zona horaria, instalar y cerrar sesión. La razón que
> queda es de diseño: estado, orquestación y presentación mezclados.

Hallazgo Q1 de `docs/plans/technical-review.md`: `SettingsPage.jsx` concentra
perfil, idioma, push, horas de silencio y contactos — estado de formulario +
orquestación + presentación en un componente. El patrón a seguir es el del
refactor de StockDetail (#75, plan `stock-frontend-refactor.md`, tareas
T037-T045). Plan: `docs/plans/technical-review-remediation.md`, oleada H.

**Dependencies**: None.

## Objective

`SettingsPage` queda como composición de secciones; cada sección posee su
estado y sus mutaciones y es testeable de forma aislada. Criterio estructural
(no de líneas): **cero estado de formulario en el componente de página**.

## Step 1 — Extraer secciones

Nuevos componentes en `frontend/src/components/settings/`:

| Componente | Se lleva de la página |
|------------|----------------------|
| `ProfileSection` | nombre/apellidos, cambio de contraseña (modal trigger) |
| `ContactsSection` | alta por email, listado, borrado con ConfirmModal |
| `NotificationsSection` | push subscribe/unsubscribe, flash por hash `#push` |
| `QuietHoursSection` | toggle + rangos + aviso de solapamiento (`isInQuietHours`) |
| `DailyTimeSection` | hora del resumen diario (debounce de guardado) |
| `LanguageSection` | selector de idioma + sync con i18n |
| `TimezoneSection` | combobox de zona horaria |
| `SignOutSection` | botón de cerrar sesión + `ConfirmModal` de cambios sin sincronizar (`pendingChangesCount`, T104) |

`InstallCard` ya es un componente propio: la página solo lo coloca. Agrupar
secciones pequeñas (p. ej. horas de silencio + resumen diario) es válido si
comparten estado; el criterio es el estructural de abajo, no el número de
ficheros.

Reglas:
- Cada sección usa sus propios hooks (`useUpdateMe`, `useContacts`, etc.) —
  la página no pasa callbacks de negocio, como mucho props de presentación.
- El debounce de guardado de horas (`timeSaveTimer`) vive en la sección que
  lo usa (o en un hook `useDebouncedPatch` si dos secciones lo repiten).
- El scroll-to-hash + flash se queda en la página (es orquestación de página
  legítima) pero el id de destino lo declara cada sección.
- CSS: cada sección con su `.module.css` o reutilizando
  `styles/{forms,cards,buttons}.module.css`. El guard de T044
  (`cssModuleReferences.test.js`) vigilará las referencias — no moverse
  clases sin verificarlo.

## Step 2 — Tests por sección

Migrar los tests actuales de `SettingsPage.test.jsx` a un fichero por sección
(mover asserts, no reescribirlos). Hoy cubren el 100 % de la página
(`d1ce689`): el reparto no puede perder ninguna rama. Comparar la cobertura de
la página antes con la de página + secciones después; cualquier rama que quede
descubierta es un assert que se perdió en la mudanza.

## Step 3 — Verificación

- Suite unit + coverage.
- E2E `settings.spec.js` y `auth.spec.js` sin cambios (la UI no cambia visualmente).
- Manual en dev: recorrer todas las secciones, incluido el deep-link `#push` y cerrar sesión con y sin cambios pendientes (como en `docs/tasks/evidence/T104/`).

## DoD — Definition of Done

1. `SettingsPage.jsx` sin `useState` de datos de formulario: `grep -c "useState" frontend/src/pages/SettingsPage.jsx` ≤ 2 (solo orquestación de página: flash/modal si acaso).
2. `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage` con gates PASS y `SettingsPage` + `components/settings/*` al 100 % en las cuatro métricas (el nivel que tiene hoy la página).
3. `settings.spec.js` y `auth.spec.js` (cerrar sesión desde Ajustes, T104) E2E en verde en `chromium-dev`.
4. Guard de CSS modules en verde (incluido en la suite unit).
5. `npm run lint -- --max-warnings 0` y `npm run format:check` limpios.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Página delgada | `wc -l frontend/src/pages/SettingsPage.jsx frontend/src/components/settings/*.jsx` | `sizes.txt` | Página = composición; secciones autocontenidas |
| 2 | Cobertura | `… exec frontend npm run test:coverage 2>&1 \| tail -15` | `coverage.txt` | Gates PASS |
| 3 | E2E settings | `docker run … nudge-e2e npx playwright test settings --project=chromium-dev 2>&1 \| tail -5` | `e2e_settings.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/SettingsPage.jsx` | MODIFY (queda composición) |
| `frontend/src/components/settings/*.jsx` + `.module.css` | CREATE (una por sección del Step 1) |
| `frontend/src/pages/__tests__/SettingsPage.test.jsx` | MODIFY (reparto) |
| `frontend/src/components/__tests__/settings/*.test.jsx` | CREATE |
