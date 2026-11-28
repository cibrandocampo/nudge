# T062 — Protección de fuerza bruta en endpoints de contraseña

## Context

> **Anclajes actualizados 2026-11-07** (revisión de vigencia, `INDEX.md`): los números de línea apuntan a `main` en `ab5f1ba`. Las tareas anteriores de la serie los volverán a mover; anclar por nombre de función.

Hallazgo S4 de `docs/plans/technical-review.md`: `change_password`
(`backend/apps/users/views.py:145-158`) no tiene throttle — una sesión robada
puede probar contraseñas sin límite — y el camino password de `login_verify`
solo tiene throttle por IP (10/min), sin lockout por cuenta como sí tiene OTP
(`LoginCode.attempts >= 5`). Plan: `docs/plans/technical-review-remediation.md`,
oleada C. Decisión delegada del plan: el contador se implementa como **modelo
dedicado con ventana temporal**, simétrico a `LoginCode`.

**Dependencies**: None.

## Objective

Ni `change_password` ni el login por contraseña permiten más de un puñado de
intentos fallidos por cuenta en una ventana de tiempo, con tests que fijan los
umbrales.

## Step 1 — Throttle en `change_password`

Añadir un `UserRateThrottle` con scope propio:

```python
class ChangePasswordThrottle(UserRateThrottle):
    scope = "change_password"
```

Rate en `settings.py`: `"change_password": "9999/minute" if DEBUG else "5/hour"`
(mismo patrón DEBUG-aware que las demás rates, `settings.py:178-191`).
Aplicar con `@throttle_classes([ChangePasswordThrottle])`.

## Step 2 — Lockout por cuenta en login por contraseña

Modelo `FailedLoginAttempt` en `apps/users/models.py`:

```python
class FailedLoginAttempt(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="failed_logins")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["user", "created_at"])]
```

Lógica en `login_verify` (camino password, `views.py:128-132`):

- Antes de `check_password`: si el usuario acumula ≥ 5 filas en los últimos
  15 minutos → 429 `{"error": "locked"}` (o 400 con código `locked`; elegir
  429 por semántica y documentarlo).
- `check_password` falla → crear fila y responder `invalid` como hoy.
- `check_password` acierta → borrar las filas del usuario (reset).

Constantes `LOGIN_LOCKOUT_ATTEMPTS = 5` / `LOGIN_LOCKOUT_WINDOW` en
`services.py`, junto a `OTP_MAX_ATTEMPTS` para que las políticas convivan a la
vista. Limpieza: extender la tarea diaria `cleanup_login_codes`
(`apps/users/tasks.py`) para purgar también `FailedLoginAttempt` viejos.

## Step 3 — Migración y tests

`makemigrations users` + `migrate` (vía `exec backend python manage.py …`).

Tests (`apps.users`):
1. 5 fallos de password en la ventana → el 6º intento devuelve `locked`
   aunque la contraseña sea correcta.
2. Login correcto tras 4 fallos → entra y resetea el contador.
3. `change_password`: el 6º intento en la hora → 429 (usar
   `override_settings` para una rate pequeña testeable o simular el throttle).
4. El lockout NO afecta al camino OTP (que tiene su propio mecanismo).
5. La tarea de limpieza purga intentos antiguos.

## DoD — Definition of Done

1. Suite backend completa en verde: `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test`.
2. Migración única y reversible: `python manage.py migrate users <anterior>` y re-migrate funcionan.
3. Los 5 tests del paso 3 existen.
4. Frontend sin cambios necesarios: verificación manual de que un `locked` en login muestra el error genérico de credenciales (aceptable) — si la UX resultara confusa, anotar follow-up, no ampliar el alcance aquí.
5. `ruff check .` limpio.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests users | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.users 2>&1 \| tail -5` | `users_tests.txt` | "OK", 0 failures |
| 2 | Tests lockout | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.users -v 2 2>&1 \| grep -iE 'lock\|throttle'` | `lockout_tests.txt` | Tests listados como ok |
| 3 | Migración | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py showmigrations users 2>&1 \| tail -5` | `migrations.txt` | Nueva migración aplicada [X] |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/users/models.py` | MODIFY (`FailedLoginAttempt`) |
| `backend/apps/users/migrations/00XX_failedloginattempt.py` | CREATE (generada) |
| `backend/apps/users/views.py` | MODIFY (`login_verify`, `change_password`) |
| `backend/apps/users/throttles.py` | MODIFY (`ChangePasswordThrottle`) |
| `backend/apps/users/services.py` | MODIFY (constantes de lockout) |
| `backend/apps/users/tasks.py` | MODIFY (limpieza) |
| `backend/nudge/settings.py` | MODIFY (rate nueva) |
| `backend/apps/users/tests.py` | MODIFY |

## Execution evidence

**Date**: 2026-11-23
**Modified files**: `backend/apps/users/{models,services,tasks,throttles,views,urls,tests}.py`, migration `0007_failedloginattempt`, `backend/nudge/settings.py`; `frontend/src/components/ChangePasswordModal.jsx` and its test.

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Users tests, full backend (1220), Ruff | `evidence/T062/users_tests.txt`, `backend_full.txt` | PASS |
| 2 | Lockout and throttle tests listed as ok (11) | `evidence/T062/lockout_tests.txt` | PASS |
| 3 | Migration applied, reversed and reapplied | `evidence/T062/migrations.txt` | PASS |
| 4 | Live: 5 failures, then the right password gets 429 on both login routes | `evidence/T062/live_lockout.txt` | PASS |
| 5 | Frontend (2344) with coverage, lint, format | `evidence/T062/frontend.txt` | PASS |
| 6 | Full E2E, no retries: 302 passed, 0 backend reloads | `evidence/T062/e2e.txt`, `reloads.txt` | PASS |

### Design decisions

- `/api/auth/token/` shares the lockout: it also checks passwords and would otherwise bypass it.
- A locked attempt adds no row, so the lock ends 15 minutes after the failures instead of being extended by whoever keeps trying.
- The modal shows the translated rate-limit text: DRF's throttle detail is English.
- Accepted trade-off: someone who knows an email can lock its password login for 15 minutes. It grants no access.
- `hooks/mutations/useChangePassword.js` is unused and sends the wrong field (`old_password`). The modal calls the API directly and works. Left for a cleanup task.
