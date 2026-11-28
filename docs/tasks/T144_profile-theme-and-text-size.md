# T144 — Perfil: campos `theme` y `text_size`

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 1
(P1 + P6), «Backend».

El usuario decidió (2026-11-19) que el tema («Sistema / Claro / Oscuro») y el
tamaño del texto («Normal / Grande / Muy grande») se guardan **en el perfil**,
como el idioma, para que le sigan a todos sus dispositivos. Esta tarea añade
los dos campos al modelo y a la API; T148 los usa en el frontend.

**Dependencies**: None.

## Objective

`GET /api/auth/me/` devuelve `theme` y `text_size`, y `PATCH /api/auth/me/`
los acepta y valida, sin tocar `settings_updated_at`.

## Step 1 — Modelo y migración

En `backend/apps/users/models.py`, en `User`:

- `theme = models.CharField(max_length=8, choices=[("system", ...), ("light", ...), ("dark", ...)], default="system")`
- `text_size = models.CharField(max_length=8, choices=[("normal", ...), ("large", ...), ("xlarge", ...)], default="normal")`

Las etiquetas de las opciones van con `gettext_lazy` (el admin está traducido).
Usar `models.TextChoices` si es el patrón del proyecto (mirar `language`).
Migración con `makemigrations users` + `migrate`.

## Step 2 — Serializers

En `backend/apps/users/serializers.py`:

- `UserSerializer.fields`: añadir `theme` y `text_size` (lectura y escritura,
  no en `read_only_fields`).
- `UserUpdateSerializer.fields`: añadir los dos.
- **No** añadirlos a `SETTINGS_FIELDS`: ese conjunto decide cuándo se
  actualiza `settings_updated_at`, que existe para el planificador de
  notificaciones (lo lee como ETag). Cambiar el tema no afecta a las
  notificaciones.

## Step 3 — Admin y seed

- Si `UserAdmin` lista los campos de ajustes (`language`, `timezone`) en un
  fieldset, añadir los dos ahí.
- El seed (`backend/apps/core/management/commands/seed.py`) no necesita
  cambios: los valores por defecto son los correctos para los usuarios de
  demostración. Comprobar que `seed` sigue funcionando.

## Step 4 — Tests

En los tests de `users` (`backend/apps/users/tests*`), junto a los de
`language`:

1. `GET /api/auth/me/` incluye `theme == "system"` y `text_size == "normal"`
   para un usuario nuevo.
2. `PATCH` con `{"theme": "dark"}` → 200 y persiste; igual con
   `{"text_size": "xlarge"}`.
3. Valor inválido (`{"theme": "blue"}`, `{"text_size": "huge"}`) → 400 con el
   error en ese campo.
4. `PATCH` de `theme` o `text_size` **no** cambia `settings_updated_at`; un
   `PATCH` de `language` sí (control).
5. Si hay un test que congela la lista exacta de campos de `/me/` (buscar
   `assertEqual(set(res.data`), actualizarlo.

## DoD — Definition of Done

1. Migración creada y aplicada; `makemigrations --check` sin cambios pendientes.
2. Los cinco casos del Step 4 existen y pasan.
3. Suite completa del backend en verde; `ruff check` y `ruff format --check` limpios.
4. `python manage.py seed` termina sin errores.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Migraciones | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py makemigrations --check --dry-run 2>&1` | `evidence/T144/migrations.txt` | «No changes detected» |
| 2 | Tests de users | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.users 2>&1` | `evidence/T144/users_tests.txt` | OK, 0 fallos |
| 3 | Suite backend + lint | `… exec backend python manage.py test 2>&1`; `… exec backend ruff check . && … ruff format --check .` | `evidence/T144/backend_tests.txt`, `evidence/T144/ruff.txt` | OK; sin errores |
| 4 | Seed | `… exec backend python manage.py seed 2>&1` | `evidence/T144/seed.txt` | sin traceback |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/users/models.py` | MODIFY |
| `backend/apps/users/migrations/00XX_user_theme_text_size.py` | CREATE |
| `backend/apps/users/serializers.py` | MODIFY |
| `backend/apps/users/admin.py` | MODIFY (si lista los ajustes) |
| `backend/apps/users/tests*` | MODIFY |

## Execution evidence

**Date**: 2026-11-19
**Branch**: `feat/appearance-phase1` (from `main` after #109)
**Modified files**:
- `backend/apps/users/models.py` — `THEME_CHOICES`, `TEXT_SIZE_CHOICES`; `User.theme` (default `system`) and `User.text_size` (default `normal`), with a comment on why they do not bump `settings_updated_at`.
- `backend/apps/users/migrations/0006_user_theme_text_size.py` — additive, with defaults (formatted with ruff).
- `backend/apps/users/serializers.py` — both fields in `UserSerializer` and `UserUpdateSerializer`; not in `SETTINGS_FIELDS`.
- `backend/apps/users/admin.py` — both fields in the «Nudge settings» fieldsets (edit and add).
- `backend/apps/users/tests.py` — 6 tests: defaults on `GET /me/`, PATCH of each field, 400 on an invalid value of each (value unchanged), and an appearance PATCH that leaves `settings_updated_at` alone (the existing `test_patch_language_bumps` is the control).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Migration applied, nothing pending | `docs/tasks/evidence/T144/migrations.txt` | PASS («No changes detected») |
| 2 | Step 4 cases | `docs/tasks/evidence/T144/users_tests.txt` | PASS (159 users tests, OK) |
| 3 | Full backend suite, ruff | `docs/tasks/evidence/T144/backend_tests.txt`, `ruff.txt` | PASS (1129 OK; check and format clean) |
| 4 | Seed | `docs/tasks/evidence/T144/seed.txt` | PASS (exit 0, every seeded user `system`/`normal`) |

### Design decisions

- **Plain choice lists, untranslated labels**, like the existing `LANGUAGE_CHOICES` and `AUTH_METHOD_CHOICES`, rather than the `gettext_lazy` labels the task suggested: the model has no translated choices today, and the labels users read live in the frontend i18n (T148).
- **No test froze the exact field list of `/me/`** (Step 4.5): nothing to update.
