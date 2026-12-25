# Development environment

## Requirements

- Docker and Docker Compose installed on your machine.
- A `.env` file at the project root (copy `.env.example` and fill in the values).

## Makefile

All common tasks have a `make` shortcut. Run `make help` to see the full list.

| Target | Description |
|--------|-------------|
| `make dev-up` | Start dev environment |
| `make dev-down` | Stop dev environment |
| `make dev-logs` | Tail dev logs (`make dev-logs s=backend`) |
| `make dev-ps` | Show container status |
| `make test` | Run all tests (backend + frontend) |
| `make test-backend` | Run backend tests |
| `make test-frontend` | Run frontend tests with coverage |
| `make test-e2e` | Run Playwright e2e tests |
| `make lint` | Check lint (backend + frontend) |
| `make format` | Auto-format (backend + frontend) |
| `make format-check` | Check formatting without applying |
| `make qa` | Full QA pipeline: lint + format-check + test |
| `make db-migrate` | Apply migrations |
| `make db-makemigrations` | Create new migrations |
| `make db-shell` | Open PostgreSQL shell |
| `make shell-backend` | Open shell in backend container |
| `make django-shell` | Open Django interactive shell |
| `make hooks` | Install git pre-commit hook |

The raw `docker compose` commands are documented below for reference.

## Start the environment

```bash
make dev-up
```

Available services (host ports prefixed with "1" to avoid clashes
with other local projects on the standard ports):

| Service       | URL                              |
|---------------|----------------------------------|
| Backend       | http://localhost:18000           |
| Frontend      | http://localhost:15173           |
| Django Admin  | http://localhost:18000/admin     |
| Mailpit (UI)  | http://localhost:18025           |
| Fake NAS (OIDC) | http://localhost:19000         |
| PostgreSQL    | localhost:15432                  |
| Redis         | localhost:16379                  |
| Mailpit (SMTP) | localhost:11025                 |

Internal docker network ports are unchanged — services still talk
to `db:5432`, `redis:6379`, `backend:8000`. Only the host-side
mapping uses the prefixed ports.

The backend runs migrations and creates the admin user automatically on first startup.

## Logging in (dev)

The wizard at `/login` keys off the user's email. Two methods coexist:

| User | Email | Method | Password / OTP |
|------|-------|--------|----------------|
| `admin` | value of `ADMIN_EMAIL` (`admin@example.com` by default) | password | value of `ADMIN_PASSWORD` (`change-me` by default) |
| Demo seed users (`cibran` / `maria` / `laura`) | `<name>@nudge.test` | password | `DEMO_USERS_PASSWORD` (`change-me` by default) |

All four arrive with `auth_method="password"`, so you can log in via the email-wizard without setting up SMTP or Celery. If you want to test the OTP flow:

1. Open the user in Django Admin (`http://localhost:18000/admin/users/user/`) and flip their `Auth method` to `OTP`, OR
2. Sign up with any new email — the dev compose enables `ALLOW_SELF_SIGNUP=True` by default, so the `/login` wizard advertises "Sign in or create an account" and unknown emails create an OTP user on the fly. Override to `False` in `.env` if you want to exercise the admin-only login path locally.

For the OTP path to deliver the code, bring Celery up (the `send_login_email` task fires via `.delay()`) — the dev compose has Mailpit wired in by default, so the message lands in its inbox without ever touching the public internet:

```bash
docker compose --env-file .env -f dev/docker-compose.yml up -d celery
```

Then open **http://localhost:18025** (Mailpit Web UI). Every OTP / welcome email shows up with full source, MIME breakdown, and search — perfect for debugging templates and From/To headers. The Mailpit container is part of the default dev `up` set, so it's already running.

To override Mailpit and use a real provider (Gmail, Mailtrap, OVH, etc.), set the `EMAIL_*` vars in `.env` — the values in `dev/docker-compose.yml` are hard defaults but `env_file` is loaded first, so anything in `.env` wins:

```bash
# .env (root) — example pointing at Mailtrap, Gmail with app password, …
EMAIL_BACKEND=django.core.mail.backends.smtp.EmailBackend
EMAIL_HOST=smtp.your-provider.example
EMAIL_PORT=587
EMAIL_HOST_USER=…
EMAIL_HOST_PASSWORD=…
EMAIL_USE_TLS=True
```

A faster alternative used by the test smokes (no SMTP at all): open `manage.py shell` and overwrite `LoginCode.code_hash` for the most recent unconsumed row with a known value.

The disposable-email blocklist is **off** by default in dev (`DJANGO_DEBUG=True`), so you can self-sign-up freely with throwaway addresses while testing. To exercise the rejection locally, export `BLOCK_DISPOSABLE_EMAIL=True` in `.env` and try signing up with e.g. `someone@yopmail.com`. The bundled list lives at `backend/apps/users/disposable_email_domains.txt`; `DISPOSABLE_EMAIL_EXTRA_DOMAINS` / `DISPOSABLE_EMAIL_ALLOW_DOMAINS` let you extend or override it from `.env`. See [`docs/configuration.md#self-signup`](../docs/configuration.md#self-signup) for the full reference.

## Run tests

```bash
make test          # backend + frontend
make test-backend  # backend only
make test-frontend # frontend only (with coverage)
make qa            # lint + format-check + test (mirrors CI)
```

With manual coverage report (backend):

```bash
docker compose -f dev/docker-compose.yml --env-file .env exec backend coverage run manage.py test
docker compose -f dev/docker-compose.yml --env-file .env exec backend coverage report
```

## Linting

```bash
make lint         # check lint (backend + frontend)
make format-check # check formatting without applying
make format       # auto-format (backend + frontend)
```

## Git hooks

```bash
make hooks
```

The hook runs `ruff check`, `ruff format --check`, and `eslint` inside the dev containers. The dev environment must be running for it to work.

## Other useful commands

```bash
# Trigger a Celery task manually
docker compose -f dev/docker-compose.yml --env-file .env exec celery celery -A nudge call apps.notifications.tasks.check_notifications
```

## Regenerate PWA icons

The PWA icons are generated from `frontend/public/icons/source.svg` with the settings in
`frontend/pwa-assets.config.js` (the padded Android and iOS icons use the dark background). The
monochrome notification badge, `badge.svg`, is drawn by hand. The landing page (`site/public/`)
and the e-mail logo (`backend/apps/users/email_assets/logo.png`) are copies of `pwa-512x512.png`,
`favicon.ico` and `pwa-192x192.png`. To regenerate
them after modifying the SVG source:

```bash
docker compose -f dev/docker-compose.yml --env-file .env run --rm frontend npm run generate-icons
```

This produces all required sizes and formats:

| File | Usage |
|---|---|
| `favicon.ico` | Browser tab |
| `pwa-64x64.png` | Notification badge |
| `pwa-192x192.png` | PWA icon (standard) |
| `pwa-512x512.png` | PWA icon (large) |
| `maskable-icon-512x512.png` | Android adaptive icon |
| `apple-touch-icon-180x180.png` | iOS home screen |

## Regenerate the notification icons

The large image of a push notification (`frontend/public/icons/notifications/*.png`) is an icon
from the app's sprite on the brand yellow, one per notification type (`TYPE_ICONS` in
`frontend/src/sw.js`). After changing the list or the sprite:

```bash
scripts/notification-icons.sh
```

## Rebuild images

Required after changing a `requirements.txt` or any `Dockerfile`:

```bash
docker compose -f dev/docker-compose.yml --env-file .env build
```

## Claude Code

This project was developed with the help of [Claude Code](https://claude.ai/code), Anthropic's AI coding assistant.

Custom skills are provided in `.claude/skills/` to help Claude understand the project conventions:

| Skill | Purpose |
|-------|---------|
| `backend-patterns` | Django models, views, serializers, URLs, Celery tasks |
| `frontend-patterns` | React components, pages, API calls, i18n, CSS modules |
| `dev-workflow` | Docker commands, environment setup, debugging |
| `django-admin` | Admin panel customization and branding |
| `git-conventions` | Commit message format, branch naming |

Skills are loaded automatically. Commands are documented in [docs/development.md](../docs/development.md).

| Command | Purpose |
|---------|---------|
| `/dev-1-plan` | Plan a new feature — design doc in `docs/plans/` |
| `/dev-2-tasks` | Break a plan into executable task files |
| `/dev-3-run` | Implement a single task |
| `/dev-4-qa` | Forensic QA — independent verification with evidence |
| `/push` | Commit, create PR, and verify CI pipeline |
| `/fix` | Quick fix — focused bug fix or small change |
| `/audit` | Structured audit of a code area |

## Environment variables (dev only)

The root `.env.example` lists only variables relevant to a production
deployment. The dev stack and the Playwright E2E suite recognise a
handful of additional variables, all with safe defaults in code — you
only need to set them in your local `.env` if you want to override the
default.

| Variable | Default | Purpose |
|----------|---------|---------|
| `E2E_SEED_ALLOWED` | _unset_ | Gate for the destructive `seed` management command (and the `/api/internal/seed/` endpoint, which is not routed at all otherwise). The command refuses to run unless this is `true` **or** `DJANGO_DEBUG=True`. Never set in production — the production `docker-compose.yml` hard-sets it to `""` as a defence-in-depth override. |
| `DEMO_USERS_PASSWORD` | `change-me` | Password applied to all three demo users (`cibran`, `maria`, `laura`) created by `seed`. Read at runtime by the Playwright helpers (`e2e/tests/helpers/constants.js`) and by the screenshots pipeline (`make screenshots`). |
| `VITE_E2E_MODE` | `false` | Build-time flag consumed by Vite. When `true`, the dev-only reachability hooks (`__NUDGE_REACHABILITY_SET__`, `__NUDGE_REACHABILITY_POLL_MS__`, `__NUDGE_REACHABILITY_LOCK__`, `__NUDGE_SYNC_RETRY_DELAYS_MS__`) are included in the preview build at `:4173` so offline specs can drive the reachability flag without relying on `navigator.onLine`. Set via the `frontend-preview` service in `dev/docker-compose.yml`; not a runtime switch. |

## Landing site

The public project site lives in [`/site/`](../site/README.md) (Astro + Tailwind) and deploys to [`cibrandocampo.github.io/nudge/`](https://cibrandocampo.github.io/nudge/) on every merge to `main` and on every published release, via `.github/workflows/site-deploy.yml`. See [site/README.md](../site/README.md) for how to run it locally, regenerate screenshots (`make screenshots`), and where to edit content.

## Signing in with the fake NAS

The dev stack includes a small OpenID Connect provider that behaves like Synology's SSO
Server (`dev/oidc_provider/server.py`). Press **Sign in with Synology** at `/login`, type any
username and an email, and enter the code from Mailpit. It works only from
http://localhost:15173.

To see what happens when the NAS is down, stop it, and set it back afterwards:

```bash
curl -X POST http://localhost:19000/control -d '{"down": true}'
curl -X POST http://localhost:19000/control -d '{"down": false}'
```

`make seed` leaves two people waiting for approval: sign in as the administrator and open
**Settings → Review requests**. To try the policies, set `SIGNUP_POLICY` and
`OIDC_SIGNUP_POLICY` in `.env`; remove them before running the E2E tests, which expect
sign-ups to be open.
