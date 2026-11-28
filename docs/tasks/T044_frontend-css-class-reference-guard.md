# T044 — A guard test for CSS-module class references

## Context

Plan: [docs/plans/stock-frontend-refactor.md](../plans/stock-frontend-refactor.md) — block R6.

CSS Modules fail silently. `styles.someClass` where `someClass` is not defined
in the imported file resolves to `undefined`, React renders
`class="undefined"` or drops the attribute, and **nothing** reports it: not the
Vite build, not ESLint, not the unit tests, which assert on text and testids
rather than on styling. The element simply renders unstyled.

That is the single failure mode of T045, which moves 1024 lines of CSS across
several files. This task builds the net **before** the jump, against the current
tree where everything works — so if it fails on the first run, it has found a
reference that is already broken today.

The project already documents that `--c-accent` and `--c-radius-md` are
referenced but never defined; that is the same class of silent failure, one
level down.

**Dependencies**: None. It can run at any point, and is most useful before T045.

## Objective

A test that fails when a component references a CSS-module class that does not
exist in the file it imported.

## Step 1 — Collect the references

New spec `frontend/src/test/cssModuleReferences.test.js`, run by the existing
Vitest setup.

For every `.jsx` file under `src`:

1. find imports of `*.module.css` and their local binding
   (`import shared from '../styles/shared.module.css'` → `shared`, and the very
   common `import s from './Foo.module.css'` → `s`);
2. find every `binding.identifier` usage in that file;
3. resolve the stylesheet path relative to the importing file.

Regex is adequate here — the import forms in this codebase are uniform — but
handle the two real shapes: `s.foo` and `cx(s.foo, cond && s.bar)`. Both are
plain member access, so one pattern covers them.

## Step 2 — Collect the definitions

Parse each `.module.css` for defined class names: every `.identifier` in a
selector, including those inside attribute-scoped rules such as
`[data-with-pills] .cardLotRow`. Follow `composes: x from './other.module.css'`
if any exist, so a composed class is not reported missing.

## Step 3 — Assert

Fail with a readable message naming the file, the binding, the class and the
stylesheet, e.g.:

```
StockCard.jsx references `shared.cardLotWrapper`, missing from styles/shared.module.css
```

A list of every violation in one failure beats failing on the first — during
T045 the useful output is all twelve at once.

## Step 4 — Handle dynamic access honestly

Computed access (`s[variant]`, `s[`btn${Size}`]`) cannot be checked statically.
Skip it and **count** it, and have the test print the count. Silently ignoring
it would make the guard look stronger than it is; if the number ever grows a
lot, that is a signal in itself.

## Step 5 — Do not check the reverse

Unused CSS classes are a different concern with different tradeoffs (shared
primitives are legitimately used from many places, and some classes exist for
e2e or for states hard to reach in jsdom). This test checks one direction:
referenced-but-missing. Say so in a comment so nobody "completes" it later.

## DoD — Definition of Done

1. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/test/cssModuleReferences.test.js` passes on the current tree.
2. If it does **not** pass on first run, the broken references it found are fixed in this task and listed in the execution evidence — that is the guard doing its job on day one.
3. The test fails as expected when a reference is deliberately broken: temporarily rename a class in a module file, run, see it reported, revert.
4. The failure message names file, binding, class and stylesheet.
5. The number of skipped dynamic accesses is printed on every run.
6. It covers every `.jsx` under `src` (asserted: the number of scanned files matches `find frontend/src -name "*.jsx" | wc -l`).
7. Full suite passes; ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Guard passes today | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/test/cssModuleReferences.test.js 2>&1` | `guard_pass.txt` | Green, scanned-file count printed |
| 2 | Guard catches a break | Rename one class, run, revert | `guard_catches.txt` | Failure names file, binding, class, stylesheet |
| 3 | Coverage of the scan | `find frontend/src -name "*.jsx" | wc -l 2>&1` | `file_count.txt` | Matches the number the test reports |
| 4 | Dynamic accesses counted | Output of run 1 | `dynamic_count.txt` | Count printed, not hidden |
| 5 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 6 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/test/cssModuleReferences.test.js` | CREATE |
| Any file with a broken reference found on the first run | MODIFY |

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:

- `frontend/src/test/cssModuleReferences.test.js` — CREATED. The guard.
- `frontend/src/components/AlertBanner.jsx` — MODIFIED. Removed a dead `s.clickable` reference the guard found (see below).
- `frontend/src/pages/HistoryPage.jsx` — MODIFIED. Renamed a parameter that shadowed the stylesheet binding.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Guard passes | `evidence/T044/guard_pass.txt` | PASS — 2 tests green; prints `132 .jsx scanned · 906 references checked · 3 dynamic accesses skipped` |
| 2 | Guard catches a deliberate break | `evidence/T044/guard_catches.txt` | PASS — `.groupSerial` renamed in `LotConsumeModal.module.css` → reported twice (once per render branch), then reverted |
| 3 | Scan covers every `.jsx` | `evidence/T044/file_count.txt` | PASS — `find` reports 132, the test reports 132, and the test itself cross-checks against `fs.globSync` |
| 4 | Dynamic accesses counted | `evidence/T044/dynamic_count.txt` | PASS — 3, printed on every run, all three genuinely computed |
| 5 | Full suite | `evidence/T044/full_suite.txt` | PASS — 97 files, 1602 tests, 0 failures, 0 coverage-gate errors |
| 6 | Lint + Prettier | `evidence/T044/lint.txt` | PASS — ESLint empty/exit 0; "All matched files use Prettier code style!" |

The failure message names all four things DoD 4 asks for:

```
components/LotConsumeModal.jsx references `s.groupSerial`, missing from components/LotConsumeModal.module.css
```

### What the guard found on its first run (DoD 2)

It did **not** pass first time. Five violations, of two different kinds:

**1. A genuinely dead reference — `AlertBanner.jsx:7` referenced `s.clickable`, which is defined nowhere in the repo.** It has been resolving to `undefined` and being dropped by `cx` (which filters falsy values), so the class never reached the DOM. The fix is to delete the reference rather than add the class: the stylesheet already reaches the interactive case through the element selector `button.banner` (cursor, hover, active), so a modifier class would be a second way to say the same thing. The rendered `className` is unchanged — `onClick && undefined` was always filtered out — so this is a no-op at runtime and a removal of a misleading line in the source.

**2. Four apparent references in `HistoryPage.jsx` (`s.id` ×3, `s.name`)** that were not stylesheet references at all: the file imports the stylesheet as `s` and also used `s` as an arrow-function parameter for stock options, three lines from a real `s.filterLabel`. The parameter was renamed to `st`, matching what `InventoryPage` already calls the same thing. This is the one construct that would make a static check of this shape ambiguous, and the codebase had exactly one instance of it; the sibling line above it already used `(r)` for routines with no collision.

### Design decisions

**Regex over an AST.** `acorn` + `acorn-jsx` and `@babel/parser` are all present in `node_modules`, but only as transitive dependencies of Vite/ESLint. A guard whose whole purpose is to catch silent breakage should not itself rest on an undeclared package that a dependency bump could remove. The task sanctions regex, and the import shapes are uniform — 132 files use exactly two bindings, `s` (44) and `shared` (35).

Two precautions make the regex sound rather than merely convenient:

- Quoted strings are blanked **before** comments, so a `//` inside a string cannot be misread as a comment start — and so the import path `'../styles/shared.module.css'` cannot be read as a reference to `shared.module`. Template literals are deliberately left intact, because `` `${s.item} ${s.itemSelected}` `` is a real reference shape here.
- The reference pattern is anchored with `(?<![.\w$])` so `props.s.foo` is not read as a reference to the `s` binding.

**Only selector text is read from the stylesheets.** Everything between `{` and `}` is skipped, so a declaration value can never be mistaken for a class name. That is also why `composes:` needs no special handling, contrary to Step 2's contingency: the name a composing rule exports is its own selector, which is already collected. There is no `composes:` in the codebase today — the comment in the test records *why* none is needed, so nobody adds handling for it later thinking it was forgotten.

**The scanned-file count is cross-checked, not hardcoded.** DoD 6 asks that the scan provably covers every `.jsx`. Asserting a literal 132 would fail on the next component added, so the hand-rolled walker is compared against `fs.globSync` — two independent implementations agreeing, which stays true as the tree grows.

**The reverse direction is not checked**, per Step 5, and the test says so in a comment addressed to whoever is tempted to "complete" it.
