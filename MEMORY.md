# MEMORY — Nudge

Project knowledge that the code does not say by itself: traps, decisions, environment quirks and
recurring patterns. Conventions in the `memory-conventions` skill; read this file at the start of
every plan, run, QA, fix and audit. Task ids (T124…) are provenance: the task files in `docs/tasks/`
hold the detail, and like their evidence they are local (git-ignored), so a fresh clone does not have
them.

## Architecture decisions

- **Consumption order** (T124): `Stock.consumable_lots()` never returns an expired lot
  (`expiry_date <= today`), then orders by expiry ascending (nulls last), `lot_number`, `quantity`
  (the opened box first), `created_at`. Selecting an expired lot raises `LotExpired` → 422
  `lot_expired`. `requires_lot_selection` = `Stock.has_lot_choice()` (more than one consumable
  `(lot_number, expiry_date)` group). The frontend mirror is `consumptionOrder(lots, expiryToday())`
  in `utils/lotsForSelection.js`, used by the picker and the optimistic consume; the picker asks for
  the lot, never the box (T125) — **except** for a product with one unit per pack
  (`Stock.asks_for_serial`: kind `units`, `default_lot_quantity == 1`, e.g. sensors; T258–T261):
  there the box is the unit, `has_lot_choice` keys on the serial too, and the picker asks the lot,
  then the serial (`asksForSerial`, `packs`/`bulk` in `lotsForSelection`). An empty units per pack
  never qualifies; bottles never do.
- **Container stocks** (`docs/plans/container-stocks.md`, T234–T242): `Stock.kind` `units` /
  `container` (locked once `has_history()`). Opening a bottle is a one-unit `StockConsumption`
  (consumption order, Undo for free) that creates an `OpenContainer`; its level is 0 Reserve … 4
  Full, set by the user only (never counted). Each change writes a `LevelReading`
  (`remaining_quarters` = sealed × 4 + levels, Reserve ½); the estimate is the sum of the drops over
  the 60-day window, ≥ 2 readings ≥ 2 days apart. A routine on a bottle never consumes and is never
  refused (`log`, `routineLotDecision`, `RoutineCard`). The CIMA suggestion
  (`container_offer_pending`) comes from the form (`Medicine.form_simplified`) and section 6.3
  (`parse_use_within`), raised by the backend, cleared only by the owner's answer.
- **Lot selection on routines**: confirming a routine that consumes lot-numbered stock opens
  `LotConsumeModal` (the lot; then the serial for a single-unit product, see above). Backend: the
  lots go on the log's consumption (`StockConsumption.consumed_lots`), `requires_lot_selection` on
  `Routine`.
- **Every use of a product is a `StockConsumption`** (2026-12-07, plan `stock-page-redesign`; prod
  bug: routine uses never reached the product's history). A routine log creates one linked to its
  entry (`routine_entry`, 1:1, CASCADE; 0 units for a bottle dose); it is undone only from the
  routine (the consumptions API answers 409 `routine_consumption`). History «All» asks
  `direct=true`, so a routine use shows once; the depletion estimate counts direct consumptions only
  (the routine's rate covers its uses). The product page has no recent-consumption list: its History
  button is the product's consumptions.
- **Stock mutations always run inside `transaction.atomic()`**.
- **Due / overdue by the clock** (2026-12-18, `fix/dashboard-status-from-clock`): the dashboard
  sections, the status colours, the nav badge and the detail page compute `is_due` / `is_overdue`
  with `routineStatus` (`utils/time.js`, the server's rule in the owner's `user_timezone`) every
  minute (`useNow`). The server's flags and its `due` / `upcoming` split are frozen at fetch time, so
  a cached response (offline) kept an overdue routine green under Upcoming. Optimistic updates and
  rollbacks must therefore keep `next_due_at` right: the flags alone no longer move a card.
- **TanStack Query is online only while the server answers** (#244, plan
  `server-down-keeps-local-changes`, T262–T266): `offline/reachability.js` drives `onlineManager`
  (the browser's events no longer do) and starts offline until a live answer. With the network up
  and the server down, a refetch got the service worker's copy, which overwrote the queued changes.
  A query that already has data waits (`online`); one with no data still fetches (`always`) and may
  take the copy: `NudgeQueryClient.defaultQueryOptions` decides it per render, unless the query sets
  `networkMode` itself. `['me']` is always `always` (boot). `offlineFirst` was rejected: its paused
  retries hang the boot. A screen with nothing saved shows `OfflineLockedPlaceholder` (after the
  retries). Optimistic routine logs patch `['dashboard']`, `['routine', id]` and `['routines']`, and
  predict the next due date by the interval phase (`intervalHoursAfterLog`, `entry_count`).
  A write queued for any `OfflineError` sets reachability false at once (#254): one 502 is below
  `SERVER_ERROR_THRESHOLD`, so the caller's invalidations would refetch the copy from before it.
  **Only completing a routine and consuming stock queue offline** (#258, the user's rule): creating,
  editing and deleting are `queueable: false`, with no rollback or `offline.label.*` (no shims for
  older versions: the user has none in use). Nothing queued sends `If-Unmodified-Since`; an online
  412 says "someone else changed this", reloads every query and the next save goes through. A
  bottle's level is the latest reading **by event time** (`level_set_at`, 409 `level_outdated`),
  and every client time is capped at the server's now (a fast device clock would block readings).
  A lot is added or deleted, never edited (PATCH 405).
- **Audience and accessibility** (UX audit, 2026-11-18): users are the account owner and family,
  older people included, and the general public; **WCAG 2.2 AA is mandatory**, 44–48 px targets a
  usability goal. Status colours are teal / amber / crimson: an equal-luminance red and amber
  collapse under deuteranopia.
- **Inventory** (T090–T098, reworked in T200–T206): one filtered list of compact `StockRow`s with
  client-side search and filter chips (the chosen filter and the scroll offset persist in
  `utils/inventoryPrefs.js`; the old per-group collapse is cleared by `clearLegacyInventoryPrefs`),
  swipe to consume, per-user pinned products (`UserStockPin`, no limit; the seed pins
  `SEED.pinnedForUser1`), several personal categories per product. Follow-up pending: remove
  `Stock.group` and the single-category API in a later release.
- **Dependency policy** (2026-11-04): latest within the current major; a major is a separate,
  deliberate task. Django stays on **5.2 LTS**. Dependabot is limited to stable minor and patch.
- **Python 3.14** (2026-12-10): the images, CI and ruff (`py314`, so `except A, B:` without
  parentheses, PEP 758) are on 3.14. 3.15 installed and passed the suite then, but Django 5.2 LTS
  stops at 3.14: move to 3.15 together with the next Django LTS (6.2), not before.
- **Image pins**: Postgres `17-alpine`, Redis `8-alpine` (floating tag: `docker pull` it, the cached
  tag goes stale). Changing the Postgres major in dev needs
  `docker volume rm nudge-dev_postgres_data`, then `up -d --build` + migrate + seed; production has
  `scripts/upgrade-postgres.sh` and `docs/upgrade.md`.
- **redis-py 8.2** (T217): RESP3 is negotiated; its 5 s socket-timeout default does not reach Celery,
  because kombu passes `socket_timeout=None` explicitly. Check the live pool, not the docs, if kombu
  changes.

## Gotchas

### Backend

- **`backend` alone gets `OIDC_*` in the dev stack**: they are blanked for celery and beat, which would
  otherwise read the real ones from `.env` and refuse to start without `NUDGE_SITE_URL` (T284).
- **Splitting the suite over processes hides leaks between tests** (T286): a test that changed `os.environ`
  passed split and failed in CI's single process. Run it once in one process before a PR.
- **WARNING logs are disabled during tests** (`logging.disable(logging.WARNING)` in `settings.py` when
  `test` is in argv): `assertLogs(level="WARNING")` never captures. Only ERROR is assertable; assert a
  WARNING path by its outcome.
- **The dev `celery` container does not autoreload** (the backend does): after editing `tasks.py` or
  `services.py`, `restart celery` before any live check, or the worker runs stale code and a new task
  is silently missing (T115).
- **`regulatory/tests.py` has a module-level network guard** (`_network_guard` patches
  `aemps._session.get` to raise "A test reached the network"). A test class with
  `REGULATORY_FETCH_ENABLED=True` must patch every client call it triggers: the daily sync also
  fetches leaflets (T115).
- **Celery eager + `self.retry()`** runs the retries inline and re-raises `Retry` out of `apply()`.
  Test retrying tasks by patching `task.retry` (assert the countdown) and
  `task.apply(args, retries=MAX)` for the give-up branch (T110). `transaction.on_commit` needs
  `self.captureOnCommitCallbacks(execute=True)`.
- **Backend coverage = `coverage run manage.py test`**, as CI does (`fail_under = 95` in
  `pyproject.toml`). pytest is not installed; older task files (T09x) wrote
  `coverage run -m pytest`, which fails. The suite prints seed output after its summary: grep
  `^Ran |^OK|^FAILED` from the full output, never `tail`.
- **`manage.py test --parallel` hangs** on Python 3.14 (Django 5.2 does not set up its `forkserver`
  workers: "Apps aren't loaded yet", then it waits for ever). To split the suite, run separate
  `manage.py test <labels>` processes, each with its own database name in `DATABASE_URL`.
- **Never hardcode calendar dates for lot expiries in tests**: use `date.today() + timedelta(...)`.
  T124 found `StockConsumeLotsMethodTests` passing only because its "2026-06-01" lot had silently
  expired.
- **`QueryBudgetTests` asserts an exact query count per list endpoint.** A legitimate
  `prefetch_related` raises the constant by 1: update it *and* prove constancy with a
  `CaptureQueriesContext` test that adds rows; the constant alone cannot tell "one more prefetch"
  from an N+1.
- **DRF stringifies every value in a `ValidationError` detail** (`{"max": 4}` arrives as `"4"`,
  `code` wrapped in `ErrorDetail`). For a typed error body return a plain `Response(..., status=400)`.
  A nested `many=True` serializer reports item errors keyed by index
  (`{"lot_selections": {"0": {"quantity": [...]}}}`), not as a list.
- **List endpoints are paginated** (`PageNumberPagination`, `PAGE_SIZE=50`): backend tests read
  `res.data["results"]`; the frontend hides it with `data.results ?? data`.
- **A token for a deleted user** (an E2E reseed deletes the user a manual tester is logged in as)
  used to answer 500 from the idempotency middleware and from simplejwt's refresh serializer; both
  answer 401 since 2026-11-05, so the client goes to login. Don't run E2E or reseed while someone is
  testing by hand.
- **A national code does not mean a medicine** (guided stock creation, 2026-12): parapharmacy and
  biocides carry a CN, even under the `847000` NTIN prefix (Relec roll-on `8470002121256`, CN
  212125), that CIMA answers with 204. The lookup keeps the CN and falls through to Open Food Facts;
  `Stock.category` is the owner's choice, and the migration's "CN → medical" is only the starting guess.
- **GTINs are stored as 14 digits, Open Food Facts is asked with 13**: a scanned EAN-13 is padded
  with a leading zero (`gtinFromLinear`), and the client strips it again (`_code`). A 404 from Open
  Food Facts means "not in this database", not an error: Food, Beauty and Products are tried in turn.

### Frontend

- **Every CSS `animation` needs `animation: none` in a `@media (prefers-reduced-motion: reduce)`
  block of the same file, same selector** (`src/test/reducedMotion.test.js`, #168). The opt-in form
  (`no-preference`) that web guides suggest fails that check: follow the project's form.
- **Session since v2.10 (T081–T083)**: the access token lives only in the client's memory; the
  refresh token is the httpOnly `nudge_refresh` cookie. E2E specs get a token with `apiToken(page)` /
  `await window.e2eToken()` (`helpers/session.js`), never from storage. Every refresh token of a
  login carries a `sid`; logout revokes the session (`RevokedRefreshSession`) and a token rotated in
  the last 10 s is accepted once more in its own session (the reuse window). A sign-out sticks
  through the `nudge_signed_out` mark until the server confirms.
- **React Query `staleTime` is 30 s**: `setQueryData` alone leaves a hand-patched entry as all the
  UI sees; invalidate as well (`['stock']` prefix-matches `['stock', id]`).
- **A hard reload restores the persisted cache as fresh**: within the persister's 1 s throttle,
  recent writes are lost. Fixed in the app (`refreshRestoredCache` in `query/queryClient.js`
  invalidates every restored query); if "a reload loses a write" comes back, check that hook is still
  wired before blaming the test. Never debug cache behaviour with `page.goto`: the app navigates
  client-side. A 412 in an E2E backend log with no GET of that resource since the last write is a
  helper reloading too early (T106).
- **`queryClient.clear()` / `removeQueries` strand mounted observers**: a later `setQueryData` on the
  same key creates a new query the observer never sees. Write the value the UI must see first, then
  clear (`AuthContext.logout`, T104).
- **The persister writes up to 1 s late, except after a mutation** (`persister` in
  `query/queryClient.js`, #212): changes are gathered for a second, but a settled mutation and the
  page being hidden or left write at once (`flushPersistedCache`). A test waiting for a snapshot
  written by anything else needs a timeout of 2× the interval (T104). The IndexedDB
  database is idb-keyval's `keyval-store`; `nudge-query-cache` is only the key inside it.
- **Saving a scroll offset on unmount records 0**: navigating away fires a reset-to-0 `scroll` after
  `location.pathname` changes but before teardown. Track the offset into a ref from a `scroll`
  listener, ignore events whose `window.location.pathname` differs from the one captured at mount
  (from `window.location`, not the router), and seed the ref from the restored value (T096).
- **`ResizeObserver` `contentRect` excludes padding**: for a sticky offset use
  `getBoundingClientRect().height`.
- **react-i18next 18: `i18n` from `useTranslation` is a new Proxy after every language change**
  (T219): never put it in hook deps; effects use `import i18n from 'i18next'`. To sweep a scene in
  en/es/gl on the dev server, `await import('/src/i18n/index.js')` in `page.evaluate` returns the
  app's own instance.
- **An update outside `act()` fails the test** (guard in `src/test/setup.js`). The setup also makes
  React Query notify synchronously. When it fires: await what the component does before the test
  ends — `waitFor` the final UI, `act()` around raw `focus()`/`blur()`/`dispatchEvent`,
  `flushQueueReads()` (`src/test/helpers.jsx`) for anything reading the offline queue — and never
  clear the queue in a file-level `afterEach` while a consumer is mounted.
- **Vitest 5.1** (T216): `clearMocks` is on by default. An overlay (`useOverlay`) released by an
  unmount pops history from a passive effect that can land after a DOM `waitFor` returns, failing
  the act guard on `MemoryRouter` only on a slow machine; wait for the router state (`OverlayDepth`
  probe in `PendingBadge.test.jsx`). Reproduce such races by making `globalThis.setImmediate`
  busy-wait 3 ms in a temp copy.
- **Unit tests asserting post-mutation UI need a stateful MSW handler**: `onSuccess` invalidates and
  the refetch replays a static handler's pre-mutation payload, silently undoing the optimistic state
  (flip a flag in the POST handler, as `DashboardPage.test.jsx` does).
- **`BarcodeScannerModal` tests share a module-level `cameraQueue`**: a test that leaves a
  `getUserMedia` promise pending wedges every later test in the file. Always settle a `deferred()`
  camera request before the test ends (T055).
- **Lot fixtures that reach the picker or the optimistic consume are filtered by today** (T125): use
  a fixed `TODAY` (`lotsForSelection(stock, TODAY)`), `vi.useFakeTimers({ toFake: ['Date'] })`, or
  far-future years (2099).
- **Coverage gates are not uniform**: statements/functions/lines 95, **branches 93**
  (`vitest.config.js`, re-baselined at the Vitest 2→4 upgrade). Read the `ERROR: Coverage for X`
  line, not the exit code. To find uncovered branches, run with `--coverage.reporter=json` and pair
  `d.b[id]` with `d.branchMap[id].locations[i]` in `coverage-final.json`. Fix your own files; check a
  branch is reachable before testing it (dead branches are deleted, not covered).
- **Codecov gates on patch coverage** (95 %): measure it before pushing. JSON coverage, rewrite
  `/app/src/...` keys to `frontend/src/...`, intersect with the changed lines of
  `git diff -U0 origin/main -- frontend/src` (untracked files count as fully new), skip CSS/JSON and
  test files. Backend equivalent: `coverage json`.
- **CSS Modules fail silently in two ways**: a missing class renders unstyled (caught by
  `src/test/cssModuleReferences.test.js`; a local binding shadowing the stylesheet import shows as a
  violation — rename the binding, don't weaken the guard), and two single-class selectors from
  different files are decided by bundle order (double the selector, `.iconDanger.iconDanger`, so
  specificity decides; T045).
- **Testing Library**: `renderWithProviders` always renders the toast region (`toBeEmptyDOMElement`
  fails); CSS module classes are non-scoped in tests (`toHaveClass('depletionWarning')` works);
  `vi.spyOn` returns an existing mock, so restore spies in `afterEach`; `setup.js` clears
  `localStorage` and `sessionStorage` between tests.
- **`eslint-plugin-react-hooks` ≥ 7.1 has `react-hooks/refs`**: never read or write `ref.current`
  during render.
- **npm `~X.Y` locks the minor** (`~5.62` = `>=5.62.0 <5.63.0`), the opposite of pip's `~=`: bumping
  a minor means editing the pin. `uuid` is gone: use `crypto.randomUUID()`.
- **Two coverage runs at once in the frontend container collide** (`ENOENT
  /app/coverage/.tmp/coverage-0.json` with every test green): give one its own dir,
  `--coverage.reportsDirectory=/tmp/coverage-<task>`.
- **Production CSP** (T055, `frontend/nginx-security-headers.conf`): no inline `<script>`, `<style>`
  or `style=""` markup (React style props are fine: they go through the CSSOM), images only `'self'`
  and `data:`, no third-party origins, wasm only through `'wasm-unsafe-eval'`. `vite preview` mirrors
  it; `e2e/tests/csp.spec.js` fails on any violation. After editing the include, restart
  `frontend-preview`. To test the real nginx, run `nginx:alpine` with `nginx.conf` and the include
  bind-mounted over `frontend/dist` on host port **5173** (it is in the dev `CSRF_TRUSTED_ORIGINS`;
  other ports 403 the admin specs); a file bind mount keeps the old inode after `sed -i`, so recreate
  the container.
- **Dark theme**: dark tokens live in two identical blocks of `index.css`; a new light `--c-*` token
  needs its dark value in both, or `src/test/darkTheme.test.js` fails (T147).
- **i18n keys** are flat objects with dotted keys (`"lot.modal.title"`), the same set in `en`, `es`
  and `gl` (633 each on 2026-11-28); parity is checked by comparing the key sets.
- **Run the E2E suite after any change to a form's or list's shape**, not only the unit suite:
  `e2e/tests/helpers/stocks.js` drives the stock form directly (T049).
- **Unit tests need `NudgeQueryClient`** for offline behaviour (T263): a plain `QueryClient` pauses
  a no-data query while `onlineManager` is offline. The shared helpers (`test/helpers.jsx`,
  `test/utils/renderWithProviders.jsx`) use it and `test/setup.js` sets online before each test;
  about 20 test files still build a plain client, fine while they stay online.

### E2E

- **The fake NAS** (`dev/oidc_provider/`, port 19000, T282/T287) copies Synology: `sub` is whatever username is
  typed, no `email_verified`, `form_post` refused. It redirects only to port 15173, so the preview project can
  check the way there but not the way back. `POST /control {"down": true}` stops it **for everyone**: set it
  back. The seed leaves accounts in every state (nerea waits and is linked to it).
- **What the fake NAS does not copy**: the real SSO Server (seen 2026-12-27) answers `400 server_error` to the code when
  the SHA-256 of the PKCE verifier has a zero byte, one trip in eight. `oidc_core` never uses such a verifier; only its
  unit test guards it. DSM's form also rejects `http://localhost` as a redirect URI: try the real one over HTTPS.
- **Specs that change accounts or the access table call `resetSeed` before and after** (T298): it also puts the
  administrator back with the password of `.env`. `asAdmin` (`helpers/accounts.js`) calls the API in a
  session of its own.
- **`npm run build` in the `frontend` container breaks the preview** (T298): both mount the same `dist`, and
  that build lacks `VITE_E2E_MODE`, so specs that use the reachability hooks wait for the offline banner
  forever. Restart `frontend-preview` (it builds again) before an E2E run.
- **An a11y scene must not leave a timer running** (T278): the scenes share one seed per pass, and
  a bottle's gauge released on Empty finishes it 2 s later, changing what the next scenes read.
  `product__bottle-emptying` holds the needle with `page.mouse.down()` and lets go back on Reserve in
  its cleanup.
- **Server down, network up** (#244, T266): `serverDown` / `serverUp` (`helpers/offline.js`) refuse
  the absolute `/api/` URLs, so the service worker answers from its cache and `navigator.onLine`
  stays true; `goOffline` (`setOffline`) is the other case and cannot reproduce #244. Wait for
  `networkidle` before the cut: a request already on its way lands live and flips reachability back.
  `serverGatewayDown` / `serverBack` answer 502 and leave reachability alone: the app finds out from
  the next request, as behind nginx (#254).
  Before a reload, wait for the persisted snapshot (`persistedUpcoming` in
  `offline-server-down.spec.js`): the write after the log starts at once but is asynchronous.
- **Seeded medicines and their folds** (T247): `fastInsulin` has an active supply problem and the
  first-link name offer pending (a spec that opens it must answer it and reseed); `hidroferol` and
  `ibuprofen` have safety notices (their notices fold opens); `emadine` has no warning, only the
  leaflet: the case for "every fold folded".
- **Build** `docker build -f e2e/Dockerfile -t nudge-e2e ./e2e`; run with `--network host`. Two
  projects: `chromium-dev` → 15173, `chromium-preview` → 14173 (needs
  `--profile preview up -d frontend-preview`). **`BASE_URL` overrides both projects**: for a full run
  leave it unset, or the preview specs hit the dev server and `csp.spec` fails. The preview builds
  only when it starts: `make test-e2e` recreates it so it serves the working tree.
- **`e2e/.dockerignore` must exclude `node_modules`**, or `COPY . .` overwrites the image's
  Playwright. `@playwright/test` must match the `mcr.microsoft.com/playwright:v<X>-jammy` base tag
  (1.66.1 on 2026-12-24). The image copies `tests/`: mount `-v "$PWD/e2e/tests":/e2e/tests` to run
  current edits without rebuilding.
- **A backend file edit during an E2E run fails it**: Django's dev server autoreloads and drops
  requests for ~30 s. Before calling a spec flaky, compare `grep -c "changed, reloading"` in the
  backend log before and after the run. Never overlap E2E runs: they share the seeded DB.
- **`npm run build` in the dev frontend container overwrites the preview's bundle** (both bind-mount
  `frontend/`), without `VITE_E2E_MODE=true`: restart `frontend-preview` before a full suite. Before
  trusting a preview run, check the served bundle (grep `/assets/index-*.js` for a test id the change
  introduced).
- **Ad-hoc browser scripts**: a plain `import { chromium } from '@playwright/test'` script mounted as
  a single file into `/e2e` (`-v script.mjs:/e2e/x.mjs`), never under `/work` (ESM resolves packages
  from the script's folder). A throwaway spec mounted inside `tests/` leaves an empty root-owned file
  on the host: delete it before committing. Files written to a mounted dir are root-owned; fix a
  root-owned subdir with `docker run --rm -v dir:/s alpine chown -R "$(id -u):$(id -g)" /s`.
- **Seed users and language**: login is email-based (`loginAs(page, email, password)`: Email → Continue →
  Password → Sign in); the profile language applies from sign-in (T148), so María (`es`) and Laura
  (`gl`) sessions are never in English. Navigate with `helpers/navigation.js` (`navLink`,
  `row-open-detail`), never by an English label. `enterEditMode(page)` enters «Edit» mode (T153);
  `chooseFromMoreMenu(page, testId)` opens the «More» menu (T152).
- **Assert through names, not markup**: `filter({ hasText })`, test ids, ARIA roles. The stock row
  has four invisible contracts — `data-testid="product-card"`, the «Open details» button,
  the «Consume 1 unit» label, and the name preceding the quantity (`readNumericValue` takes the first
  number). Locate rows by `product-card` and take `.first()` when several can match.
- **Every "flaky" spec so far had a real cause**: unstable locators re-evaluated after a refetch,
  assertions on an intermediate render (two queries landing at different times: wait for the final
  state, not the first render), test logic, `count()`/`all()` not
  auto-waiting, and the `unshare.spec` helper deleting a non-existent IndexedDB database. Fix with
  deterministic waits, never bigger timeouts.
- **`aria-disabled="true"` is not actionable for Playwright**: assert the state and `title`, then
  `click({ force: true })` if the handler is what is under test.
- **Routine completion waits for the card's exit animation** (~320 ms): the log POST fires after
  the click, so a spec that clicks the check and then reloads must wait for the POST response.
  `offline-mutations` asserts the card leaves Today within 500 ms. `e2e/screenshots.js` also locates
  routine cards (touch contexts: reach the ✓ with `focus()` + Enter).
- **Regulatory E2E must not touch the live CIMA**: CI sets `REGULATORY_FETCH_ENABLED=false`, the dev
  `.env` may not; link to a CN the seed already fetched (`SEED.regulatory.*.cn`). The API wants
  `If-Unmodified-Since` as `new Date(iso).toUTCString()`, not ISO (T114).
- **Forcing a queue `error`** (T155): `setReachable(false)` alone still reaches the server; abort the
  route first, wait for `pending-badge`, swap to a 400, `setReachable(true)` and dispatch `online`.
- **Accessibility gate** (T138, `e2e/tests/a11y-<pass>.spec.js` over `a11y/pass.js`): axe over the audit
  scenes × Pixel 7, 1280 px and Pixel 7 dark, one file per pass so CI runs each on its own runner;
  fails on serious/critical; each pass reseeds in `afterAll`. A scene must assert it
  reached its state before axe runs; each scene is analysed from `scrollTo(0,0)` (controls straddling
  the sticky header or the fixed bar are reported otherwise).
- **axe `target-size`** (T141): `pointer-events: none` does not exempt a focusable widget; a target
  fully covered by another element passes.
- **The fake camera** lives in `e2e/fakeCamera.js`, shared with `e2e/screenshots.js`; Playwright
  accepts `launchOptions` only file-wide (`test.use`), not per `describe`.
- **Time of day**: CI runs the full suite at any hour, so a spec that depends on "today" or "in 2 h"
  fails at night unless it seeds relative to the user's time zone (the seed users are on
  `Europe/Madrid`).
- **Ad-hoc scripts in Spanish or Galician**: the seed gives the main user `language: "en"` and the
  profile language applies from sign-in, so `PATCH /api/auth/me/ {language}` and set `i18nextLng`
  (reseed afterwards).
- **Push notifications from a script**: with full Chromium, drive the real Service Worker through
  `context.serviceWorkers()[0].evaluate`: dispatch `new PushEvent('push', {data})`, read
  `registration.getNotifications()`, dispatch `notificationclick` (T119).
- **Contacts and sharing are keyed by email** (T197): add by email (`add-contact-email`); rows show
  the full name, never the username.
- **Full "×3" runs**: mount `test-results` and pass `--trace=retain-on-failure`, or a rare failure
  leaves nothing to diagnose. Notifications in ad-hoc scripts need `chromium.launch({ channel:
  'chromium' })` (the headless shell reports `denied`).
- **Screenshots** (`make screenshots`): most PNGs differ byte-wise even without a UI change (relative
  times in the seed); diff the md5s and review what really changed. A feature that only renders with
  data is absent unless the seed creates it.

- **The stock viewset prefetches the unfinished bottles into `_unfinished_containers`**
  (`to_attr`), so `stock.open_containers` keeps meaning every bottle. Read open bottles through
  `unfinished_containers(stock)` / `Stock.remaining_quarters()`, never `open_containers.all()` in a
  serializer. `Stock.record_level()` reads a fresh row: the viewset's instance has its lots
  prefetched before the change being recorded.
- **Product lookups in E2E**: CI runs with `REGULATORY_FETCH_ENABLED=false` and
  `PRODUCT_LOOKUP_ENABLED=false`; the dev stack has both on. A medical lookup on a seeded CN is the
  same in both (a stored presentation is not fetched again). A code no source knows is "not found"
  locally and "unavailable" in CI: assert what both share (a note, an empty name), never one of them.
  The lookup proposes the medicine's official name, the one the official-name offer writes, so a
  stock made from a scan is not asked again (it proposed the pack name until the v2.13.0 phone pass).
- **One fake camera per spec file**: `launchOptions` cannot be set in a `describe` (it forces a new
  worker), so each scanned code has its own spec (`stock-guided-creation*.spec.js`).
  `buildFakeCameraVideo({ bcid: 'ean13', text })` draws a barcode instead of the demo DataMatrix.

### Docker and git

- **Always `--env-file .env`** with the dev compose: without it `POSTGRES_PASSWORD` is blank.
- **When the backend container is not running** (port conflict), use `docker compose run --rm
  backend`, not `exec`.
- **Throwaway Python** for analysis scripts: `docker run --rm --entrypoint python -v <dir>:/x
  nudge-dev-backend /x/script.py`; without `--entrypoint` the image waits for the DB and hangs (T137).
- **The dev frontend image is `dev/Dockerfile.frontend`**, not `frontend/Dockerfile` (the production
  multi-stage build).
- **Two `node_modules` volumes**: `nudge-dev_frontend_node_modules` (dev) and
  `nudge-dev_frontend_preview_node_modules` (preview). A stale preview volume fails as a Rolldown
  resolve error on `frontend-preview` only: `rm -sf frontend-preview`, remove the volume,
  `up -d --build`. An `npm ci` inside the running `frontend` container leaves the dev Vite serving
  blank pages (`does not provide an export named …`) until `restart frontend`. Regenerate the lockfile from scratch when bumping majors
  (`docker run --rm -v "$PWD/frontend":/app -w /app node:24-alpine sh -c 'rm -f package-lock.json && npm install'`).
- **`git stash -u` half-fails here**: Docker leaves root-owned untracked dirs, the stash is created
  but the cleanup stops halfway. To carry uncommitted work onto a new branch, `git switch -c <branch>
  origin/main` when the tree equals `origin/main` (true after a squash merge).
- **Local production compose** (`docker-compose.yml` as a throwaway project): `postgres_data` is a
  bind mount of `DATA_PATH` (default `./data`), so export `DATA_PATH` to a scratch dir or it leaves
  a database in the repo. Admin static is under
  `/django-static/`. Celery concurrency is capped (`CELERY_CONCURRENCY`, default 2) and the frontend
  healthcheck uses `127.0.0.1` since #152.
- **Testing `src/i18n/index.js`** (#176): `vi.resetModules()` re-runs the module but not `i18next`
  (an external dependency), so it re-inits the instance `test/setup.js` started with `lng: 'en'` and
  the detector is never asked. Drop `i18next.options.lng` before the import (`htmlLang.test.js`).
- **Gunicorn settings go in `backend/gunicorn.conf.py`**, not in a compose `command:`: gunicorn loads it
  from `/app` on its own, so an option there reaches installations whose compose file sets its own
  command. It disables the gunicornc control socket (gunicorn ≥25.1), which fails on `HOME=/nonexistent`
  in the read-only container.

## Environment

- **Dev URLs** (host ports): app http://localhost:15173, preview :14173, API
  http://localhost:**18000**/api/ (8000 is the internal port), Django Admin from the app's Admin button
  (it has no sign-in of its own), Mailpit
  http://localhost:18025 (SMTP 11025). Mailpit starts with a plain `up -d` (no profile; `celery`
  depends on it) and catches every dev email, OTP codes included.
- **Seed accounts** (`manage.py seed`): `ADMIN_EMAIL` / `ADMIN_PASSWORD`, already set up,
  `cibran@nudge.test`, `maria@nudge.test`, `laura@nudge.test` / `change-me`
  (`DEMO_USERS_PASSWORD`). Demo users have `auth_method="password"`. `manage.py test` exercises the
  seed, so re-run the backend suite after touching it.
- **Opening the dev stack from a LAN address** (a phone): it works because `settings.py` sets
  `ALLOWED_HOSTS = ["*"]` whenever `DEBUG` is on; the fixed `DJANGO_ALLOWED_HOSTS` list in the dev
  compose does not apply in that branch (Vite proxies `/api` without `changeOrigin`, so Django sees
  the LAN host). Nothing listens on port 80. Plain HTTP on an IP is not a secure context:
  no camera (the scanner button does not render) and no PWA install — test those on `localhost`
  (e.g. through `adb reverse`) or over HTTPS.
- **Real-phone QA**: `adb reverse tcp:15173 tcp:15173` (and 18000) + `adb forward tcp:9222
  localabstract:chrome_devtools_remote`, then `chromium.connectOverCDP('http://localhost:9222')` from
  the `nudge-e2e` container. Playwright locators hang on the remote Chrome: use `page.evaluate`, and
  real Android input (`adb shell input tap/swipe/text`, `input motionevent`). Pick the tab whose
  `requestAnimationFrame` fires. Offline: airplane mode does nothing (the server comes over USB); use
  the app's `__NUDGE_REACHABILITY_SET__`. Unregister the dev Service Worker first: `dev-sw.js` can
  serve a stale precached `index.html` (T149). For touch gestures in emulation, a CDP
  `Input.dispatchTouchEvent` script with `devices['Pixel 7']`; JS-dispatched PointerEvents make
  `setPointerCapture` throw. **Drags on the real phone** (e.g. the bottle dial): `input motionevent`
  drops most moves (1 pointermove out of 18) and `sendevent` is blocked by SELinux; send
  `Input.dispatchTouchEvent` over the phone tab's CDP socket instead. After rebuilding the preview the
  phone keeps the old bundle (new SW waiting): unregister the SW and clear caches before checking.

## Recurring patterns

- **Modals go through `ModalFrame`**; follow the `ConfirmModal` pattern.
- **Phone-only checks** are appended to `docs/tasks/PHONE_QA_PENDING.md` per task and run in one
  session when the phone is connected; captures go to `docs/tasks/evidence/<task>/phone/`.
- **Stacked PRs**: CI runs only on PRs to `main`; when a parent is squash-merged, retarget the child
  and check `baseRefName` (see `git-conventions`).
- **Evidence directories are never deleted** before a re-run: earlier verdicts cite their files
  (T100 QA lost three). Overwrite file by file with `tee`.
- **`frontend-patterns` and `docs/tasks/evidence/T150/`, `T158/`** hold the probes for tap zones
  (`hit.js`, `hitprobe.spec.js`) and the 320 px Extra large sweep (`run.sh`, which reseeds); on touch
  emulation compare widths against `documentElement.clientWidth`, not `innerWidth`.
- **The 320 px sweep (`T158/run.sh`) deletes its own probe files and skips `<nav>`**: run it from a
  copy in the new task's evidence folder (`E=` pointing there), and judge the bottom bar on the
  contact sheets or with `e2e/tests/bottomnav-visual.spec.js`, not by its "0 issues" (T230).
- **`docs/tasks/` was tracked until #157**: checking out an older branch and then `main` deletes the
  local task files. Restore them with `git archive f9b6dc4 docs/tasks | tar -x --skip-old-files`
  (T229 lost and recovered them this way).

## Current context
- **One sign-in method per account** (`docs/plans/sign-in-and-accounts.md`, T289–T299, branch
  `feat/nas-login-oidc`, PR #287, a draft). It replaces `nas-login-oidc.md` (T280–T288). Existing accounts keep
  their method; the person moves to SSO by pressing its button and proving the account with its password or a PIN
  (decided 2026-12-27; the emails must match). For v2.15.0: `ALLOW_SELF_SIGNUP` is no longer read. Phone checks in `docs/tasks/PHONE_QA_PENDING.md`. Later, its own plan: `oidc_core` as a package
  shared with the FastAPI template.
- **Master plan `docs/plans/template-alignment-and-release.md`** (2026-11-28): phases 1–3 merged
  (#155, #162, #174; the differences inventory is `docs/design/template-differences.md`, issues
  #163–#173, the 6 bugs fixed in #177). Phase 4a (idempotency reserve-first) merged in #178; phase 4b
  (refresh token in an httpOnly cookie, T081–T083) in #180. Phone pass and its fixes (#186–#193),
  release docs (#195): **v2.10.0 released 2026-12-06**. The plan is complete.
- **Container stocks** (`docs/plans/container-stocks.md`, T234–T242, #203): bottles with a
  fuel-gauge dial, checked on the real phone 2026-12-07. Shipped in **v2.11.0** with fixes #206–#210
  and the E2E split over five CI runners (#211).
- **UX roadmap** (`docs/plans/ux-audit-roadmap.md`): phases 1–3 done (T144–T158, T207–T214); phase 4
  next. The audit report is `docs/plans/frontend-ux-audit-report.md`; its captures and tools
  (`docs/plans/frontend-ux-audit/`, local only) include `tools/palette.mjs`, which re-checks a palette
  against the role pairs and the real CSS colour pairs.
- **Technical-review remediation**: waves A, B, C and I shipped; the rest (T059, T063, T066–T077,
  T084, plus the two in the master plan) is pending in `docs/tasks/INDEX.md`.
- **Guided stock creation** (`docs/plans/guided-stock-creation.md`, T250–T257, branch
  `feat/guided-stock-creation`): medical or other first, scan the pack, CIMA or Open Food Facts
  propose the rest; scan button on edit with a review dialog. Real-phone scans pending
  (`docs/tasks/PHONE_QA_PENDING.md`).
- **Dependency majors** (`docs/plans/major-dependency-upgrades.md`): T215–T219 done; T220
  (vite-plugin-pwa 2) and T221 (TypeScript 7 on the site) pending.
- **Server down keeps local changes** (`docs/plans/server-down-keeps-local-changes.md`, T262–T266,
  branch `feat/server-down-keeps-local-changes`): closes #244, #241, #242. Real-phone check pending
  (`docs/tasks/PHONE_QA_PENDING.md`). Follow-up #245 fixed with #212 (the cache saved after a
  mutation).
