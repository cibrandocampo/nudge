# T024 — Frontend: GS1 parser (`utils/gs1.js`)

## Context

Part of the "Scan a GS1 DataMatrix to create a stock lot" feature
([docs/plans/scan-lot-from-datamatrix.md](../plans/scan-lot-from-datamatrix.md)).

The decoder returns a raw string; this task turns it into the fields the add-lot
form needs. It is the highest-risk piece of the feature and the only one that can
be fully verified without a camera or any UI, so it ships standalone.

The parser lives on the client because the app is offline-first: scanning must
work with no network.

**Dependencies**: None.

## Objective

A pure module `frontend/src/utils/gs1.js` exporting `parseGs1(raw)`, with no
React, no I/O and no side effects, plus a unit-test corpus covering the real-world
payload shapes.

## Step 1 — Output contract

```js
/**
 * @returns {null | {
 *   gtin: string | null,          // AI 01, 14 digits, check digit verified
 *   lotNumber: string | null,     // AI 10
 *   expiryDate: string | null,    // AI 17 as 'YYYY-MM-DD'
 *   serialNumber: string | null,  // AI 21
 *   productionDate: string | null,// AI 11 as 'YYYY-MM-DD'
 *   bestBefore: string | null,    // AI 15 as 'YYYY-MM-DD'
 *   nhrn: { ai: string, value: string } | null,  // AI 710-716
 *   extras: Record<string, string>,  // any other recognised AI
 *   unparsed: string,             // remainder we refused to guess at
 * }}
 */
```

Returns `null` when the input yields nothing usable, so the caller can say
"unrecognised code" instead of silently filling an empty form.

## Step 2 — Normalise the input

Before parsing, in order:

1. Trim.
2. Strip a leading symbology identifier: `]d2`, `]d1`, `]C1`, `]e0`.
3. Strip a leading FNC1 / GS character (`\u001d`) if the decoder emitted one.
4. Detect the **human-readable parenthesised form** — `(01)09506000134376(17)…` —
   and convert it by removing the parentheses, treating each `(NN)` as an AI
   boundary. This form appears when a payload is pasted rather than scanned.
5. Detect the **GS1 Digital Link** form: the string starts with `http://` or
   `https://`. Handle it per Step 5.

## Step 3 — Walk the AI string

Use an explicit table of known AIs. Each entry declares its data length for
predefined-length AIs, or variable length:

```js
const FIXED = {
  '00': 18, '01': 14, '02': 14, '03': 14, '04': 16,
  '11': 6, '12': 6, '13': 6, '14': 6, '15': 6, '16': 6, '17': 6,
  '18': 6, '19': 6, '20': 2,
}
const VARIABLE = new Set([
  '10', '21', '22', '30', '37', '240', '241', '242', '250', '251', '253', '254',
  '710', '711', '712', '713', '714', '715', '716',
])
```

Walking rules:

- Read the AI by trying the longest known match first (4, then 3, then 2 digits).
- **Predefined-length AI** → take exactly `FIXED[ai]` characters. No separator
  follows; the next AI starts immediately.
- **Variable-length AI** → take characters up to the next GS (`\u001d`) or the
  end of the string. Consume the GS if present.
- **Unknown AI** → stop walking. Put the remaining string in `unparsed` and keep
  whatever was already parsed. Guessing a length here is how parsers corrupt
  data; refusing is the correct behaviour.

A payload with **no GS separators at all** is not an error: a variable-length
field simply runs to the end of the string. This is a real limitation of
malformed codes and must be covered by a test that documents it, not worked
around with heuristics.

## Step 4 — Dates and check digit

**`YYMMDD` → ISO.** Century window: pick the century that puts the date within
roughly −49/+50 years of today.

```js
const cur = new Date().getFullYear()
let year = Math.floor(cur / 100) * 100 + yy
if (year - cur > 50) year -= 100
else if (year - cur < -49) year += 100
```

**Day `00` means the last day of that month**, leap years included — GS1 declared
it non-compliant from January 2025 but packs printed earlier are in circulation
for years. `new Date(Date.UTC(year, mm, 0))` with a 1-based `mm` yields exactly
that day. A month of `00` is invalid and makes the date `null`.

**GTIN check digit** (mod-10): from the right of the first 13 digits, multiply
alternately by 3 and 1 starting with 3; the check digit is `(10 - sum % 10) % 10`.
`09506000134376` is a valid example. **A GTIN failing the check invalidates the
whole read** — return `null`, because a corrupt GTIN means the symbol was misread
and the lot and expiry cannot be trusted either.

## Step 5 — GS1 Digital Link

Accept URIs of the form
`https://<host>/01/<gtin>/10/<lot>?17=280430&21=12345`:

- Walk the path in `/AI/value` pairs, ignoring any leading path prefix before the
  first numeric AI segment.
- Read query parameters as `AI=value` pairs.
- Feed the collected pairs through the same field mapping and date/check-digit
  logic as Step 4, so both formats produce an identical output object.

## Step 6 — Tests

Create `frontend/src/utils/__tests__/gs1.test.js`.

**Notation**: the GS separator is ASCII 29. Write it in JS source as `\u001d` —
never paste the raw control character into a file. In the table below the
separator is elided for readability; insert `\u001d` after every variable-length
field that is followed by another AI.

Minimum corpus, one assertion concept per test:

| # | Input | Expected |
|---|-------|----------|
| 1 | `010950600013437617280430102G3F41A\u001d21987654321098` | gtin, expiry `2028-04-30`, lot `2G3F41A`, serial `987654321098` |
| 2 | `01095060001343761728043021123456\u001d102G3F41A` | same fields with serial before lot (lot last, no trailing GS) |
| 3 | `17280200` prefixed by a valid GTIN | expiry `2028-02-29` (day 00, leap year) |
| 4 | same with `270200` | expiry `2027-02-28` |
| 5 | `17990101` + valid GTIN | expiry `1999-01-01` (century window, past date) |
| 6 | payload with `]d2` prefix | identical result to the unprefixed payload |
| 7 | `(01)09506000134376(17)280430(10)2G3F41A(21)12345` | identical result |
| 8 | `https://id.gs1.org/01/09506000134376/10/2G3F41A?17=280430&21=12345` | identical result |
| 9 | GTIN with a wrong check digit | `null` |
| 10 | lot followed by no GS before another AI | lot swallows the remainder, serial `null` — documents the limitation |
| 11 | payload containing `712` NHRN | `nhrn: { ai: '712', value: … }` |
| 12 | payload containing an AI absent from the table | known fields returned, remainder in `unparsed` |
| 13 | `''`, `'not a barcode'`, `null` | `null` for each |
| 14 | payload with only `10` and `17` (no GTIN) | parses fine, `gtin: null` — many non-pharma codes have no GTIN |

Compute real check digits for every GTIN used; a fabricated one will make the
tests fail against the parser's own validation.

## Step 7 — Lint, format, test

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/utils/__tests__/gs1.test.js
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run lint
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run format
```

## DoD — Definition of Done

1. `parseGs1` extracts GTIN, lot, expiry and serial from a standard pharma
   payload with a GS separator.
2. Predefined-length AIs are read without a separator; variable-length ones stop
   at GS or end of string.
3. Day `00` resolves to the last day of the month, leap years included.
4. The century window places two-digit years correctly for past and future dates.
5. An invalid GTIN check digit returns `null`.
6. Parenthesised HRI form, `]d2`-prefixed form and Digital Link URI all produce
   the same object as the plain payload.
7. An unknown AI leaves the remainder in `unparsed` without corrupting the fields
   parsed before it.
8. All corpus tests pass; `gs1.js` reaches ≥ 95% branch coverage.
9. Lint and prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Parser unit tests | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/utils/__tests__/gs1.test.js 2>&1` | `t024_unit.txt` | All tests pass |
| 2 | Coverage of `gs1.js` | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run --coverage src/utils/__tests__/gs1.test.js 2>&1` | `t024_coverage.txt` | `gs1.js` row ≥ 95% branches (ignore the global threshold exit code) |
| 3 | Lint | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run lint 2>&1` | `t024_lint.txt` | 0 errors |
| 4 | Format | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run format 2>&1` | `t024_format.txt` | No files reformatted (or committed after running) |

> Note: `vitest run --coverage` exits non-zero because of the repo-wide 95%
> threshold, independently of this task. Judge by the per-file row for `gs1.js`.

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/utils/gs1.js` | CREATE |
| `frontend/src/utils/__tests__/gs1.test.js` | CREATE |

## Execution evidence

**Date**: 2026-08-06
**Modified files**:
- `frontend/src/utils/gs1.js` — CREATE: `parseGs1(raw, today)` plus the two
  primitives it is built on, `parseGs1Date` and `isValidGtin`, all exported.
  Three input front-ends (element string, parenthesised HRI, Digital Link URI)
  produce `[ai, value]` pairs that feed one shared field mapper
- `frontend/src/utils/__tests__/gs1.test.js` — CREATE: 31 tests across five
  groups (standard payload, date rules, input forms, refusing to guess,
  secondary identifiers) plus `isValidGtin`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Parser unit tests (DoD 1-7) | `docs/tasks/evidence/T024/t024_unit.txt` | PASS — 31 tests, 1 file |
| 2 | Coverage of `gs1.js` (DoD 8) | `docs/tasks/evidence/T024/t024_coverage.txt` | PASS — **100%** stmts / branches / funcs / lines |
| 3 | Full frontend suite, no regressions | `docs/tasks/evidence/T024/t024_full.txt` | PASS — 1335 tests, 86 files |
| 4 | Lint (DoD 9) | `docs/tasks/evidence/T024/t024_lint.txt` | PASS — eslint clean, 0 errors |
| 5 | Format (DoD 9) | `docs/tasks/evidence/T024/t024_format.txt` | PASS — `gs1.js` and its test both "unchanged" |

DoD mapping:

| DoD | Test |
|-----|------|
| 1 — standard pharma payload | "extracts gtin, expiry, lot and serial from a GS-separated payload" |
| 2 — fixed vs variable lengths | "reads the same fields when the serial comes before the lot", "lets a variable field run to the end when the GS is missing" |
| 3 — day `00` | "resolves day 00 to the last day of the month in a leap year" / "…of a non-leap February" |
| 4 — century window | "places a far two-digit year in the past century" / "…in the next century" |
| 5 — invalid check digit | "returns null when the GTIN check digit is wrong" |
| 6 — three input forms agree | "ignores a symbology identifier prefix", "parses the human-readable parenthesised form", "parses a GS1 Digital Link URI" |
| 7 — unknown AI | "stops at an unknown AI and keeps the remainder" |

### Design decisions

- **`today` is an injectable parameter** (`parseGs1(raw, today)`, defaulting to
  `new Date()`). The century window is relative to the current year, so without
  it the date tests would be time bombs — and the forward half of the rule is
  unreachable from 2026 at all. Injecting a fixed date makes both halves testable
  and the suite deterministic.
- **Three front-ends, one mapper.** Element string, HRI and Digital Link each
  produce `[ai, value]` pairs; the field mapping, date conversion and check-digit
  validation happen once. This is what makes "all three forms return an identical
  object" a property of the design rather than something to keep in sync by hand.
- **HRI is parsed with a regex, not by stripping parentheses.** Removing the
  parens would destroy the field boundaries of variable-length AIs, which in that
  form are delimited by the next `(` rather than by GS.
- **A truncated fixed-length field aborts the walk** (remainder to `unparsed`)
  rather than returning a short value. A 4-character `17` field is a misread
  symbol, not a date.
- **The first value wins when an AI repeats.** Covered by a test so the behaviour
  is a decision rather than an accident of iteration order.
- **The extra Digital Link tests** (no AI segment, non-AI path segment, non-AI
  query parameter) and the forward-century test were added after the first
  coverage run showed those branches unexercised at 95.06%. They are real inputs
  — tracking parameters like `utm_source` on a Digital Link are common — so they
  earned tests rather than an ignore comment.
