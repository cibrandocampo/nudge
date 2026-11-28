---
description: Consistency audit of a code area — findings, agreed fixes, PR; the rest become issues
argument-hint: <area, e.g. "routines API", "frontend forms", "CSS tokens">
---

# Audit: $ARGUMENTS

1. **Conventions.** Read `CLAUDE.md`, `MEMORY.md` and the patterns skill for the area
   (`frontend-patterns` with its visual system, `backend-patterns`, `api-design`, `security`). For web
   UI, also the matching `modern-web-guidance` guides. List the conventions that apply to
   `$ARGUMENTS`.
2. **Explore** only the files of that area (`Explore` agents for wide areas).
3. **Findings table**, grouped by severity (Must fix: breaks a convention or a bug; Should fix:
   inconsistent with the rest; Minor):

   | # | File:line | Issue | Convention | Proposed fix |

4. **Agree** with the user which findings to apply (`AskUserQuestion`, multi-select). The findings
   not applied now, and anything found outside the area, become GitHub issues (`gh issue create`),
   not silent notes.
5. **Apply** on `chore/audit-<slug>` (or the current branch if the user prefers), run the area's
   tests and builds through Docker, and launch the `qa` subagent on the diff.
6. **Ship** with `/push`. If a convention itself changed, update its skill in the same PR.
