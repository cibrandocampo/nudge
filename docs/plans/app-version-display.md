# App version display in Settings

## Context

Users and developers need a quick way to know exactly which build of Nudge is
running — useful when reporting bugs or verifying that a deployment picked up a
recent release. The version is displayed at the very bottom of the Settings
page in a deliberately subtle style so it does not distract from the actual
settings.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Where to display | Bottom of the Settings page, centered |
| Style | Very small, muted text — the version string only, no label |
| Release format | `v1.2.3` (exact git tag) |
| Non-release main build | `v1.2.3-abc12` (latest tag + first 5 chars of commit SHA via `git describe`) |
| Dev / local | `dev` (default when env var is absent) |
| Backend involvement | None — frontend-only, build-time injection |

## Design proposal

The version string is known at **build time**, not runtime, so it is injected as
a Vite environment variable (`VITE_APP_VERSION`) during the Docker production
build. This avoids an API round-trip and keeps the backend unchanged.

**Version computation in CI** uses `git describe --tags --always --abbrev=5`,
which natively produces the three cases the user requested:

| Situation | `git describe` output | Displayed |
|-----------|----------------------|-----------|
| Commit is exactly on a tag | `v1.2.3` | `v1.2.3` |
| N commits after a tag | `v1.2.3-N-gabc12` | `v1.2.3-N-gabc12` |
| No tags exist yet | `gabc12` | `gabc12` |
| Local dev (env var absent) | *(not set)* | `dev` |

The value is passed as a Docker build-arg (`VITE_APP_VERSION`) into the
`builder` stage of `frontend/Dockerfile`, where it is exported as an `ENV` var
before `npm run build` runs. Vite picks it up automatically because it starts
with `VITE_`.

In `SettingsPage.jsx`, the version is rendered **after all `<Section>`
elements**, outside any section card, using `import.meta.env.VITE_APP_VERSION ?? 'dev'`.

## Scope

### What is included
- CI `build-frontend` job: add `fetch-depth: 0` to checkout and a version
  computation step; pass result as Docker build-arg.
- `frontend/Dockerfile` builder stage: accept and export `VITE_APP_VERSION`.
- `SettingsPage.jsx`: render the version string at the bottom.
- `SettingsPage.module.css`: add `.appVersion` class (centered, ~0.7 rem,
  color `var(--c-text-subtle)` or equivalent muted CSS variable).

### What is NOT included
- Backend version exposure (no Django setting, no API endpoint).
- Version display in any other page or component.
- Tooltip or expandable build-info panel.
- Keeping `package.json` version in sync with git tags.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | None |
| Frontend (React/Vite) | SettingsPage.jsx + CSS module — minor addition |
| Celery/Redis | None |
| Infrastructure (Docker) | `frontend/Dockerfile` builder stage: 2 lines added |
| CI (GitHub Actions) | `ci.yml` `build-frontend` job: 1 option + 1 step + 1 build-arg |
| Database (PostgreSQL) | None |

## Implementation order

1. **CI** — `build-frontend` job in `.github/workflows/ci.yml`:
   - Add `fetch-depth: 0` to `actions/checkout` so `git describe` has tag history.
   - Add a "Compute app version" step: `git describe --tags --always --abbrev=5`
     and write the result to `$GITHUB_OUTPUT`.
   - Pass `VITE_APP_VERSION=${{ steps.version.outputs.value }}` as a
     `build-args` entry in `docker/build-push-action`.

2. **Frontend Dockerfile** — builder stage (`frontend/Dockerfile`):
   - Add `ARG VITE_APP_VERSION=dev` before `RUN npm run build`.
   - Add `ENV VITE_APP_VERSION=$VITE_APP_VERSION` so Vite sees it at build time.

3. **Frontend Settings** — `SettingsPage.jsx` + `SettingsPage.module.css`:
   - Add `.appVersion` CSS class (centered, small, muted).
   - Render `<p className={styles.appVersion}>` after the last `<Section>`,
     inside the page wrapper.

## Critical files

| File | Changes |
|------|---------|
| `.github/workflows/ci.yml` | `build-frontend` job: checkout option + version step + build-arg |
| `frontend/Dockerfile` | 2 lines in builder stage: `ARG` + `ENV` |
| `frontend/src/pages/SettingsPage.jsx` | 3–5 lines: version paragraph at bottom |
| `frontend/src/pages/SettingsPage.module.css` | 1 new class `.appVersion` |

## Risks and considerations

- **Shallow checkout**: GitHub Actions defaults to `fetch-depth: 1`. Without
  `fetch-depth: 0`, `git describe` cannot see any tags and falls back to the
  raw commit SHA — still valid but loses the tag prefix. The plan adds
  `fetch-depth: 0` only to the `build-frontend` job to avoid slowing down test
  jobs.
- **CSS variable name**: the exact name of the muted-text CSS variable needs to
  be confirmed by reading the theme file during implementation (`--c-text-subtle`
  or similar). If none exists, a hardcoded `color: var(--c-border)` or
  `opacity: 0.35` on `var(--c-text)` is an acceptable fallback.
- **No i18n needed**: the version string is a technical identifier, not user-
  facing copy, so it is excluded from the translation files.

## Open design decisions

None — all decisions are closed.
