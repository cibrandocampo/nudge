# Upgrading Nudge

## v2.14.x → v2.15.0 — one way to sign in per account, with a NAS too

Nothing to run: `docker compose pull && docker compose up -d`. The migrations
apply on start.

- **Existing accounts go on as they are**: whoever signs in with a PIN keeps the PIN,
  and whoever uses a password keeps it.
- **`ALLOW_SELF_SIGNUP` is no longer read.** After upgrading nobody new can register
  until an administrator allows it in **Settings → Ways to sign in**. See
  [configuration.md](configuration.md#ways-to-sign-in).
- **Check `NUDGE_SITE_URL`.** The links of the emails start with it: without it, an
  account with a password cannot be created or sent a link to choose a new one.
- **Django Admin has no sign-in of its own.** `/admin/` leads to Nudge's login: sign in
  there and press **Admin** at the top. Accounts are now managed in **Settings → Manage
  users**, and `/api/auth/token/` is gone, in case a script of yours used it.
- **Security.** A deactivated account that signed in with a PIN could ask for another
  one and become active again. It now stays deactivated until an administrator
  activates it: if you deactivated somebody, check it in **Manage users** after upgrading.
- **Sign in with a Synology NAS (optional).** Set it up with [nas-login.md](nas-login.md).
- **To move existing people to the NAS, check first that everyone has the same email
  in Nudge and on the NAS**, and correct it in **Settings → Manage users** or in DSM.
  Then each person presses the NAS button, and Nudge asks once for their password or a
  PIN to link the account they already have, with everything in it. From then on they
  sign in only with the NAS. If the emails differ, Nudge takes them for somebody new:
  they are refused, wait for approval or start with an empty account, depending on
  what is ticked for SSO.
- **Once everybody has moved**, you can turn PIN and password off in **Ways to sign
  in**. Somebody who had not can still link their account afterwards.

## v2.14.0 → v2.14.1 — signing out clears the offline copies

Nothing to run: `docker compose pull && docker compose up -d`. No migrations and
no configuration changes.

- **Signing out leaves nothing to read offline.** The answers the app keeps to
  work without a connection are now deleted when the session ends, and
  nobody else signing in on the device sees them. Upgrade soon if several people
  use the same device.
- **On each shared device, open the app twice after upgrading.** Open it online,
  close it completely (every tab too) and open it online again: the first opening
  loads the update, the second removes what an earlier sign-out left behind.

## v2.13.x → v2.14.0 — offline without conflicts, bottles finished from their gauge

Nothing to run: `docker compose pull && docker compose up -d`. The migration
applies on start.

- **Security.** Django moves to 5.2.20, which fixes published vulnerabilities:
  upgrade soon.
- **Let pending offline changes sync first.** What the app does offline changes
  in this version: only completing a routine and using stock (a unit, or opening,
  gauging or finishing a bottle) wait for the connection; creating, editing and
  deleting need the server. Before upgrading, open the app once on each device
  that was used offline, so nothing queued by the old version is left behind.
- **A bottle's level follows the latest reading.** Each open bottle records when
  its level was last read (migration `0026`, filled from each bottle's last
  change). A reading taken offline that arrives after a newer one is not applied,
  and the app says so.
- **Sensors are consumed by serial.** A product with one unit per pack asks
  which serial you use when consuming, so a faulty one can be traced. Existing
  products ask only once their «units per pack» is set to 1 in the product
  form (an empty value does not count): set it on sensors and similar packs.
- **New app icon.** Android picks it up on its own; on an iPhone, remove the app
  from the home screen and add it again to see it.

## v2.12.x → v2.13.0 — guided product creation

Nothing to do: `docker compose pull && docker compose up -d`. The migrations
apply on start.

- **Every product gets a category, medicine or other.** A product with a
  national code becomes a medicine; the rest become other products. A medicine
  you typed by hand without a code lands in "other": that only changes which
  fields its edit form shows (no national code), and you can switch it in the
  form. Every product tracked by bottle gets a default of one bottle per batch.
- **New outbound hosts.** Scanning a non-medical pack (or a medicine CIMA does
  not know) asks Open Food Facts for its name, over HTTPS to
  `world.openfoodfacts.org`, `world.openbeautyfacts.org` and
  `world.openproductsfacts.org`. Only the barcode is sent. If your firewall
  allows only listed hosts, add them, or set `PRODUCT_LOOKUP_ENABLED=False` to
  keep the backend off them: the name is then typed by hand. See
  [configuration.md](configuration.md#product-lookup-open-food-facts).
  Open Food Facts mostly knows food: for toiletries, cleaning products or
  filters the name is usually typed by hand (#231).
- **Python 3.14.** The backend image moves from Python 3.13 to 3.14. Nothing to
  do: the interpreter ships inside the image.

## v2.11.x → v2.12.0 — every use of a product in its history

Nothing to do: `docker compose pull && docker compose up -d`.

- **Past routine uses become consumptions on start.** Until now a routine that
  used a product recorded the use only on the routine, so the product's
  History never showed it. A migration turns each past routine use into a
  consumption of its product, linked to the routine's entry, with the same
  date and the same batches. A dose from a bottle becomes a 0-unit consumption
  (bottles move by level, not by unit). A use whose routine no longer has a
  product has none to attribute it to: it stays as it was, and the backend's
  start-up log says how many. The migration is reversible: rolling
  back to v2.11 moves the batches back onto the routine entries.
- **A routine's use is undone from the routine only.** In History it shows
  "From routine: …" and cannot be edited or undone there.
- **Deleting a product deletes all its consumptions, routine ones included.**
  The routine's entries stay, but no longer say which batches they took.

## v2.10.x → v2.11.0 — bottles with a level

Nothing to do: `docker compose pull && docker compose up -d`. The migrations
apply on start and are additive — every existing product stays counted in
units, exactly as before.

- **Bottle products.** A product can now be tracked by bottle (syrups, drops,
  sprays, creams): choose it in the product form, or accept the suggestion.
- **The suggestion for products already linked to CIMA** comes after the first
  daily sync following the upgrade: that run reads each medicine's
  pharmaceutical form and the "period of validity" section of its summary of
  product characteristics (one more request per medicine, through the usual
  throttle). With `REGULATORY_FETCH_ENABLED=False` no suggestion is raised; the
  kind can still be chosen by hand.

## v2.9.x → v2.10.0

Four things, in this order. Only the first needs care; the rest is automatic
or optional.

1. **Download the new `docker-compose.yml`**: the scheduler moved to its own
   service (below).
2. **Pull and recreate**: `docker compose pull && docker compose up -d --remove-orphans`.
   The migrations apply on start.
3. **Link your existing stocks to CIMA once**, if you track Spanish medicines
   (below).
4. **Remove `VITE_API_BASE_URL`** from `.env` if it is there (below).

New optional settings: `CELERY_CONCURRENCY` (worker processes, default `2`)
and `REGULATORY_FETCH_ENABLED` (default `True`). See
[configuration.md](configuration.md).

### Celery Beat in its own container

The periodic-task scheduler used to run inside the `celery` worker (`-B`). It
now has its own service, `beat`, so Docker restarts it if it ever dies — before,
a crashed scheduler left the worker running and every notification silently
stopped. **`docker compose pull` does not update your `docker-compose.yml`**:
download the new one, keep your `.env`, and recreate the stack:

```bash
curl -O https://raw.githubusercontent.com/cibrandocampo/nudge/main/docker-compose.yml
docker compose pull
docker compose up -d --remove-orphans
docker compose ps celery beat   # both running; beat turns healthy within minutes
```

- The new image works with the old compose file too (the worker still embeds
  the scheduler there), but without the self-healing `beat` service.
- If you edited your compose file, port the change by hand: drop `-B` and
  `--schedule` from the `celery` command, and add the `beat` service. Run
  exactly one `beat`, and never `-B` next to it, or every periodic task is
  sent twice.

### Regulatory data (CIMA) — link existing stocks once

v2.10.0 brings the official medicine data from CIMA (AEMPS), linking each
stock to its medicine through its national code. Stocks created from now
on are linked when they are saved. **Stocks created before the upgrade need a
one-off command**, run after the new images are up and the migrations have
applied:

```bash
docker compose exec backend python manage.py link_regulatory_stocks
```

- It gives every stock with a Spanish NTIN (a GTIN starting `0847000`) its
  national code, links it and schedules its first fetch in the background.
  Stocks whose GTIN is the manufacturer's own are skipped: their code is read
  from the DataMatrix the next time one of their lots is scanned, or the owner
  can type it in the stock form.
- `--dry-run` lists what it would link without changing anything.
- It is safe to run more than once, and it sends no notifications.
- The backend needs outbound HTTPS to `cima.aemps.es`. To keep it offline,
  set `REGULATORY_FETCH_ENABLED=False` (see
  [configuration.md](configuration.md#regulatory-data-cima)).

### Sessions and sign-in

The session's refresh token now lives in an httpOnly cookie the page cannot
read, and the access token only in memory: a script injected into the page can
no longer steal a session. Nothing to do:

- **Nobody is signed out.** A browser or an installed app that still keeps its
  session the old way hands it over on its first refresh after the update.
- **Signing out ends the session everywhere it was copied**, and a refresh cut
  off halfway (a page load interrupted, a dropped connection) no longer signs
  you out.
- **HTTPS is required to stay signed in**, as it already was for the admin: the
  cookie is `Secure`. Over plain HTTP you can sign in, but each reload asks
  again. See [install.md](install.md#3-configure-your-domain).
- Five wrong passwords within 15 minutes lock that account's password sign-in
  until they are 15 minutes old, whatever the network they come from.

### `VITE_API_BASE_URL` is no longer used

The app now calls its API on its own origin (`/api`), which the session cookie
needs. The published image never read this variable; delete it from `.env`.
An API on another origin is not supported any more.

## v1.x → v2.0.0 — Breaking change: Postgres 16 → 17

v2.0.0 ships Postgres 17. Postgres refuses to start on a data directory
initialized by a different major version, so **a direct `docker compose pull
&& docker compose up -d` will leave the database container crash-looping**.
You must run the migration script first.

### Prerequisites

- A recent successful `pg_dump` backup (verify via your cron log before
  proceeding — see [docs/backup.md](backup.md)).
- Free disk on the host for two extra volumes worth of data: the live
  volume, a safety snapshot (`<volume>_pre17`), and the dump file (typically
  well under 1 GB for a personal-scale instance).
- The containers must be **running on PG16** when you start the script.
  Do not pull new images before running it.
- `POSTGRES_USER`, `POSTGRES_DB`, and `POSTGRES_PASSWORD` must be set in
  `.env` (they always are in a working installation).

### Run the script

```bash
# From the directory that contains docker-compose.yml and .env
./scripts/upgrade-postgres.sh
```

The script is fully automated:

1. Checks that the running Postgres major is 16 (refuses otherwise).
2. Stops `backend` and `celery` to quiesce writes.
3. Dumps the database in custom format to `/tmp/nudge-pg-upgrade-<timestamp>.dump`.
4. Snapshots the data volume into `<volume>_pre17` for safety.
5. Drops the original volume and recreates it empty so PG17 can `initdb`.
6. Pulls and starts Postgres 17, waits for `pg_isready`.
7. Restores the dump.
8. Restarts `backend` and `celery`.
9. Runs `python manage.py check` as a smoke-test.

Total downtime is typically **2–5 minutes** on a personal-scale instance.

### Bind-mount volumes (Synology NAS and similar)

If your `DATA_PATH` in `.env` points to a host directory (the default Synology
setup uses an absolute path like `/volume1/docker/tools/nudge/data`), the Docker
volume is a bind mount. When the script drops and recreates the Docker volume
the underlying directory on the host is **not** wiped, so Postgres 17 finds the
PG16 files and refuses to start.

If you hit this, the dump is already on disk — complete the migration manually:

```bash
# 1. Stop and remove the broken PG17 container
docker stop nudge-db && docker rm nudge-db

# 2. Wipe the PG16 data directory using a helper container
#    (cibran cannot rm these files — they are owned by uid 70, the postgres user)
docker run --rm \
  -v /path/to/your/data:/data \
  alpine sh -c 'rm -rf /data/* /data/.[!.]*'

# 3. Start PG17 — it will initdb on the now-empty directory
docker compose up -d db

# 4. Wait for readiness
until docker compose exec -T db pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"; do
  sleep 2
done

# 5. Restore the dump (check the timestamp in /tmp/)
docker compose exec -T db pg_restore \
  -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  --no-owner --clean --if-exists \
  < /tmp/nudge-pg-upgrade-<timestamp>.dump

# 6. Bring the rest of the stack back up
docker compose start backend celery

# 7. Smoke-test
docker compose exec -T backend python manage.py check
```

### After validation

Use the app for a few days. Confirm the nightly `pg_dump` cron still succeeds
and spot-check a routine completion plus a stock decrement to confirm data
integrity. Then reclaim disk:

```bash
docker volume rm <volume>_pre17      # printed by the script on completion
rm /tmp/nudge-pg-upgrade-*.dump
```

### Rollback

If anything goes wrong before you delete the snapshot, the script's final
output prints exact rollback commands. The short version:

```bash
docker compose stop backend celery
docker compose rm -f db
docker volume rm nudge_postgres_data
docker volume create nudge_postgres_data
docker run --rm \
  -v nudge_postgres_data_pre17:/from:ro \
  -v nudge_postgres_data:/to \
  alpine sh -c 'cp -a /from/. /to/'
DOCKER_POSTGRES_VERSION=16-alpine docker compose up -d db
docker compose start backend celery
```

The dump file at `/tmp/nudge-pg-upgrade-<timestamp>.dump` is a second
independent recovery path — it can be restored into any fresh PG16 instance.

### Redeploy after the migration

Once the script (or the manual steps above) completes successfully, do the
normal redeploy to pull the v2.0.0 app images:

```bash
docker compose pull
docker compose up -d
```
