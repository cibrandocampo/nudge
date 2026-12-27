# Configuration

All configuration is done via environment variables in the `.env` file. Copy `.env.example` and fill in your values.

```bash
cp .env.example .env
```

## Required variables

These must be set before first startup:

| Variable | Description |
|----------|-------------|
| `DJANGO_SECRET_KEY` | Secret key for Django cryptographic signing. Generate with: `openssl rand -hex 50` (avoid keys with `$` or `&` — they break Docker Compose variable interpolation) |
| `POSTGRES_PASSWORD` | Password for the PostgreSQL database |
| `REDIS_PASSWORD` | Password for Redis authentication |
| `ADMIN_PASSWORD` | First password of the administrator, good only for setting that account up |
| `VAPID_PRIVATE_KEY` | Private key for Web Push notifications. Generate with: `pip install py-vapid && vapid --gen` |
| `VAPID_PUBLIC_KEY` | Public key for Web Push notifications (generated with the private key) |

## Admin user (first-boot bootstrap)

| Variable | Default | Description |
|----------|---------|-------------|
| `ADMIN_USERNAME` | `admin` | Username for the default admin account (internal identifier; not shown in the UI) |
| `ADMIN_EMAIL` | `admin@example.com` | Email of the first administrator, to sign in the first time. You can change it when setting the account up |
| `ADMIN_PASSWORD` | — | Its password for the first sign-in only |

The account is created on startup when there is no administrator. The first time you go to
`/login` with `ADMIN_EMAIL` and `ADMIN_PASSWORD`, Nudge asks for your name, your email and a
password of your own, and that same account becomes a normal administrator. It needs no SMTP.

**`ADMIN_PASSWORD` works only for that.** It opens no session, not even in Django Admin, and
stops working once the account is set up; changing it in `.env` later has no effect. If no
administrator can sign in, see
[troubleshooting.md](troubleshooting.md#no-administrator-can-sign-in).

## Django settings

| Variable | Default | Description |
|----------|---------|-------------|
| `DJANGO_SECRET_KEY` | — | Secret key for cryptographic signing. Use `openssl rand -hex 50` to generate |
| `DJANGO_DEBUG` | `False` | Enable debug mode. **Must be `False` in production** |
| `DJANGO_ALLOWED_HOSTS` | `localhost` | Comma-separated list of allowed hostnames |
| `CORS_ALLOWED_ORIGINS` | — | Comma-separated list of allowed CORS origins (e.g., `https://yourdomain.com`) |
| `CSRF_TRUSTED_ORIGINS` | — | Comma-separated list of origins trusted by Django's CSRF middleware. Mirror `CORS_ALLOWED_ORIGINS` for the public-facing domain — forms submitted from that origin must pass CSRF validation. Required when `DJANGO_DEBUG=False`. |

## Database (PostgreSQL)

| Variable | Default | Description |
|----------|---------|-------------|
| `POSTGRES_DB` | `nudge` | Database name |
| `POSTGRES_USER` | `nudge` | Database user |
| `POSTGRES_PASSWORD` | — | Database password. Use alphanumeric characters — `DATABASE_URL` is constructed automatically by Docker Compose from this value, and special characters can break URL parsing |

## Logging

Log levels can be set independently for each service:

| Variable | Default | Controls | Valid values |
|----------|---------|---------|-------------|
| `DJANGO_LOG_LEVEL` | `info` | Django application and apps loggers | `debug`, `info`, `warning`, `error`, `critical` |
| `CELERY_LOG_LEVEL` | `info` | Celery worker and beat scheduler | `debug`, `info`, `warning`, `error`, `critical` |
| `GUNICORN_LOG_LEVEL` | `info` | Gunicorn HTTP server | `debug`, `info`, `warning`, `error`, `critical` |
| `REDIS_LOG_LEVEL` | `notice` | Redis server | `debug`, `verbose`, `notice`, `warning` |
| `POSTGRES_LOG_LEVEL` | `warning` | PostgreSQL `log_min_messages` | `debug5`..`debug1`, `info`, `notice`, `warning`, `error`, `log`, `fatal`, `panic` |
| `NGINX_LOG_LEVEL` | `warn` | Nginx error log | `debug`, `info`, `notice`, `warn`, `error`, `crit`, `alert`, `emerg` |

### Log rotation

The production `docker-compose.yml` does **not** configure a per-container logging driver. This is intentional: platforms like **Synology Container Manager**, **Portainer**, and **QNAP Container Station** manage log viewing and rotation themselves, and overriding the driver at the container level can interfere with their log viewers.

If you run Docker **without** a management platform (plain `docker compose` on a Linux server), it is recommended to configure log rotation at the Docker daemon level to prevent unbounded disk growth. Edit (or create) `/etc/docker/daemon.json`:

```json
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  }
}
```

Then restart the Docker daemon:

```bash
sudo systemctl restart docker
```

This applies the rotation policy globally to all containers.

## Redis / Celery

| Variable | Default | Description |
|----------|---------|-------------|
| `REDIS_PASSWORD` | — | Password for Redis authentication. Use alphanumeric characters — `REDIS_URL` is constructed automatically by Docker Compose from this value, and special characters can break URL parsing |

## Email (SMTP)

Nudge sends PIN codes, links to choose a password and approvals through Django's
standard email backends. All settings are env-driven so swapping
providers requires no code changes.

| Variable | Default | Description |
|----------|---------|-------------|
| `EMAIL_BACKEND` | `django.core.mail.backends.console.EmailBackend` | Django email backend. Use `django.core.mail.backends.smtp.EmailBackend` in production; `console` is convenient in dev (the message body is printed to stdout) |
| `EMAIL_HOST` | _empty_ | SMTP server hostname (e.g. `smtp.example.com`) |
| `EMAIL_PORT` | `587` | SMTP port |
| `EMAIL_HOST_USER` | _empty_ | SMTP username |
| `EMAIL_HOST_PASSWORD` | _empty_ | SMTP password |
| `EMAIL_USE_TLS` | `True` | Whether to use STARTTLS |
| `DEFAULT_FROM_EMAIL` | `Nudge <noreply@nudge.local>` | From header on every outbound mail |

**Deliverability**: the provider only does half the job. To keep OTP
emails out of the recipient's spam folder you also need DNS records
on the sender's domain:

- **SPF** authorising the provider's SMTP servers to send on behalf of
  the domain.
- **DKIM** — usually configured via the provider's dashboard; produces
  a public-key TXT record that signs every outbound message.
- **DMARC** specifying the policy for receivers when SPF/DKIM fail
  (start with `p=none` and harden later).

A misconfigured DNS will produce intermittent "code never arrived"
reports and is not detectable from the application logs.

In tests (`manage.py test`) the backend is forced to `locmem`
regardless of the env value so test code can assert on
`django.core.mail.outbox`.

## Ways to sign in

Each account signs in one way: SSO (an [identity provider](#sign-in-with-an-identity-provider-oidc)),
a PIN by email or a password. Which ones are on, and who may register, is decided by an
administrator in **Settings → Ways to sign in**, and applies at once:

| | Sign in | Self-registration | Self-registration and access |
|---|---|---|---|
| SSO | ✓ | ✓ (as it comes) | ✓ |
| PIN by email | ✓ (as it comes) | ✓ | ✓ |
| Password | ✓ (as it comes) | — | — |

- **Self-registration**: the person registers and waits until an administrator approves them.
- **Self-registration and access**: the person comes in at once.
- **Password** accounts are created by an administrator, in **Settings → Manage users**. The person gets an
  email with a link, valid for 3 days and one use, to choose the password. The same link serves
  for a forgotten one. It needs `NUDGE_SITE_URL` and working [email](#email-smtp).
- Turning a way off stops new sign-ins; open sessions go on. Deactivating an account ends its
  sessions.
- Nudge refuses a change that would leave no administrator able to sign in.

Registering by email needs working SMTP too. These variables limit which addresses may do it:

| Variable | Default | Description |
|----------|---------|-------------|
| `BLOCK_DISPOSABLE_EMAIL` | `True` in production (`DJANGO_DEBUG=False`), `False` in development | Reject self-signup attempts from disposable / throwaway mailbox providers (yopmail, mailinator, guerrillamail, 10minutemail, …). The blocklist is bundled at `backend/apps/users/disposable_email_domains.txt` plus the hand-curated `disposable_email_domains.local.txt` alongside it (see below). Only applies to **new** signups — existing users with such an email keep their account. The frontend wizard surfaces the rejection as a localised "use a permanent email address" error. |
| `DISPOSABLE_EMAIL_EXTRA_DOMAINS` | _empty_ | Comma-separated list of additional domains to block on top of the bundled file. Useful for blocking providers spotted in the wild without forking the bundled list. Example: `throwaway.example,burner.test`. |
| `DISPOSABLE_EMAIL_ALLOW_DOMAINS` | _empty_ | Comma-separated list of domains to remove from the effective blocklist. Useful when a bundled entry is too aggressive for your deployment. Example: `mailinator.com`. |

The bundled disposable list is a mirror of the excellent
community-maintained
[`disposable-email-domains`](https://github.com/disposable-email-domains/disposable-email-domains)
project (CC0-1.0, ~8200 entries) — thanks to its maintainers for keeping
the upstream list current. A scheduled GitHub Actions workflow
(`.github/workflows/sync-disposable-email-domains.yml`) opens a PR every
Sunday when upstream changes, so new throwaway providers are picked up
automatically with a human review step in between.

Two files are loaded and unioned at import time:

| File | Maintained by | Edit by hand? |
|------|---------------|---------------|
| `disposable_email_domains.txt` | The weekly sync, replaced wholesale | **No** — the next sync overwrites it |
| `disposable_email_domains.local.txt` | You | Yes — the sync never touches it |

The local file exists because the sync replaces the upstream mirror
entirely, so any domain upstream drops (or never carried) would silently
stop being blocked. It currently holds the 19 entries from Nudge's
original curated list that upstream lacks. Add to it whenever you want a
domain blocked for **every** deployment; use the env vars above when the
change is specific to **one** deployment.

## Sign in with an identity provider (OIDC)

Adds a "Sign in with …" button to the login screen. The step-by-step guide for a
Synology NAS is [nas-login.md](nas-login.md).

| Variable | Default | Description |
|----------|---------|-------------|
| `OIDC_DISCOVERY_URL` | _empty_ | The provider's discovery document, over `https`. On Synology: `https://<nas>/webman/sso/.well-known/openid-configuration` |
| `OIDC_CLIENT_ID` | _empty_ | Application ID given by the provider |
| `OIDC_CLIENT_SECRET` | _empty_ | Application secret given by the provider |
| `OIDC_PROVIDER_NAME` | `Synology` | The name on the button |

The button appears when the first three are set and SSO is on in
[Ways to sign in](#ways-to-sign-in), as it is to begin with. `NUDGE_SITE_URL` is then required:
the redirect URI to register is `<NUDGE_SITE_URL>/api/auth/oidc/callback/`.

## Branding

| Variable | Default | Description |
|----------|---------|-------------|
| `NUDGE_SITE_URL` | _empty_ | Public URL of this Nudge instance, e.g. `https://nudge.example.com`. The links of the emails start with it, so **accounts with a password need it**: without it they cannot be created or sent a link. So does the redirect URI of an identity provider. It is also the link in the footer of the emails. No trailing slash. |

## Web Push (VAPID)

| Variable | Default | Description |
|----------|---------|-------------|
| `VAPID_PRIVATE_KEY` | — | VAPID private key for signing push messages |
| `VAPID_PUBLIC_KEY` | — | VAPID public key (shared with the browser) |
| `VAPID_CLAIMS_EMAIL` | `admin@example.com` | Contact email included in VAPID claims |

Generate the key pair with:

```bash
pip install py-vapid && vapid --gen
```

## Frontend

| Variable | Default | Description |
|----------|---------|-------------|
| `VITE_API_BASE_URL` | — | **Deprecated and ignored** since v2.10: the app calls its API on its own origin (`/api`), which the refresh cookie needs. The published image never read it. Safe to delete from `.env` |
| `VITE_VAPID_PUBLIC_KEY` | — | Same value as `VAPID_PUBLIC_KEY` (exposed to browser) |

## Offline sync safeguards

| Variable | Default | Description |
|----------|---------|-------------|
| `OFFLINE_MAX_CLIENT_TIMESTAMP_SKEW_SECONDS` | _unset_ (no limit) | Maximum allowed skew between a client-reported action timestamp (`client_created_at` on routine logs, stock consumptions, and opening, gauging or finishing a bottle) and the server's current time. When unset, arbitrary offline ages are accepted — correct for real-world offline trips of several days. Set to `86400` (24h) or similar if clients ever start drifting or misusing the field. Either way, a time later than the server's now (a device clock running ahead) is stored as now. |

## Stock severity thresholds

Thresholds used by the API to classify stock severity (`stock_severity`,
`expiry_severity`) and to estimate depletion from past consumption. Defaults
match the values used in production. A generic API consumer can override these
to match its own policy without touching the code.

| Variable | Default | Description |
|----------|---------|-------------|
| `STOCK_SEVERITY_WARNING_DAYS` | `30` | Days-left threshold below which `stock_severity` returns `low` (when depletion is estimated). Also defines the boundary between `soon` and `healthy` lots in `expiry_severity`. |
| `STOCK_SEVERITY_CRITICAL_DAYS` | `7` | Days-left threshold below which `stock_severity` returns `critical`. |
| `STOCK_LOW_THRESHOLD_UNITS` | `3` | Healthy-quantity threshold below which `stock_severity` returns `low` when no depletion estimate is available (Tipo 1). |
| `STOCK_DIRECT_CONSUMPTION_WINDOW_DAYS` | `60` | Window (days) considered when estimating depletion from past direct consumption. |
| `STOCK_DIRECT_CONSUMPTION_HALF_DAYS` | `30` | Half-window used to validate that consumption is recent enough in both halves before estimating. |

## Regulatory data (CIMA)

Nudge links medicines to their official record in CIMA, the public database of
the Spanish medicines agency (AEMPS). The backend is the only component that
calls it, so it needs outbound HTTPS to `cima.aemps.es`.

| Variable | Default | Description |
|----------|---------|-------------|
| `REGULATORY_FETCH_ENABLED` | `True` | Whether the backend may call CIMA. Only the network is gated: national codes are still parsed and validated when it is `False`. Set it to `False` where no outbound access is wanted (CI and E2E run with it off). Always off during the backend test run. |

## Product lookup (Open Food Facts)

When a non-medical stock is created by scanning its barcode (or a medical one
that CIMA does not know, such as parapharmacy), the backend asks Open Food Facts
and its sister databases Open Beauty Facts and Open Products Facts for the
product name. It needs outbound HTTPS to `world.openfoodfacts.org`,
`world.openbeautyfacts.org` and `world.openproductsfacts.org`.

| Variable | Default | Description |
|----------|---------|-------------|
| `PRODUCT_LOOKUP_ENABLED` | `True` | Whether the backend may call Open Food Facts. Only the barcode is sent, never who looked it up. When `False` the stock form still works and the name is typed by hand. CI and E2E run with it off; always off during the backend test run. |

## Docker / Infrastructure

| Variable | Default | Description |
|----------|---------|-------------|
| `PROJECT_NAME` | `nudge` | Docker Compose project name |
| `DOCKER_NUDGE_VERSION` | `stable` | Docker image tag (`latest`, `stable`, or `X.Y.Z`) |
| `DOCKER_POSTGRES_VERSION` | `17-alpine` | PostgreSQL image version |
| `DOCKER_REDIS_VERSION` | `8-alpine` | Redis image version |
| `NUDGE_HTTP_PORT` | `80` | Port exposed on the host for the frontend |
| `BACKEND_PORT` | `8000` | Internal backend port (don't change unless you also update nginx.conf) |
| `GUNICORN_WORKERS` | `2` | Gunicorn worker processes (rule of thumb: 2 × CPU cores + 1) |
| `CELERY_CONCURRENCY` | `2` | Celery worker processes. Each holds its own copy of the app and the container is capped at 512M (2 processes measured at ~150 MB in total), so raise it with care; unset, Celery would start one per CPU |
| `DATA_PATH` | `./data` | Host path for PostgreSQL data persistence |

## Development / E2E

Development-only environment variables (E2E seed gate, test-user
passwords, demo-fixture password, preview-build flag) are documented
in [`dev/README.md`](../dev/README.md#environment-variables-dev-only).
They do nothing in a production deployment; all have safe defaults
in code and only need to be overridden when a contributor wants a
custom value locally. Leave them unset in a production `.env`.
