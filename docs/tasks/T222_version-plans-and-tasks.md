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
- **redact**: anything that describes how to exploit a finding still open (C2: the idempotency finding;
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

## QA — RETURNED (round 1)

**Date**: 2026-11-28

Reviewed the committed change `8cbb7ab` (the task is already committed, so the "staged" checks of the
DoD run over the commit and over `git ls-files docs/plans docs/tasks` at HEAD `576351f`). Docs and
configuration only: no backend or frontend code changed, so lint, suites, coverage, builds and E2E are
N/A.

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | 10 paths ignored, none in the index | `docs/tasks/evidence/T222/qa/ignored.txt` | PASS (10 × IGNORED; `git ls-files` of them empty) |
| 2 | 4 paths tracked and in the index | `docs/tasks/evidence/T222/qa/tracked.txt` | PASS (4 × TRACKED) |
| 3 | Independent security filter over the 211 tracked docs (security terms, private infra, credentials, key material, every URL host; history of the series checked for pre-redaction text) | `docs/tasks/evidence/T222/qa/security_filter.txt` (+ `grep_security.txt`, `grep_infra.txt`, `grep_creds.txt`, `grep_keys.txt`, `grep_hosts.txt`) | FAIL (one open-finding mechanic left unredacted, B1) |
| 4 | No file > 1 MB | `docs/tasks/evidence/T222/qa/sizes.txt` | PASS (largest 56 KB) |
| 5 | No captures added | `docs/tasks/evidence/T222/qa/captures.txt` | PASS (`NONE`; only `.gitignore` + `.md` files in the commit) |

Credentials: only the documented dev seed (`adminpass`, `change-me`, `@nudge.test`). Infrastructure: no
private IP, no LAN host; the only non-localhost project host is the public landing `nudge.cibran.es`.
The plan's redactions (context, release-gate row, phase 4a, affected layers, order) and the T108 LAN
IP removal are in place, and no pre-redaction text was ever committed.

### Blockers
- **B1**: `docs/tasks/INDEX.md:372-374` ("Revisión de vigencia — 2026-11-07", "Vigentes tal cual
  (hallazgo comprobado en el código)") — expected: no description of how an unshipped finding behaves
  (Step 2 names "C2: the idempotency race" as the first redact case; the task's own design decision says
  "The C2 mechanics are redacted because they describe how a weakness behaves"). Found:
  "T064 (409 no está en `RETRYABLE_STATUSES`), T065 (middleware get → vista → create; #91 solo tocó la
  captura de excepciones de auth)" — the idempotency middleware's check-then-create window, stated as
  confirmed in the current code, for T064/T065 which are Pending and whose task files are ignored for
  exactly that reason. It is in the public commit `8cbb7ab`. Rewrite neutrally (e.g. "T064–T065 (open
  finding of the local security review)"), re-run the grep, and since the branch is unpushed, amend the
  T222 commit (or fold the fix into it) so the text never reaches the public history. Evidence:
  `security_filter.txt`, "REDACT (missed)".

### Observations
- `docs/plans/frontend-ux-audit-report.md:5` and `docs/tasks/T137_ux-audit-report.md:146` carry a
  private claude.ai artifact URL. Not reachable by others; harmless, noted only.
- The task's DoD was written for a staged, uncommitted change; with `/dev-3-run` committing per task
  before QA, "staged files" has to be read as "the task's commit". Worth fixing in the template of
  future task files (not a blocker here).

## Execution evidence — round 2 (B1)

**Date**: 2026-11-28

- **B1 fixed**: `docs/tasks/INDEX.md` (block "Revisión de vigencia — 2026-11-07") no longer describes the C2 mechanics; T064–T065 now read "hallazgo abierto de la revisión de seguridad local; detalle fuera del repositorio".
- The branch was never pushed, so the fix was folded into the T222 commit: the three commits were rebuilt on `origin/main` (T222 `5494d5f`, T223 `aecd054`, T224 `ac0834a`); the only difference from the old tip is those three lines (`git diff 576351f ac0834a --stat`: INDEX.md, 3+/3−).
- The redacted text appears nowhere in the branch history: `docs/tasks/evidence/T222/b1_history.txt` (`NONE in branch history`).
- The grep for C2 mechanics (`get → vista`, `RETRYABLE_STATUSES`, `idempotency race`) over the tracked files under `docs/` excluded this task file, whose Step 2 named "the idempotency race"; QA round 2 flagged it and the phrase now reads "the idempotency finding". See `b1_history.txt` and QA round 2.

## QA — APPROVED (round 2)

**Date**: 2026-11-28

Reviewed the rebuilt branch (`origin/main` `c757a0d` → T222 `5494d5f` → T223 `aecd054` → T224 `ac0834a`,
not on any remote). The DoD's "staged" checks run over commit `5494d5f` and the `HEAD` tree. Docs and
configuration only: lint, suites, coverage, builds and E2E are N/A.

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| B1 | C2 mechanics gone from `5494d5f` and from every commit of `origin/main..HEAD`; replacement neutral | `docs/tasks/evidence/T222/qa/round2-b1.txt` | PASS (INDEX.md:373-374 "hallazgo abierto de la revisión de seguridad local; detalle fuera del repositorio"; `RETRYABLE_STATUSES` / "get → vista → create" absent from the branch history) |
| 1 | 10 paths ignored, none in the HEAD tree | `docs/tasks/evidence/T222/qa/round2-ignored.txt` | PASS (10 × IGNORED, tree `EMPTY`) |
| 2 | 4 paths tracked, present in `5494d5f` and HEAD | `docs/tasks/evidence/T222/qa/round2-tracked.txt` | PASS (4 × TRACKED) |
| 3 | Independent public-repo filter over every tracked file under `docs/` (C2, S1 phase 2, T063, shipped finding ids, private IPs/hosts, every URL host, emails, credentials, key material) plus added lines of the branch history | `docs/tasks/evidence/T222/qa/round2-security_filter.txt` (+ `round2-grep_c2.txt`, `round2-grep_security.txt`, `round2-grep_infra.txt`, `round2-grep_creds.txt`, `round2-history.txt`) | PASS (0 redact) |
| 4 | No file > 1 MB | `docs/tasks/evidence/T222/qa/round2-sizes.txt` | PASS (largest blob in `5494d5f` 55 KB) |
| 5 | No captures in the commit | `docs/tasks/evidence/T222/qa/round2-captures.txt` | PASS (`NONE`; 211 `.md` + `.gitignore`; the 14 `docs/screenshots/*.png` are already on `origin/main`) |
| 6 | T223/T224 differ from the approved `576351f` tip only by the INDEX change | `docs/tasks/evidence/T222/qa/round2-commits.txt` | PASS (each of the three commit trees differs from its predecessor only in INDEX.md 3+/3−; T223 and T224 patches identical except blob ids; messages identical) |

### Observations
- `T222_version-plans-and-tasks.md:59` (Step 2) names the open finding's class, "C2: the idempotency
  race". One phrase, no mechanism, unchanged since round 1; acceptable, but it could read "C2's
  mechanics" when the file is next touched. The round-2 execution note says the grep for `idempotency
  race` returns `NONE in branch history`; it in fact matches this line.
- Round 1 said `nudge.cibran.es` was the only non-localhost project host. `nudge.naseira.es` also
  appears (ARCHITECTURE.md:660, troubleshooting.md:97, already public on `origin/main`;
  `plans/scan-lot-from-datamatrix.md:374` is the one new mention). It discloses nothing new.
- The private claude.ai artifact URL (round-1 observation) is unchanged.
