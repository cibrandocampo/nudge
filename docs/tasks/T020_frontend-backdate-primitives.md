# T020 — Frontend: back-date primitives (`useLogRoutine` param + `LogDateModal`)

## Context

Part of the "Backdate routine completion" feature
([docs/plans/backdate-routine-completion.md](../plans/backdate-routine-completion.md)).

A routine done at one time but logged later records the wrong functional time.
The backend already stores functional time in `RoutineEntry.client_created_at`
(separate from the audit `created_at`) and the `/log/` endpoint already accepts
`client_created_at` in the body. This task builds the two reusable frontend
primitives needed to let the user pick that time; the page wiring is T021.

**Dependencies**: None.

## Objective

Deliver two independently-testable units:
1. `useLogRoutine` accepts an optional `clientCreatedAt` and uses it both in the
   request body (`client_created_at`) and as the basis of the optimistic
   next-due / last-entry calculation (defaulting to `now` when absent).
2. A new `LogDateModal` component: a modal with a `datetime-local` input
   (default now, `max = now`) that returns the chosen instant as an ISO/UTC
   string. Plus i18n keys and unit tests.

The page (`RoutineDetailPage`) is NOT modified here — that is T021.

## Step 1 — Parametrise `useLogRoutine`

In `frontend/src/hooks/mutations/useLogRoutine.js`:

- Accept `clientCreatedAt` from the mutation variables in `request`, and use it
  for the body, falling back to `now`:

  ```js
  request: ({ routineId, notes, lotSelections, clientCreatedAt }) => ({
    method: 'POST',
    path: `/routines/${routineId}/log/`,
    body: {
      notes: notes ?? '',
      lot_selections: lotSelections,
      client_created_at: clientCreatedAt ?? new Date().toISOString(),
    },
  }),
  ```

- In `optimistic`, derive the base instant from `clientCreatedAt` when present so
  the offline approximation of `next_due_at` / `last_entry_at` reflects the chosen
  time instead of the wall clock:

  ```js
  optimistic: (client, { routineId, clientCreatedAt }) => {
    const id = Number(routineId)
    const now = clientCreatedAt ? new Date(clientCreatedAt).getTime() : Date.now()
    // ...existing logic, but every `Date.now()` / `new Date()` that stamps
    // last_entry_at / next_due_at basis uses `now` (the derived value).
  }
  ```

  Ensure the `['routine', id]` cache patch also uses `new Date(now).toISOString()`
  for `last_entry_at` (currently `new Date().toISOString()`).

- Update the JSDoc note near the top of the file to mention the timestamp can now
  be a user-chosen value (manual back-dating), not only the button-press time.

## Step 2 — Create `LogDateModal`

Create `frontend/src/components/LogDateModal.jsx` following the
`ConfirmModal` / `ModalFrame` pattern:

```jsx
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import ModalFrame from './ModalFrame'
import shared from '../styles/shared.module.css'
import s from './LogDateModal.module.css'

function toLocalInputValue(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export default function LogDateModal({ onConfirm, onCancel }) {
  const { t } = useTranslation()
  const [value, setValue] = useState(() => toLocalInputValue(new Date()))
  const max = toLocalInputValue(new Date())

  const handleConfirm = () => {
    if (!value) return
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return
    onConfirm(date.toISOString())
  }

  return (
    <ModalFrame onClose={onCancel} title={t('routine.detail.logDateTitle')}>
      <p className={s.hint}>{t('routine.detail.logDateHint')}</p>
      <input
        type="datetime-local"
        className={s.input}
        value={value}
        max={max}
        onChange={(e) => setValue(e.target.value)}
        data-testid="log-date-input"
      />
      <div className={s.actions}>
        <button className={shared.btnCancel} onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button className={shared.btnConfirm} onClick={handleConfirm} data-testid="log-date-confirm">
          {t('routine.detail.logDateConfirm')}
        </button>
      </div>
    </ModalFrame>
  )
}
```

Notes:
- Convert local wall-clock → UTC via `new Date(localValue).toISOString()`.
- `max = now` prevents choosing a future completion.

## Step 3 — Modal CSS module

Create `frontend/src/components/LogDateModal.module.css`. Use **real** theme
tokens only (`--c-surface`, `--c-border`, `--c-text-2`; `--c-radius-md` is NOT
defined — use an existing radius var or a literal). Include the iOS input fix:

```css
.hint {
  margin: 0 0 1rem;
  color: var(--c-text-2);
  font-size: 0.9rem;
  line-height: 1.5;
}

.input {
  width: 100%;
  padding: 0.6rem 0.75rem;
  font-size: 1rem;
  border: 1px solid var(--c-border);
  border-radius: var(--c-radius-sm);
  background: var(--c-surface);
  color: var(--c-text);
  margin-bottom: 1.5rem;
  -webkit-appearance: none;
  appearance: none;
}

.actions {
  display: flex;
  gap: 0.75rem;
  justify-content: flex-end;
}
```

Verify `--c-radius-sm` exists in `frontend/src/index.css`; if not, use the radius
token actually defined there or a literal (e.g. `8px`).

## Step 4 — i18n keys

Add to `frontend/src/i18n/en.json`, `es.json`, `gl.json` (flat dotted keys):

| Key | en | es | gl |
|-----|----|----|----|
| `routine.detail.logDateTitle` | When did you do it? | ¿Cuándo lo hiciste? | Cando o fixeches? |
| `routine.detail.logDateHint` | Pick the real date and time. The log time stays as the audit record. | Elige la fecha y hora reales. La hora de registro se mantiene como auditoría. | Escolle a data e hora reais. A hora de rexistro mantense como auditoría. |
| `routine.detail.logDateConfirm` | Mark as done | Marcar como hecho | Marcar como feito |
| `routine.detail.pickTimeAria` | Mark as done at a specific time | Marcar como hecho a una hora concreta | Marcar como feito a unha hora concreta |

(Translations may be refined; keep all three files in sync with identical keys.)
Run `npm run format` after editing (prettier enforced).

## Step 5 — Unit tests

- `frontend/src/components/__tests__/LogDateModal.test.jsx` (new): input defaults
  to a present-time value; `max` is set; clicking confirm calls `onConfirm` with a
  valid ISO string; clicking cancel calls `onCancel`.
- Extend the existing `useLogRoutine` coverage (e.g.
  `frontend/src/hooks/__tests__/mutationsCoverage.test.jsx` or
  `useRoutineHooks.test.jsx` — pick the file already covering `useLogRoutine`):
  assert that passing `clientCreatedAt` forwards it as `client_created_at` in the
  request body, and that omitting it falls back to a `now`-ish ISO string.

## DoD — Definition of Done

1. `useLogRoutine` sends `client_created_at` equal to the passed `clientCreatedAt`
   when provided, and a `now` ISO string when omitted.
2. The optimistic update derives its next-due / last-entry basis from
   `clientCreatedAt` when provided.
3. `LogDateModal` renders a `datetime-local` input defaulting to the present time
   with `max` set, and returns an ISO/UTC string on confirm.
4. i18n keys exist and are identical across en/es/gl.
5. Frontend unit tests pass and lint/format are clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Modal + hook unit tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/LogDateModal.test.jsx src/hooks/__tests__/mutationsCoverage.test.jsx 2>&1` | `t020_unit.txt` | All listed tests pass |
| 2 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npm run lint 2>&1` | `t020_lint.txt` | 0 errors |
| 3 | Format check | `docker compose -f dev/docker-compose.yml exec frontend npm run format 2>&1` | `t020_format.txt` | No files reformatted (or committed after running) |
| 4 | i18n key parity | `docker compose -f dev/docker-compose.yml exec frontend node -e "const en=require('./src/i18n/en.json'),es=require('./src/i18n/es.json'),gl=require('./src/i18n/gl.json');const k=['routine.detail.logDateTitle','routine.detail.logDateHint','routine.detail.logDateConfirm','routine.detail.pickTimeAria'];for(const key of k){if(!(key in en)||!(key in es)||!(key in gl)){console.error('MISSING',key);process.exit(1)}}console.log('OK')" 2>&1` | `t020_i18n.txt` | Prints `OK` |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/hooks/mutations/useLogRoutine.js` | MODIFY |
| `frontend/src/components/LogDateModal.jsx` | CREATE |
| `frontend/src/components/LogDateModal.module.css` | CREATE |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/components/__tests__/LogDateModal.test.jsx` | CREATE |
| `frontend/src/hooks/__tests__/mutationsCoverage.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-07-24
**Modified files**:
- `frontend/src/hooks/mutations/useLogRoutine.js` — accept optional `clientCreatedAt`; use it for `client_created_at` in the request body (fallback `now`) and as the basis of the optimistic next-due / last-entry timestamps; JSDoc updated
- `frontend/src/components/LogDateModal.jsx` — CREATE: `ModalFrame` + `datetime-local` input (default now, `max = now`), returns chosen instant as ISO/UTC on confirm
- `frontend/src/components/LogDateModal.module.css` — CREATE: hint / input / actions styles; iOS `-webkit-appearance: none` fix; real `--radius` token
- `frontend/src/i18n/en.json`, `es.json`, `gl.json` — 4 new `routine.detail.*` keys (identical across all three)
- `frontend/src/components/__tests__/LogDateModal.test.jsx` — CREATE: default/max, ISO confirm, empty-value guard, cancel, Escape
- `frontend/src/hooks/__tests__/mutationsCoverage.test.jsx` — 4 new `useLogRoutine` tests: explicit `clientCreatedAt` forwarding, `now` fallback, backdated optimistic basis

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Modal + hook unit tests (2 files, 74 tests) | `docs/tasks/evidence/T020/t020_unit.txt` | PASS (74 passed) |
| 2 | Frontend lint | `docs/tasks/evidence/T020/t020_lint.txt` | PASS (0 errors) |
| 3 | Prettier format (all touched files unchanged) | `docs/tasks/evidence/T020/t020_format.txt` | PASS |
| 4 | i18n key parity across en/es/gl | `docs/tasks/evidence/T020/t020_i18n.txt` | PASS (prints `OK`) |

### Design decisions

- **Radius token**: the task suggested `--c-radius-sm`, which is NOT defined. The
  project's real radius tokens are `--radius-sm/-/-lg/...` (`index.css:35-39`).
  Used `--radius` (6px) to match input styling.
- **`logDateConfirm` reuses "Mark as done"**: the modal's confirm action is the
  same conceptual action as the primary button, so the label matches for
  consistency (separate key kept in case copy diverges later).

## Code Review — APPROVED

**Date**: 2026-07-25

Independent QA — all evidence re-executed from scratch (not trusting dev-3-run).

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Frontend lint (eslint) | `evidence/T020/qa/eslint.txt` | PASS (exit 0, no errors) |
| 2 | 3.1 | Frontend format (prettier --check) | `evidence/T020/qa/prettier.txt` | PASS (all files styled) |
| 3 | 3.2 | Targeted unit tests (LogDateModal + mutationsCoverage) | `evidence/T020/qa/unit_targeted.txt` | PASS (74 passed) |
| 4 | 3.2b | Coverage of modified files | `evidence/T020/qa/coverage_frontend.txt` | PASS (see note) |
| 5 | 3.3 | Full frontend suite | `evidence/T020/qa/frontend_full.txt` | PASS (1304 passed, 85 files) |
| 6 | 3.5 | i18n key parity (DoD #4) | `evidence/T020/qa/dod_i18n.txt` | PASS (4 keys in en/es/gl) |
| 7 | 4.1 | Scope completed | — | PASS |
| 8 | 4.2 | Code review | — | PASS |

Backend lint/format/tests/coverage and E2E: **N/A**. T020 is frontend-only (no backend files) and delivers two primitives (`useLogRoutine` param + `LogDateModal`) that wire no user-visible flow into the running app on their own — the UI integration and its E2E belong to T021.

### Coverage note (not a blocker)

- `LogDateModal.jsx` — **100%** stmts/branch/funcs/lines.
- `useLogRoutine.js` — 100% stmts/funcs/lines, 94.11% branch; the 2 uncovered branches (lines 86 `interval_hours ?? 0`, 101 `next_due_at ?? ''` in the sort comparator) are **pre-existing defensive `??` fallbacks from T112**, confirmed absent from this branch's diff (`git diff main`). T020's own new branch (`clientCreatedAt ? … : …` and `clientCreatedAt ?? now`) is fully covered on both sides by the added tests. During iteration a genuinely unreachable NaN guard in `LogDateModal` was removed rather than left uncovered (per the QA dead-code exception).

### Observations

- Clean reuse of the `ModalFrame`/`ConfirmModal` pattern; CSS Modules with real theme tokens (`--radius`, not the undefined `--c-radius-*`); i18n kept in sync across all three locales; `data-testid`s present for stable selection.
- The `max = now` guard on the input correctly forbids future completion times; local→UTC conversion via `new Date(value).toISOString()` is correct.
