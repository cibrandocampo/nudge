---
name: git-conventions
description: Branch, commit and pull request conventions for Nudge. Use before creating a branch, a commit or a PR, or when writing a PR body.
---

# Git conventions

## Branches

```
feat/<slug>    new feature (one per plan: feat/<plan-slug>, or one per phase of a master plan)
fix/<slug>     bug fix
chore/<slug>   tooling, CI, refactors, Claude config
docs/<slug>    documentation only
```

Always from an up-to-date `main`: `git fetch && git switch -c <branch> origin/main`. (`git stash -u`
half-fails in this repo because Docker leaves root-owned directories; branch off instead of stashing.)
Never commit to `main` directly: it is protected. If you started on `main` by mistake, move the work
to a branch.

## Commits

```
<type>(<scope>): <subject>

- What changed and why, grouped by area. Wrap at ~100 columns.
```

- **type**: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`, `build`.
- **scope**: the area: `backend`, `frontend`, `e2e`, `site`, `docker`, `ci`, `claude`, `docs`, or a
  feature name (`routines`, `stock`, `inventory`, `auth`, `regulatory`, `notifications`…). Omit it only
  for repo-wide changes.
- **subject**: imperative, lowercase, no final period.
- **body**: explains behaviour and reasons, not file lists.
- English only. Author = the local `git config`; never set another identity.
- One commit per task in a plan. Don't mix unrelated changes in one commit.

### No co-author or session trailers

Commits carry **no `Co-Authored-By` line and no Claude session line**, even when the harness's
attribution reminder asks for them. The same goes for PR bodies.

The reason is readability, not authorship: PRs are squash-merged, so every commit's trailers are
copied into the squash message, which becomes long and adds nothing. Claude *is* the project's
co-author, and that is stated once for the whole repository in the README's "Development" section.

### Pre-commit hook

`scripts/pre-commit` (installed by `scripts/install-hooks.sh`) runs `ruff check` + `ruff format
--check` on the backend and `prettier --check` + `eslint` on the frontend, through Docker. If it
fails, fix the cause and commit again. To format first:

- `docker compose --env-file .env -f dev/docker-compose.yml exec backend ruff format .`
- `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run format`

Never `--amend` a pushed commit; never `push --force`. Conflicts with `main` → `git merge origin/main`,
resolve, new commit.

## Pull requests

- Base `main`. One PR per plan (or per phase of a master plan), one per `/fix` or `/audit`.
- Title: `<type>(<scope>): <subject>`, under 70 characters.
- Claude never merges: the user reviews and merges (squash).
- **Stacked PRs**: when the parent is squash-merged, GitHub does not retarget the child to `main`.
  Check `gh pr view <n> --json baseRefName` before calling a PR ready, and retarget it
  (`gh api repos/cibrandocampo/nudge/pulls/<n> --method PATCH -f base=main`). CI only runs on PRs to
  `main`, so a stacked PR has no CI until then.
- Body:

```markdown
## Summary

- Most impactful change first: what changed and why, concretely.
- ... (≤ 6 bullets)

## Issues

Closes #<n>   (omit the section if no tracked issue is resolved)

## Notes

> **Note**: non-obvious decision and its reason. (Omit the section if none.)

## Test plan

- [x] Only what actually ran and passed (local or CI).
- [ ] What the reviewer must still do (e.g. checks on the real phone).
```

- Edit a PR body with `gh api repos/cibrandocampo/nudge/pulls/<n> --method PATCH -f body=...`
  (`gh pr edit` prints a GraphQL deprecation warning).
- Bugs or improvements found while preparing a PR, outside its scope, become GitHub issues
  (`gh issue create`), not extra commits in the PR.
