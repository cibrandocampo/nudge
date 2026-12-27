---
name: security
description: Security model of Nudge (sessions, throttles and lockout, permissions on shared data, headers and CSP, secrets, logs, containers) and the checklist to run before committing. Use before any commit that touches auth, user input, data access, endpoints, dependencies, headers or deployment. For a full audit use the security-audit skill.
---

# Security

The repository is **public**. Findings of the local security review that are not fixed yet are never
written into the repository (code comments, plans, tasks, `MEMORY.md`, PR bodies): describe the fix,
not the weakness, and keep the details local.

## The model — keep it intact

| Area | What is in place | Where |
|---|---|---|
| Access token | SimpleJWT, 2 h lifetime, `Authorization: Bearer`; held only in memory, never in storage | `SIMPLE_JWT` in `backend/nudge/settings.py`, `frontend/src/api/client.js` |
| Refresh token | 60 days, in the `nudge_refresh` cookie (httpOnly, `SameSite=Strict`, path `/api/auth/`, `Secure` per `SESSION_COOKIE_SECURE`, as the admin session and CSRF cookies); rotated on every refresh, the old one blacklisted, with a 10 s reuse window (a token rotated that recently is accepted once more, within its own session, for an active account: every token of a login carries its `sid`); logout revokes the whole session (`RevokedRefreshSession`); the cookie path checks `Origin`; logout also clears the cookie | `SIMPLE_JWT`, `apps/users/auth_cookies.py`, `apps/users/views.py` (`refresh_session`, `logout`) |
| Login | One method per account, no fallback: `sso`, `otp` (email code, `OTP_MAX_ATTEMPTS = 5` per code) or `password` (lockout after `LOGIN_LOCKOUT_ATTEMPTS = 5` failures in `LOGIN_LOCKOUT_WINDOW`, 15 min, shared by `setup/`). Every sign-in opens its session with `start_session` (`session_response` for the API, the SSO callback by itself): a rule for all of them goes there; answers that set the session cookie are not stored for idempotency. Django Admin has no sign-in of its own | `apps/users/views.py`, `services.py`, `auth_cookies.py`, `apps/idempotency/middleware.py` |
| Throttles | Per IP: `login_start` 10/h, `login_verify` 10/min (and `setup/`), `password_link` 10/min, `refresh` and `oidc` 30/min; per destination email: `email_dest` 3/h; per user: `change_password` 5/h (all `9999` under `DEBUG`) | `DEFAULT_THROTTLE_RATES` in `settings.py`, `apps/users/throttles.py` |
| Sign-up | Disposable email domains blocked (`BLOCK_DISPOSABLE_EMAIL`, on unless `DEBUG`); list synced weekly by a workflow | `apps/users/email_validation.py`, `disposable_email_domains*.txt` |
| Access table and accounts | What each method allows is a row in the database; users and access need `is_staff`; every change goes through `accounts.py`, which refuses to leave no administrator able to sign in; deactivating revokes the sessions; an account that is not active gets no code and no session | `SignInMethod`, `apps/users/accounts.py`, `administration.py` |
| Password links and first administrator | Django's signed token, 3 days, void once used, after `#` in the address, never logged. The password of `.env` only opens `setup/`, once | `apps/users/password_link.py`, `ensure_admin` |
| Identity provider | Authorization code with PKCE, state and nonce; `id_token` signature, `iss`, `aud`, `exp` checked, asymmetric algorithms only. An identity opens its account only while issuer, subject and email all match; an active PIN or password account with that email is linked only after proving it with its code or password (identity in the same cookie, other salt), and from then on is SSO only. The trip is in a signed cookie (`nudge_oidc`, httpOnly, `Lax`, 10 min); the redirect URI comes from the settings; nothing personal in URLs. `oidc_core` imports no Django | `backend/oidc_core/`, `apps/users/oidc.py` |
| Access to data | `IsAuthenticated` by default; querysets filtered by owner and `shared_with`; owner-only actions checked explicitly | `REST_FRAMEWORK`, `apps/core/permissions.py`, each viewset's `get_queryset` |
| Seed endpoint | Registered only when `seed_allowed()`; the `seed` command refuses what looks like a real installation | `apps/core/urls.py`, `apps/core/management/commands/seed.py` |
| Offline replays | `Idempotency-Key` per user; a reused key with another body is refused | `apps/idempotency/middleware.py` |
| Headers | Strict CSP from the production nginx: `script-src 'self' 'wasm-unsafe-eval'`, `style-src 'self'`, images `'self'` + `data:`, no third-party origins; `nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy` (camera self only). `vite preview` reads the same include; `e2e/tests/csp.spec.js` fails on any violation | `frontend/nginx-security-headers.conf`, `frontend/nginx.conf`, `frontend/vite.config.js` |
| Secrets | `.env` git-ignored, `.env.example` with placeholders; `*.pem` ignored; VAPID keys and `SECRET_KEY` from the environment | `.gitignore`, `docs/configuration.md` |
| Dependencies | Backend installs from hashed lockfiles; `pip-audit` and `npm audit --omit=dev` in CI; Dependabot monthly | `backend/requirements*.txt`, `.github/workflows/ci.yml`, `.github/dependabot.yml` |
| Containers | Production services run with a read-only root filesystem and `no-new-privileges` | `docker-compose.yml` |

## Checklist for every change

### Secrets
- [ ] No secret in code, tests, fixtures, commits, logs, task evidence or PR bodies. Test values are
      obviously fake; the documented dev seed (`admin`/`adminpass`, `DEMO_USERS_PASSWORD=change-me`)
      is the only real-looking credential allowed.
- [ ] New secrets come from settings, documented in `.env.example` (placeholder) and
      `docs/configuration.md`.

### Input
- [ ] Every input goes through a serializer with types and limits; no raw SQL built from input.
- [ ] No user-controlled path, URL or template name reaches the filesystem or the network. The CIMA
      client only calls the agency's fixed endpoints; regulatory HTML is sanitised
      (`apps/regulatory/sanitize.py`) before it is stored or shown.

### Access
- [ ] Every new view keeps `IsAuthenticated` (or states why not) and filters its queryset by owner /
      shared; tests for another user's object.
- [ ] Owner-only vs shared actions are explicit and tested.
- [ ] Endpoints that send email, check a secret or are expensive have a throttle.

### Data exposure
- [ ] Serializers list their fields; no password hashes, tokens or internal flags.
- [ ] Error bodies reveal nothing about other accounts beyond what the flow requires.
- [ ] Logs carry ids, never emails, codes, tokens or medicine data of a user.

### Frontend
- [ ] No `dangerouslySetInnerHTML` with unsanitised content, no inline `<script>`/`<style>`/`style=""`
      markup, nothing that needs a CSP exception; images from `'self'` or `data:` only.
- [ ] No new third-party origin (fonts, analytics, CDNs).
- [ ] External links use `rel="noopener noreferrer"`.

### Dependencies and deployment
- [ ] New dependencies are necessary, maintained and pinned (backend lockfile with hashes).
- [ ] Container hardening, CSP and headers unchanged unless the change is the point — then justified
      and `csp.spec.js` updated.

## How to apply

Read `git diff` line by line against the checklist. If something is uncertain, ask before committing.
Accepted risks are written next to the code and in the task file — unless writing them down would
document an open weakness: then they go to the local security review only.
