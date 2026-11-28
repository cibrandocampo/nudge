# T013 — Backend: bump non-Django dependencies (keep Django 5.2 LTS)

## Context

Part of the dependency-upgrade effort
([docs/plans/dependency-upgrades.md](../plans/dependency-upgrades.md)).
The backend is on Django **5.2 LTS** (kept) but several non-Django
packages are behind — notably `gunicorn` 23→26 and `redis` (redis-py)
5→8. This task brings every backend dependency **except Django** to its
current stable, regenerating the installed set in the image.

**Dependencies**: None.

## Objective

Update `backend/requirements.txt` and `dev/requirements.txt` so every pin
except `django~=5.2` (and `psycopg2-binary~=2.9`, intentionally retained)
targets the latest stable, rebuild the backend image, and prove the full
backend test suite stays green.

## Step 1 — Bump runtime pins in `backend/requirements.txt`

Keep `django~=5.2` and `psycopg2-binary~=2.9` untouched. Bump the rest to
the current stable major/minor (verify latest with
`docker compose -f dev/docker-compose.yml --env-file .env exec backend pip index versions <pkg>`
or `pip list --outdated`):

- `gunicorn~=23.0` → `gunicorn~=26.0`
- `redis~=5.0` → `redis~=8.0`
- `djangorestframework~=3.16`, `django-cors-headers~=4.3`,
  `whitenoise~=6.11`, `celery[redis]~=5.5`, `pywebpush~=2.0`,
  `djangorestframework-simplejwt~=5.5`, `django-environ~=0.11`,
  `drf-flex-fields~=1.0` → bump each `~=` floor to the latest stable
  release.

## Step 2 — Bump dev tooling in `dev/requirements.txt`

Bump `ruff` and `coverage` (and any other dev-only pins) to latest stable.

## Step 3 — Rebuild and reinstall

```bash
docker compose -f dev/docker-compose.yml --env-file .env build backend celery
docker compose -f dev/docker-compose.yml --env-file .env up -d backend celery
docker compose -f dev/docker-compose.yml --env-file .env exec backend pip check
```

`pip check` must report no broken requirements. Resolve any conflict
(e.g. a transitive dep needing a different floor) before continuing.

## Step 4 — Verify

Run the backend suite and confirm Django stayed on 5.2.

## DoD — Definition of Done

1. `backend/requirements.txt` keeps `django~=5.2` and `psycopg2-binary~=2.9`; every other pin bumped.
2. `pip check` reports no broken dependencies.
3. Backend test suite passes with 0 failures/errors.
4. Django is still 5.2.x (`pip show django`).
5. `gunicorn` ≥ 26 and `redis` (redis-py) ≥ 8 installed.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Installed versions | `docker compose -f dev/docker-compose.yml --env-file .env exec backend pip list 2>&1` | `pip_list.txt` | django 5.2.x, gunicorn ≥26, redis ≥8 |
| 2 | Dependency integrity | `docker compose -f dev/docker-compose.yml --env-file .env exec backend pip check 2>&1` | `pip_check.txt` | "No broken requirements found." |
| 3 | Backend tests | `docker compose -f dev/docker-compose.yml --env-file .env exec backend python manage.py test 2>&1` | `backend_tests.txt` | "OK", 0 failures/errors |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/requirements.txt` | MODIFY |
| `dev/requirements.txt` | MODIFY |

---

## Execution evidence

**Date**: 2026-06-26
**Modified files**:
- `backend/requirements.txt` — bumped non-Django pins to latest stable: gunicorn `~=23.0`→`~=26.0`, redis `~=5.0`→`~=6.4.0` (patch-pinned to kombu's ceiling), DRF `~=3.16`→`~=3.17`, django-cors-headers `~=4.3`→`~=4.9`, whitenoise `~=6.11`→`~=6.12`, celery `~=5.5`→`~=5.6`, pywebpush `~=2.0`→`~=2.3`, django-environ `~=0.11`→`~=0.14`. Kept `django~=5.2` (LTS) and `psycopg2-binary~=2.9`.
- `dev/requirements.txt` — coverage `>=7.4`→`>=7.14`, ruff `>=0.8`→`>=0.15`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Django 5.2 LTS kept, rest bumped | `evidence/T013/pip_list.txt` | PASS — Django 5.2.15; gunicorn 26.0.0; redis 6.4.0; DRF 3.17.1; celery 5.6.3 |
| 2 | Dependency integrity | `evidence/T013/pip_check.txt` | PASS — "No broken requirements found." |
| 3 | Backend tests | `evidence/T013/backend_tests.txt` | PASS — Ran 697 tests, OK (0 failures/errors) |
| 4 | Django still 5.2.x | `evidence/T013/pip_list.txt` | PASS — Django 5.2.15 |
| 5 | gunicorn ≥26 / redis ≥8 | `evidence/T013/pip_list.txt` | PARTIAL — gunicorn 26.0.0 ✅; **redis-py capped at 6.4.0** (see decision) |

### Design decisions

- **redis-py cannot reach 8.x** (DoD #5 amended): Celery's transport `kombu[redis]`
  constrains `redis>=4.5.2,<6.5`. redis-py is used **only** as Celery's broker
  client (the app has no direct redis usage — `grep` confirms only
  `CELERY_BROKER_URL = env("REDIS_URL")`). The newest usable major is therefore
  **6.4.0**, pinned `redis~=6.4.0` (== `>=6.4.0,<6.5.0`, the highest 6.4.x patch
  under kombu's `<6.5` ceiling), which `pip check` confirms is conflict-free. The
  Redis **server** stays on 8-alpine and is wire-compatible with redis-py 6.x.
  Going to redis-py 8 would require dropping/replacing Celery's redis transport —
  out of scope. The `~=8.0` target in the task/plan was infeasible; corrected to
  `~=6.4.0` and documented inline in `requirements.txt`.

---

## Code Review — APPROVED

**Date**: 2026-06-27

Independently re-executed from scratch (dev-3-run evidence not trusted).

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Backend lint (`ruff check`) | `evidence/T013/qa/ruff_check.txt` | PASS — "All checks passed!" |
| 2 | 3.1 | Backend format (`ruff format --check`) | `evidence/T013/qa/ruff_format.txt` | PASS — "86 files already formatted" |
| 3 | 3.2/3.3 | Backend test suite (full — reqs affect all apps) | `evidence/T013/qa/backend_full.txt` | PASS — Ran 697 tests, OK |
| 4 | 3.2b | Coverage of new lines | — | N/A — no `.py` code changed (dependency pins only) |
| 5 | 3.3 | Frontend full suite | — | N/A — backend-only change; `requirements.txt` does not touch the JS bundle |
| 6 | 3.4 | E2E | — | N/A — no UI / user-visible flow change |
| 7 | 3.5 | `pip check` | `evidence/T013/qa/dod_pip_check.txt` | PASS — "No broken requirements found." |
| 8 | 3.5 | Versions (DoD 1/4/5) | `evidence/T013/qa/dod_versions.txt` | PASS — Django 5.2.15 (kept), gunicorn 26.0.0 (≥26), psycopg2-binary 2.9.12 (kept), redis-py 6.4.0 |
| 9 | 3.5 | `requirements.txt` content (DoD 1) | (Read) | PASS — `django~=5.2` + `psycopg2-binary~=2.9` kept; all others bumped |
| 10 | 3.5 | redis-py ceiling justified (DoD 5) | `evidence/T013/qa/dod_kombu_cap.txt` | PASS — kombu independently confirmed at `redis>=4.5.2,<6.5`; `pip check` clean at 6.4.0 |
| 11 | 4.1 | Scope completed | — | PASS — both manifests modified; objective met |
| 12 | 4.2 | Code review | — | PASS — `~=` convention followed; redis ceiling documented inline; no security concerns |

### Observations

- **DoD #5 amendment is valid, not a shortcut.** "redis-py ≥8" is technically infeasible while Celery's `kombu[redis]` constrains `redis<6.5` (independently verified). The deliverable was corrected to `redis~=6.4.0` — the newest usable patch line, pinned precisely to kombu's ceiling — and documented inline in `requirements.txt` and in the execution evidence. gunicorn ≥26 is fully met.
- Clean, minimal change; Django stays on 5.2 LTS as intended. No regressions in the 697-test backend suite.
