# T060 — Logout con revocación del refresh token

## Context

> **Ajustada 2026-11-07** (revisión de vigencia, `INDEX.md`): T104 (#93) ya
> rehízo `logout()` — es `async`, da de baja el push, borra los tokens, vacía
> la cola offline y la caché (memoria e IndexedDB) — pero **sigue sin revocar
> el refresh en el servidor**. Esta tarea añade solo esa pieza, encajada en el
> `logout()` actual. Además, el endpoint pasa a no exigir el access token (ver
> Step 1): `api.request` reintenta un 401 refrescando con el `refresh_token`
> de `localStorage`, y si el access ha caducado justo al cerrar sesión el POST
> autenticado moriría sin revocar nada.

Hallazgo S1 (fase 1) de `docs/plans/technical-review.md`: cerrar sesión solo
limpia el dispositivo; el refresh token sigue siendo válido en el servidor
durante hasta 60 días. La app `rest_framework_simplejwt.token_blacklist` ya
está instalada (`settings.py:55`) pero solo actúa en la rotación. Plan:
`docs/plans/technical-review-remediation.md`, oleada C. T081 (cookie httpOnly)
construirá sobre este endpoint.

**Dependencies**: None.

## Objective

Cerrar sesión revoca el refresh token en el servidor; un refresh posterior con
ese token devuelve 401.

## Step 1 — Endpoint de logout

En `backend/apps/users/views.py`, vista `logout` (`POST /api/auth/logout/`):

```python
@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
def logout(request):
    refresh = request.data.get("refresh", "")
    try:
        RefreshToken(refresh).blacklist()
    except TokenError:
        pass  # ya inválido/expirado — logout es idempotente
    return Response(status=status.HTTP_204_NO_CONTENT)
```

Registrar en `backend/apps/users/urls.py` como `logout/`. Decisiones:

- **Nunca falla** hacia el cliente (204 incluso con token inválido): revocar si
  se puede y no bloquear jamás la salida del usuario.
- **Sin autenticación**: la credencial es el propio refresh token (quien lo
  tiene ya podría usarlo; revocarlo solo le quita poder). Es el mismo criterio
  que `TokenBlacklistView` de simplejwt. `authentication_classes([])` evita
  que un access caducado en la cabecera convierta la petición en 401.
- Throttle: el de usuario anónimo por defecto basta; no añadir uno propio.

## Step 2 — Llamada desde el frontend

En `frontend/src/contexts/AuthContext.jsx`, `logout()` (versión de T104):

1. Tras `await unsubscribeFromPush()` y **antes** de
   `localStorage.removeItem(...)`, leer `refresh_token`.
2. Enviarlo con `fetch` directo a `/api/auth/logout/` (no `api.post`: su
   reintento de 401 y su limpieza de tokens/redirección no pintan nada aquí),
   **fire-and-forget** con `keepalive: true` y `.catch(() => {})`. Offline o
   con el servidor caído, la limpieza local procede igual y el token expira
   por su cuenta.
3. El resto del `logout()` de T104 no cambia, ni su orden (el comentario sobre
   `setQueryData(['me'], null)` antes de `clear()` sigue mandando).

## Step 3 — Tests

Backend (`apps.users`):
1. Logout con refresh válido → 204 y el refresh queda blacklisteado
   (`POST /api/auth/refresh/` con él → 401).
2. Logout con token basura o sin cuerpo → 204 (idempotente).
3. Logout con un access caducado en `Authorization` y refresh válido → 204 y
   revocado (no lo bloquea la autenticación).

Frontend (`AuthContext.test.jsx`, junto a los tests de logout de T104):
4. `logout()` envía el POST con el refresh que había **antes** de borrarlo.
5. Si el POST rechaza (red caída), `logout()` resuelve igual y el estado queda
   limpio (tokens, cola, caché), como hoy.

## DoD — Definition of Done

1. Suite backend en verde: `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.users` y suite completa.
2. `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run` en verde.
3. Verificación manual en dev: login → logout → intentar `POST /api/auth/refresh/` con el refresh viejo (curl) → 401.
4. Lint/format limpios en ambos stacks.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests backend | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.users 2>&1 \| tail -5` | `users_tests.txt` | "OK", 0 failures |
| 2 | Tests frontend | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run 2>&1 \| tail -10` | `vitest.txt` | 0 failed |
| 3 | Revocación real | `curl -s -o /dev/null -w '%{http_code}' -X POST http://localhost:18000/api/auth/refresh/ -H 'Content-Type: application/json' -d '{"refresh":"<token tras logout>"}'` | `revoked_401.txt` | 401 |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/users/views.py` | MODIFY |
| `backend/apps/users/urls.py` | MODIFY |
| `backend/apps/users/tests.py` | MODIFY |
| `frontend/src/contexts/AuthContext.jsx` | MODIFY |
| `frontend/src/contexts/__tests__/AuthContext.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-11-23
**Modified files**: `backend/apps/users/views.py`, `urls.py`, `tests.py`; `frontend/src/contexts/AuthContext.jsx` and its test.

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Users tests (166), Ruff | `evidence/T060/users_tests.txt` | PASS |
| 2 | Frontend (2343), ESLint | `evidence/T060/vitest.txt` | PASS |
| 3 | Live: logout 204, refresh afterwards 401 | `evidence/T060/revoked_401.txt` | PASS |

Beyond the task: malformed JSON and non-string tokens also answer 204, so nothing can block signing out.
