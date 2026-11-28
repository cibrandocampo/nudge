# T089 — Cut v2.8.1: tag, release and verify what it published

## Context

Everything the release contains is done by T085–T088; this task ships it and
proves it landed. Plan: `docs/plans/release-v2.8.1-documentation.md`, phase 6.

`/push` covers the PR. What it does not cover is the post-merge half: creating
the tag, cutting the GitHub release, and confirming that the Docker images and
the live landing actually updated. That half is easy to leave half-done, which
is why it is a task with checks rather than a line in a checklist.

**Dependencies**: T088.

## Objective

`v2.8.1` is tagged and released, the Docker images carry the new tags, and
<https://nudge.cibran.es/> serves the updated content.

## Step 1 — Open the PR

Use `/push` (or `/pr-create`) from the release branch. The PR body must
include, from T087's evidence:

- Which screenshots changed **meaningfully** versus cosmetically — thirteen
  binary diffs are otherwise unreviewable.
- The new scanning image inline, so a reviewer sees the headline asset without
  checking out the branch.
- An explicit statement that no product code changed, and the list of any UI
  follow-ups T087 recorded.

## Step 2 — Merge and let the landing deploy itself

`site-deploy.yml` triggers on every push to `main` with no path filter, so the
merge redeploys the landing. Do not deploy by hand.

Wait for the workflow and confirm it succeeded:

```bash
gh run list --workflow=site-deploy.yml --limit 3
```

## Step 3 — Verify the live landing before tagging

Tagging a release whose public face did not update is worse than not tagging.
Check the deployed site actually serves the new content:

```bash
curl -s https://nudge.cibran.es/ | grep -ioE 'datamatrix|scan[a-z]*' | sort -u
curl -sI https://nudge.cibran.es/screenshots/scan-lot.png | head -1
```

The first must return the scanning copy; the second must be `200`.
GitHub Pages can lag a minute behind the workflow — retry rather than assuming
failure.

## Step 4 — Tag and release

```bash
git checkout main && git pull
git tag -a v2.8.1 -m "v2.8.1 — documentation and screenshots for GS1 scanning"
git push origin v2.8.1
```

Cut the GitHub release from that tag. The notes must be honest about what this
is: documentation and screenshots catching up with the scanning feature
delivered in **v2.8.0**. Nothing here is new behaviour, and the notes must not
read as if scanning ships now. Call out explicitly that manual serial entry is
**not** included and lands in the next minor.

## Step 5 — Verify what the release published

CI publishes images on GitHub release under `stable` and the version tag.

```bash
gh run list --workflow=ci.yml --limit 5
curl -s 'https://hub.docker.com/v2/repositories/cibrandocampo/nudge-backend/tags?page_size=25' \
  | grep -o '"name":"[^"]*"' | head -10
curl -s 'https://hub.docker.com/v2/repositories/cibrandocampo/nudge-frontend/tags?page_size=25' \
  | grep -o '"name":"[^"]*"' | head -10
```

Both repositories must show `v2.8.1` and a freshly-updated `stable`.

## DoD — Definition of Done

1. PR merged to `main` with the screenshot-change classification in its body.
2. `site-deploy.yml` succeeded for the merge commit.
3. The live landing serves the scanning copy and the new PNG returns 200.
4. Tag `v2.8.1` exists on `origin`: `git ls-remote --tags origin | grep v2.8.1`.
5. GitHub release published, notes attributing scanning to v2.8.0 and excluding
   manual serial entry.
6. Docker Hub shows `v2.8.1` for **both** `nudge-backend` and `nudge-frontend`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Landing deployed | `gh run list --workflow=site-deploy.yml --limit 3 2>&1` | `site_deploy.txt` | Latest run success on the merge commit |
| 2 | Live content | `curl -s https://nudge.cibran.es/ \| grep -ioE 'datamatrix\|scan[a-z]*' \| sort -u` | `live_landing.txt` | Scanning copy present |
| 3 | Live asset | `curl -sI https://nudge.cibran.es/screenshots/scan-lot.png \| head -1` | `live_asset.txt` | `200` |
| 4 | Tag pushed | `git ls-remote --tags origin \| grep v2.8.1` | `tag.txt` | Tag listed |
| 5 | Images published | The two Docker Hub curls from step 5 | `docker_tags.txt` | `v2.8.1` in both repositories |

## Files to create/modify

| File | Action |
|------|--------|
| — | No source changes. This task tags, releases and verifies |
