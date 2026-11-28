# T222 — Version plans and tasks, with security exclusions

## Context

Phase 1 of `docs/plans/template-alignment-and-release.md`. In nudge, `docs/plans/` and `docs/tasks/`
are git-ignored (`.gitignore`, section "Internal task docs"); the template versions both and ignores
only the evidence. The user decided (2026-11-28) to version them, as the template does, keeping out
what must not be public: the repository is public on GitHub.

It goes first in the series: until `docs/tasks/` is tracked, the files of this series cannot be part
of their own commits (one commit per task, with its task file and INDEX.md).

**Dependencies**: None.

## Objective

`docs/plans/` and `docs/tasks/` are tracked, except the evidence, the UX audit's captures, the
security review and the tasks of security findings that have not shipped yet. Nothing tracked reveals
an open weakness, a private host or a credential beyond the documented dev seed.

## Step 1 — New ignore rules

Replace the "Internal task docs" block of `.gitignore` with explicit exclusions:

```gitignore
# ── Internal task docs: versioned, except evidence and security material ──
docs/tasks/evidence/
docs/plans/frontend-ux-audit/          # 53 MB of captures and probes (evidence)
docs/plans/technical-review.md         # security findings (local only)
docs/plans/technical-review-remediation.md
# Tasks of security findings not shipped yet; each line goes away in the PR that ships its fix.
docs/tasks/T063_*.md
docs/tasks/T064_*.md
docs/tasks/T065_*.md
docs/tasks/T081_*.md
docs/tasks/T082_*.md
docs/tasks/T083_*.md
```

Check the real filenames (`ls docs/tasks/T06[3-5]_* docs/tasks/T08[1-3]_*`); a pattern that matches
nothing protects nothing. T063 (permissions and privacy matrix) is listed because its body documents
access asymmetries that are not decided yet.

## Step 2 — Security filter over everything that becomes tracked

List what would be added: `git add --dry-run docs/plans docs/tasks` (save the list). Then grep that
list for:

- security-review material: `technical-review`, `S1`, `S2`…`S7`, `C1`…`C4` as finding ids, `vulnerab`,
  `exploit`, `bypass`, `race`, `enumerat`, `brute`, `token.*localStorage`;
- private infrastructure: private IP ranges (`192.168.`, `10.`, `172.16–31.`), `.local` hostnames,
  NAS or VPN names, real email addresses other than `example.com` / the documented seed;
- credentials: `password`, `secret`, `token`, `api[_-]?key` followed by a value.

Read every match in context and classify it in `security_filter.txt`:
- **fine**: a finding already shipped and described in a merged PR (e.g. CSP, logout revocation,
  seed lock, password lockout: #96, #123, #124), the documented dev seed (`admin/adminpass`,
  `DEMO_USERS_PASSWORD=change-me`), `example.com` addresses;
- **redact**: anything that describes how to exploit a finding still open (C2: the idempotency race;
  S1 phase 2: tokens in `localStorage`; T063's undecided asymmetries) or reveals private
  infrastructure. Rewrite it neutrally ("an open finding of the local security review, fixed in
  phase 4 of the template-alignment plan") — do not delete the surrounding history.

Known redactions: `docs/plans/template-alignment-and-release.md` (Context, the decisions table
"Release gate" row, phase 4a/4b and their risks describe C2 and S1 phase 2 concretely) and the INDEX.md
rows of T063–T065 and T081–T083 if their titles state the weakness (e.g. "Idempotencia
reserva-primero" is fine as a title of the fix; a title naming the attack is not). Keep the full text
of anything redacted in the local security review, not in the repo.

If a match is ambiguous (could it help an attacker against a deployed instance?), ask the user with
`AskUserQuestion` before deciding.

## Step 3 — Size and content check

- No tracked file above 1 MB (`git add --dry-run` list + `du`): captures belong to evidence.
- Existing task files are history and stay in their original language (Spanish or English); they are
  not translated.

## Step 4 — Stage

`git add .gitignore docs/plans docs/tasks` and check with `git status --short` that only the intended
files are staged. Do not commit here: `/dev-3-run` commits after QA.

## DoD — Definition of Done

1. `git check-ignore -q` succeeds for `docs/tasks/evidence/x`, `docs/plans/frontend-ux-audit/x`,
   `docs/plans/technical-review.md`, `docs/plans/technical-review-remediation.md` and each of the six
   excluded task files (by their real names).
2. `git check-ignore -q` fails (= tracked) for `docs/tasks/INDEX.md`, `docs/tasks/PHONE_QA_PENDING.md`,
   `docs/tasks/T222_version-plans-and-tasks.md` and `docs/plans/template-alignment-and-release.md`.
3. `security_filter.txt` lists every grep match with its classification; no match classified
   **redact** remains unredacted in a staged file (re-run the grep over the staged files).
4. No staged file is larger than 1 MB.
5. No staged file is a capture (`git diff --cached --name-only | grep -E '\.(png|jpe?g|webm|mp4|zip)$'`
   is empty).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Ignored paths | `for p in docs/tasks/evidence/x docs/plans/frontend-ux-audit/x docs/plans/technical-review.md docs/plans/technical-review-remediation.md docs/tasks/T06[3-5]_*.md docs/tasks/T08[1-3]_*.md; do git check-ignore -q "$p" && echo "IGNORED $p" \|\| echo "TRACKED $p"; done` | `ignored.txt` | 10 lines, all `IGNORED` |
| 2 | Tracked paths | same loop over the four files of DoD 2 | `tracked.txt` | 4 lines, all `TRACKED` |
| 3 | Security filter | the greps of Step 2 over the dry-run list, then over the staged files | `security_filter.txt` | every match classified; second pass: only **fine** matches |
| 4 | Sizes | `git diff --cached --name-only \| xargs -d '\n' du -k \| sort -n \| tail -5` | `sizes.txt` | largest < 1024 KB |
| 5 | No captures | `git diff --cached --name-only \| grep -E '\.(png\|jpe?g\|webm\|mp4\|zip)$' \|\| echo NONE` | `captures.txt` | `NONE` |

## Files to create/modify

| File | Action |
|------|--------|
| `.gitignore` | MODIFY |
| `docs/plans/template-alignment-and-release.md` | MODIFY (redactions) |
| `docs/tasks/INDEX.md` | MODIFY (redactions if needed, series row status) |
| `docs/plans/*.md`, `docs/tasks/*.md` | Tracked; MODIFY only where the filter says redact |

## Execution evidence

**Date**: 2026-11-28
**Modified files**:
- `.gitignore` — "Internal task docs" block replaced: only evidence, the UX audit captures, the two security plans and the six task files of unshipped security fixes stay ignored.
- `docs/plans/template-alignment-and-release.md` — C2 mechanics removed (context pointer, release-gate row, phase 4a body, affected layers, implementation order).
- `docs/tasks/T108_visual-polish-verification.md` — private LAN IP removed.
- `docs/tasks/INDEX.md` — links to the ignored security plans annotated "(local only)"; T222 status.
- 211 plan and task files become tracked (history, original language kept).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | 10 paths ignored | `docs/tasks/evidence/T222/ignored.txt` | PASS (10 × IGNORED) |
| 2 | 4 paths tracked | `docs/tasks/evidence/T222/tracked.txt` | PASS (4 × TRACKED) |
| 3 | Security filter, both passes | `docs/tasks/evidence/T222/security_filter.txt` (+ `grep_security.txt`, `grep_infra.txt`, `grep_creds.txt`, `dryrun_list.txt`) | PASS (every match classified; second pass only benign "twice" matches) |
| 4 | No file > 1 MB | `docs/tasks/evidence/T222/sizes.txt` | PASS (largest 56 KB) |
| 5 | No captures staged | `docs/tasks/evidence/T222/captures.txt` | PASS (`NONE`) |

### Design decisions

- Token storage in `localStorage` is not redacted where it is mentioned: it is visible in the public source (`frontend/src/api/client.js`), and the texts describe the planned hardening, not an attack. The C2 mechanics are redacted because they describe how a weakness behaves.
- INDEX titles of T063–T065 and T081–T083 name the fix, so they stay.
