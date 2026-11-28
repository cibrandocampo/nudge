# T054 — Higiene de repo: .gitignore para secretos y artefactos, borrado de residuos

## Context

La revisión técnica (hallazgos S7 y Q4 de `docs/plans/technical-review.md`) encontró
tres residuos en el árbol de trabajo que no están en git pero que nada impide
commitear por accidente: `backend/private_key.pem` y `backend/public_key.pem`
(claves VAPID), `backend/celerybeat-schedule` (artefacto de ejecución de
Celery beat) y el directorio `frontend/e2e/` (duplicado local confuso del
`e2e/` raíz real). Plan: `docs/plans/technical-review-remediation.md`, oleada A.

**Dependencies**: None.

## Objective

Que un `git add .` desde cualquier directorio no pueda introducir claves
privadas ni artefactos de ejecución, y que el árbol de trabajo no contenga
residuos que confundan a un colaborador nuevo.

## Step 1 — Ampliar `.gitignore`

Añadir al `.gitignore` raíz (en la sección de secretos si existe, o creando
una sección `# Secrets and runtime artifacts`):

```
*.pem
celerybeat-schedule
```

Comprobar antes que ningún `.pem` está trackeado (debe salir vacío):

```bash
git ls-files | grep -E '\.pem$|celerybeat-schedule'
```

## Step 2 — Borrar los residuos del árbol de trabajo

```bash
rm backend/private_key.pem backend/public_key.pem backend/celerybeat-schedule
rm -rf frontend/e2e/
```

Antes de borrar los `.pem`, verificar que las claves VAPID activas están en
`.env` (`VAPID_PRIVATE_KEY` / `VAPID_PUBLIC_KEY`): los ficheros son la salida
histórica de `manage.py generate_vapid_keys`, no la fuente de configuración.
Si `.env` no las tuviera, copiarlas ahí ANTES de borrar.

`frontend/e2e/` no está trackeado (verificado con `git ls-files frontend/e2e`
→ vacío); el E2E real vive en `e2e/` raíz.

## Step 3 — Verificar que la ignorancia funciona

```bash
touch backend/test_dummy.pem && git status --porcelain | grep dummy ; rm backend/test_dummy.pem
```

El `grep` no debe producir salida (el fichero queda ignorado).

## DoD — Definition of Done

1. `git ls-files | grep -E '\.pem$|celerybeat-schedule'` no devuelve nada.
2. `git check-ignore backend/private_key.pem backend/celerybeat-schedule` responde ambas rutas (exit 0).
3. No existen `backend/*.pem`, `backend/celerybeat-schedule` ni `frontend/e2e/` en el árbol.
4. El backend arranca con normalidad tras el borrado: `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py check` sin errores (las claves VAPID salen de `.env`, no de los `.pem`).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Ignore activo | `git check-ignore -v backend/private_key.pem backend/celerybeat-schedule 2>&1` | `gitignore_check.txt` | Ambas rutas matchean una regla de `.gitignore` |
| 2 | Residuos eliminados | `ls backend/*.pem backend/celerybeat-schedule frontend/e2e 2>&1` | `residues_gone.txt` | "No such file or directory" para las tres rutas |
| 3 | Backend sano | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py check 2>&1` | `django_check.txt` | "System check identified no issues" |

## Files to create/modify

| File | Action |
|------|--------|
| `.gitignore` | MODIFY |
| `backend/private_key.pem` | DELETE (working tree; nunca estuvo en git) |
| `backend/public_key.pem` | DELETE (working tree; nunca estuvo en git) |
| `backend/celerybeat-schedule` | DELETE (working tree) |
| `frontend/e2e/` | DELETE (directorio local no trackeado) |

## Execution evidence

**Date**: 2026-11-05
**Modified files**:
- `.gitignore` — `backend/*.pem` widened to `*.pem` (any directory, as the objective requires); the misleading "RS256 dev keypair" comment corrected (the files were the VAPID pair; JWT uses the default HS256); `/data/` added (see decisions)
- `dev/docker-compose.yml` — celery runs beat with `--schedule /tmp/celerybeat-schedule`, as production already does
- Deleted from the working tree (never tracked): `backend/private_key.pem`, `backend/public_key.pem`, `backend/celerybeat-schedule`, `frontend/e2e/`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | No `.pem` / `celerybeat-schedule` tracked | `docs/tasks/evidence/T054/tracked_check.txt` | PASS (grep exit 1) |
| 2 | Both paths ignored; a nested `.pem` and a `touch`ed dummy are ignored too | `docs/tasks/evidence/T054/gitignore_check.txt` | PASS (exit 0, dummy absent from status) |
| 3 | Residues gone | `docs/tasks/evidence/T054/residues_gone.txt` | PASS ("No such file or directory" ×3) |
| 3b | Beat no longer writes into `backend/` with the dev stack running | `docs/tasks/evidence/T054/celerybeat_location.txt` | PASS (file in `/tmp`, none in `/app`) |
| 4 | Backend healthy after deletion | `docs/tasks/evidence/T054/django_check.txt` | PASS ("System check identified no issues") |
| 4b | VAPID public key still served, from `.env` | `docs/tasks/evidence/T054/vapid_from_env.txt` | PASS |
| 5 | `data/` ignored; `git status` no longer warns | `docs/tasks/evidence/T054/data_dir_ignored.txt` | PASS |

### Design decisions

- **Keys checked before deletion.** The public key derived from `backend/private_key.pem` and the one in `backend/public_key.pem` were both compared with `VAPID_PUBLIC_KEY` in `.env`: identical. The settings read only `.env` (`VAPID_*` via `env()`); nothing in `backend/` opens a `.pem`. Deleting lost nothing.
- **`celerybeat-schedule` had a live source.** It was rewritten on 2026-11-05: the dev celery service ran `worker -B` without `--schedule`, so beat wrote to its cwd `/app`, the `backend/` bind mount. Deleting alone would not have held DoD 3 past the next `up`. The dev command now matches production (`/tmp`).
- **`frontend/e2e/`** held only empty, root-owned directories (leftover bind-mount targets from August, no compose file references them). Removed through a throwaway `alpine` container because the host user cannot delete root-owned dirs.
- **`data/` (out of the task's list, same class of problem).** `git status` warned it could not open `data/`: a root-only Postgres data dir (~47 MB, May 2026) created by running the production `docker-compose.yml` locally (`DATA_PATH` defaults to `./data`). It was not ignored. It is **ignored, not deleted** — it may hold real data, and removing it is the owner's call.

## Code Review — APPROVED

**Date**: 2026-11-05

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Backend lint | `docs/tasks/evidence/T054/qa/ruff_check.txt` | PASS ("All checks passed!") |
| 2 | 3.1 | Backend format | `docs/tasks/evidence/T054/qa/ruff_format.txt` | PASS (89 files already formatted) |
| 3 | 3.1 | Frontend lint | `docs/tasks/evidence/T054/qa/eslint.txt` | PASS (exit 0) |
| 4 | 3.1 | Frontend format | `docs/tasks/evidence/T054/qa/prettier.txt` | PASS |
| 5 | 3.2 | Targeted unit tests | — | N/A: no Django app or frontend source touched |
| 6–7 | 3.2b | Coverage | — | N/A: no code lines changed |
| 8 | 3.3 | Backend full suite | `docs/tasks/evidence/T054/qa/backend_full.txt` | PASS (763 tests, OK) |
| 9 | 3.3 | Frontend full suite | `docs/tasks/evidence/T054/qa/frontend_full.txt` | PASS (106 files, 1844 tests) |
| 10 | 3.4 | E2E | — | N/A: no UI or user-visible flow changed |
| 11 | 3.5 | DoD 1 — nothing tracked | `docs/tasks/evidence/T054/qa/dod_1_tracked.txt` | PASS (grep exit 1) |
| 12 | 3.5 | DoD 2 — ignored (incl. nested `.pem`, dummy file) | `docs/tasks/evidence/T054/qa/dod_2_ignored.txt` | PASS |
| 13 | 3.5 | DoD 3 — residues gone | `docs/tasks/evidence/T054/qa/dod_3_residues.txt` | PASS (3× "No such file or directory") |
| 14 | 3.5 | DoD 3 holds after a celery restart; beat writes to `/tmp` | `docs/tasks/evidence/T054/qa/dod_3b_celerybeat.txt`, `dod_3c_beat_active.txt` | PASS (schedule file rewritten 0.46 s after container start, in `/tmp`; none in `/app` or `backend/`) |
| 15 | 3.5 | DoD 4 — `manage.py check` | `docs/tasks/evidence/T054/qa/dod_4_django_check.txt` | PASS ("no issues") |
| 16 | 3.5 | VAPID key served equals `.env` | `docs/tasks/evidence/T054/qa/dod_4b_vapid.txt` | PASS ("MATCH .env") |
| 17 | 3.5 | `data/` ignored, no `git status` warning | `docs/tasks/evidence/T054/qa/dod_5_data_dir.txt` | PASS (0 warnings) |
| 18 | 4.1 | Scope | — | PASS |
| 19 | 4.2 | Code review | — | PASS |

### Observations

- Scope went beyond the file list twice, both in service of the objective: the dev celery `--schedule` (without it DoD 3 regressed on every `up`) and `/data/` in `.gitignore` (same "nothing can be committed by accident" class). `data/` was ignored rather than deleted — correct, it may hold real Postgres data.
- `celerybeat-schedule` is ignored by the pre-existing Celery-section rule (line 131), not a new one; the new comment points there instead of duplicating it. Fine.
- `.env.example` and `docs/install.md` already say the `vapid --gen` `.pem` files do not belong on the server — no doc drift.
- The full suites ran over the whole working tree, which also holds the uncommitted swipe (T099–T103) and idempotency/refresh fixes; all green. When committing, keep T054's two files (`.gitignore`, `dev/docker-compose.yml`) in their own commit.
