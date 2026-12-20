#!/usr/bin/env node
/*
 * Regenerate docs/screenshots/*.png for the README and the landing.
 *
 * Seventeen scenes captured in a single run from the unified seed
 * fixture (`manage.py seed` — cibran + maria + laura, 15 stocks,
 * 11 routines). Seeding is the Makefile target's
 * responsibility — this script only logs in and captures.
 *
 * Env:
 *   BASE_URL              Frontend dev server (default http://localhost:5173)
 *   DEMO_USERNAME         Primary capture subject (default cibran)
 *   DEMO_USER2_USERNAME   Shared-dashboard subject (default maria)
 *   DEMO_PASSWORD         Required. Fails fast if missing.
 *
 * Scenes: login, dashboard, dashboard-sharing, routine-detail,
 * new-routine, inventory, stock-detail, bottles, history, settings,
 * shared-dashboard, offline-banner, conflict-modal, lot-selection,
 * scan-lot, new-stock-lookup, pending-actions.
 *
 * Every scene but `pending-actions` runs on a set-up device (`setUpDevice`):
 * installed, notifications on, so the «pending actions» notice stays away.
 *
 * The scan-lot scene needs a camera, which a headless container does not
 * have: it renders the demo GS1 DataMatrix, encodes it as a Y4M clip and
 * feeds it to Chromium as a fake capture device. Requires ffmpeg on PATH
 * (the Playwright base image ships one).
 *
 * The offline-banner and conflict-modal scenes depend on the dev-only
 * reachability hooks (`__NUDGE_REACHABILITY_*`) compiled into the
 * bundle via `import.meta.env.DEV || VITE_E2E_MODE === 'true'`. Must
 * run against the dev server (or a preview build with the flag), not
 * a production bundle.
 */

import { chromium } from '@playwright/test'
import { buildFakeCameraVideo, fakeCameraArgs } from './fakeCamera.js'
import { queueLegacyRoutineRename } from './tests/helpers/offline.js'
import { mkdir } from 'fs/promises'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const OUT = join(__dirname, '..', 'docs', 'screenshots')

const BASE = (process.env.BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '')
const USER = process.env.DEMO_USERNAME ?? 'cibran'
const USER2 = process.env.DEMO_USER2_USERNAME ?? 'maria'
// Login is email-based (T193+). Demo users' emails follow `<username>@nudge.test`.
const USER_EMAIL = process.env.DEMO_EMAIL ?? `${USER}@nudge.test`
const USER2_EMAIL = process.env.DEMO_USER2_EMAIL ?? `${USER2}@nudge.test`
const PASS = process.env.DEMO_PASSWORD ?? ''


/* -- helpers ------------------------------------------------- */

// The app keeps its access token in memory (v2.10): take one the way it does,
// from the httpOnly refresh cookie the browser context shares with
// `page.request`, as the E2E helpers do (`apiToken`).
async function api(page, method, path, body) {
  const refresh = await page.request.post(`${BASE}/api/auth/refresh/`, { data: {} })
  if (!refresh.ok()) throw new Error(`refresh -> ${refresh.status()}`)
  const { access } = await refresh.json()
  const res = await page.request.fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${access}` },
    data: body,
  })
  if (!res.ok()) throw new Error(`${method} ${path} -> ${res.status()}: ${await res.text()}`)
  if (res.status() === 204) return null
  return res.json()
}

// The scanner scene does not use this helper: it holds the decoder's wasm
// request open on purpose, so `networkidle` would never arrive. It settles and
// shoots inline instead.
async function screenshot(page, name) {
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, `${name}.png`) })
  console.log(`  ${name}.png`)
}

async function login(page, email, password) {
  await page.goto(`${BASE}/login`)
  // A context that already holds the session is sent from /login to the
  // dashboard (#192): there is no form to fill.
  // The form shows for a moment while the session is restored: decide once the
  // page has settled.
  await page.waitForLoadState('networkidle')
  if (!new URL(page.url()).pathname.startsWith('/login')) return
  await page.getByPlaceholder('Email').fill(email)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByPlaceholder('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL('**/')
}

function items(response) {
  return Array.isArray(response) ? response : response.results ?? []
}

/**
 * What a user sees once the app is set up: installed, notifications on. Without
 * it every capture would carry the «pending actions» notice, which only the
 * `pending-actions` scene shows, on purpose.
 */
async function setUpDevice(context) {
  await context.addInitScript(() => {
    const matchMedia = window.matchMedia.bind(window)
    window.matchMedia = (query) => {
      const list = matchMedia(query)
      if (query === '(display-mode: standalone)') Object.defineProperty(list, 'matches', { value: true })
      return list
    }
    if (typeof Notification !== 'undefined') Object.defineProperty(Notification, 'permission', { get: () => 'granted' })
    if (typeof PushManager !== 'undefined') {
      PushManager.prototype.getSubscription = async () => ({ endpoint: 'https://push.invalid/screenshots' })
    }
  })
}

/* -- main ---------------------------------------------------- */

async function main() {
  if (!PASS) {
    console.error('Set DEMO_PASSWORD (and optionally DEMO_USERNAME, DEMO_USER2_USERNAME, BASE_URL).')
    process.exit(1)
  }

  await mkdir(OUT, { recursive: true })

  // Built before launch on purpose: the fake-capture flag is a launch
  // argument, so the file has to exist by then.
  const fakeCameraVideo = await buildFakeCameraVideo()

  // The fake-UI flag grants the camera without a prompt; harmless for the
  // other scenes, nothing else in this script touches the camera.
  const browser = await chromium.launch({ args: fakeCameraArgs(fakeCameraVideo) })
  // locale: 'en-US' pins react-i18next's language-detector to English
  // regardless of the host / runner locale. hasTouch + isMobile (T108): the
  // captures are phone-sized, so the CSS must see a phone (hover: none,
  // pointer: coarse) — otherwise the routine cards render their mouse layout
  // (the 44 px coloured check strip) instead of the touch one (4 px grey).
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'en-US',
    hasTouch: true,
    isMobile: true,
  })
  await setUpDevice(context)
  const page = await context.newPage()

  try {
    console.log('Capturing screenshots...\n')

    // 1. Login page (unauthenticated).
    await page.goto(`${BASE}/login`)
    await screenshot(page, 'login')

    // 2. Log in as cibran.
    await login(page, USER_EMAIL, PASS)

    // 3. Dashboard.
    await page.goto(`${BASE}/`)
    await screenshot(page, 'dashboard')

    // Fetch routines + stocks once so downstream scenes can address
    // specific rows by name rather than relying on DOM order.
    const routines = items(await api(page, 'GET', '/api/routines/'))
    const stocks = items(await api(page, 'GET', '/api/stock/'))
    const vitaminD = routines.find((r) => r.name === 'Take Vitamin D')
    const brita = routines.find((r) => r.name === 'Change Brita filter')
    // The stock the serial story is told with: MET-A carries four scanned
    // packs, so its detail page shows the pack expander and its history shows a
    // consumed serial. Also the subject of the scanner scene.
    const metformin = stocks.find((s) => s.name === 'Metformin 850mg')
    if (!vitaminD || !brita || !metformin) {
      throw new Error(
        'Fixture missing "Take Vitamin D" routine, "Change Brita filter" routine or "Metformin 850mg" stock — is the unified seed seeded? (`manage.py seed`)',
      )
    }

    // 4. Sharing — ShareModal open on the Brita routine. The UX refresh
    //    moved sharing off the dashboard cards (now a read-only badge)
    //    and onto the routine form, so we open the modal from there.
    //    Keeping the filename `dashboard-sharing.png` to match the
    //    landing carousel (site/src/pages/index.astro).
    await page.goto(`${BASE}/routines/${brita.id}/edit`)
    await page.waitForLoadState('networkidle')
    await page.getByRole('button', { name: 'Share with…' }).click()
    await page.getByRole('dialog').waitFor({ state: 'visible' })
    await page.waitForTimeout(300)
    await screenshot(page, 'dashboard-sharing')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(200)

    // 5. Routine detail — Take Vitamin D (stock-linked, multi-lot).
    await page.goto(`${BASE}/routines/${vitaminD.id}`)
    await screenshot(page, 'routine-detail')

    // 6. New routine form.
    await page.goto(`${BASE}/routines/new`)
    await screenshot(page, 'new-routine')

    // 7. Inventory.
    await page.goto(`${BASE}/inventory`)
    // The default view is the pinned products (3 in the seed): the docs show
    // the whole inventory, with its categories.
    await page.locator('[data-testid="stock-filter-chip"][data-chip="all"]').click()
    await screenshot(page, 'inventory')

    // 8. Stock detail — Metformin: three lots in FEFO order, the pack expander
    //    on the serialised one, and a consumption row naming the serial that
    //    was used. Hidroferol was the previous subject and showed neither, which
    //    made this the one screen that never evidenced pack-level tracking.
    await page.goto(`${BASE}/inventory/${metformin.id}`)
    await page.waitForLoadState('networkidle')
    await screenshot(page, 'stock-detail')

    // 8b. Bottles — Emadine eye drops, tracked by bottle: two open bottles with
    //     their fuel-gauge dials, one on Reserve and due to be thrown away.
    const emadine = stocks.find((s) => s.name === 'Emadine eye drops')
    await page.goto(`${BASE}/inventory/${emadine.id}`)
    await page.getByRole('heading', { name: 'Open bottles' }).scrollIntoViewIfNeeded()
    await screenshot(page, 'bottles')

    // 9. History.
    await page.goto(`${BASE}/history`)
    await screenshot(page, 'history')

    // 10. Settings.
    await page.goto(`${BASE}/settings`)
    await screenshot(page, 'settings')

    // 11. Shared dashboard — login as maria in a FRESH context so she
    //     doesn't inherit cibran's persisted React Query cache from
    //     IndexedDB (gcTime: Infinity + shared context would replay
    //     cibran's routines/stock queries under maria's session).
    if (USER2) {
      const context2 = await browser.newContext({
        viewport: { width: 390, height: 844 },
        locale: 'en-US',
        hasTouch: true,
        isMobile: true,
      })
      await setUpDevice(context2)
      const page2 = await context2.newPage()
      await login(page2, USER2_EMAIL, PASS)
      // The seed gives maria a Spanish profile, applied from sign-in (T148);
      // the docs and the landing page are in English, so this capture is too.
      // `make screenshots` reseeds first, and every E2E run reseeds again.
      await api(page2, 'PATCH', '/api/auth/me/', { language: 'en' })
      await page2.goto(`${BASE}/`)
      await screenshot(page2, 'shared-dashboard')
      await context2.close()
    }

    // 12. Offline banner — force reachability=false, abort the
    //     mark-done call so useOfflineMutation enqueues, surface the
    //     pending badge. Target "Water cactus" (stock-less → no
    //     lot modal → the check fires useLogRoutine after the exit).
    await page.goto(`${BASE}/`)
    await page.waitForLoadState('networkidle')
    await page.evaluate(() => {
      if (typeof window.__NUDGE_REACHABILITY_SET__ !== 'function') {
        throw new Error('__NUDGE_REACHABILITY_SET__ missing — not running in dev / VITE_E2E_MODE build')
      }
      window.__NUDGE_REACHABILITY_LOCK__ = false
      window.__NUDGE_REACHABILITY_SET__(false)
      window.__NUDGE_REACHABILITY_LOCK__ = true
    })
    const markDoneRoute = (route) => route.abort('connectionrefused')
    await context.route('**/api/routines/*/log/', markDoneRoute)
    const cactusTitle = page.getByText('Water cactus', { exact: true }).first()
    await cactusTitle.waitFor({ state: 'visible', timeout: 10_000 })
    // The check on the card's action layer (T101), same action as a swipe.
    // On touch it sits behind the card's 4 px strip, so it is reached the way
    // a keyboard or screen reader does: focus (first stop of the card) + Enter.
    const cactusCard = page.getByTestId('routine-card').filter({ hasText: 'Water cactus' }).first()
    await cactusCard.getByRole('button', { name: 'Mark as done' }).focus()
    await page.keyboard.press('Enter')
    await page.waitForSelector('[data-testid="offline-banner"]', { state: 'visible' })
    await page.waitForSelector('[data-testid="pending-badge"]', { state: 'visible' })
    await screenshot(page, 'offline-banner')
    // Cleanup: unroute, unlock, clear queue.
    await context.unroute('**/api/routines/*/log/', markDoneRoute)
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.deleteDatabase('nudge-offline')
          req.onsuccess = req.onerror = req.onblocked = () => resolve()
        }),
    )
    await page.evaluate(() => {
      window.__NUDGE_REACHABILITY_LOCK__ = false
      window.__NUDGE_REACHABILITY_SET__(true)
    })

    // 13. Conflict modal — open 412-replay flow on Take Vitamin D.
    //     The modal only opens when a 412 arrives during a queue-driven
    //     replay (online 412 throws ConflictError and skips the queue).
    //     Fresh page so scene-12 IDB/reachability leftovers don't leak.
    await page.close()
    const pageC = await context.newPage()
    await login(pageC, USER_EMAIL, PASS)
    await pageC.goto(`${BASE}/routines/${vitaminD.id}`)
    await pageC.waitForLoadState('networkidle')
    const title = pageC.getByRole('heading', { name: 'Take Vitamin D' })
    await title.waitFor({ state: 'visible', timeout: 10_000 })
    // Shorten the reachability poll so sync recovery happens sub-second.
    await pageC.evaluate(() => {
      window.__NUDGE_REACHABILITY_POLL_MS__ = 500
    })
    await context.setOffline(true)
    await pageC.evaluate(() => {
      window.__NUDGE_REACHABILITY_LOCK__ = false
      window.__NUDGE_REACHABILITY_SET__(false)
      window.__NUDGE_REACHABILITY_LOCK__ = true
    })
    // Editing is online-only (#258): the conflict comes from a rename an older version queued.
    await queueLegacyRoutineRename(pageC, vitaminD.id, 'Take Vitamin D (edited)')
    // Arm the 412 mock BEFORE coming online — the sync worker retries
    // within `__NUDGE_REACHABILITY_POLL_MS__`.
    const conflictRoute = async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue()
      return route.fulfill({
        status: 412,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'conflict',
          current: {
            id: vitaminD.id,
            name: 'Take Vitamin D',
            updated_at: new Date().toISOString(),
          },
        }),
      })
    }
    await context.route(`**/api/routines/${vitaminD.id}/`, conflictRoute)
    await context.setOffline(false)
    await pageC.evaluate(() => {
      window.__NUDGE_REACHABILITY_LOCK__ = false
      window.__NUDGE_REACHABILITY_SET__(true)
    })
    await pageC.waitForSelector('[data-testid="conflict-modal"]', { state: 'visible' })
    await pageC.waitForTimeout(300)
    await screenshot(pageC, 'conflict-modal')
    // Cleanup.
    await pageC.getByRole('button', { name: /discard my changes/i }).click()
    await context.unroute(`**/api/routines/${vitaminD.id}/`, conflictRoute)
    await pageC.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.deleteDatabase('nudge-offline')
          req.onsuccess = req.onerror = req.onblocked = () => resolve()
        }),
    )
    await pageC.close()

    // 14. Lot-selection modal — Take Vitamin D has 2 lots, so clicking
    //     the check opens the LotSelectionModal (role="dialog" aria-modal).
    //     Fresh page so modal state is pristine.
    const pageL = await context.newPage()
    await login(pageL, USER_EMAIL, PASS)
    await pageL.goto(`${BASE}/`)
    await pageL.waitForLoadState('networkidle')
    const vitDTitle = pageL.getByText('Take Vitamin D', { exact: true }).first()
    await vitDTitle.waitFor({ state: 'visible', timeout: 10_000 })
    const vitDCard = pageL.getByTestId('routine-card').filter({ hasText: 'Take Vitamin D' }).first()
    // Touch layout: the check is behind the card (see the offline step).
    await vitDCard.getByRole('button', { name: 'Mark as done' }).focus()
    await pageL.keyboard.press('Enter')
    const modal = pageL.getByRole('dialog')
    await modal.waitFor({ state: 'visible', timeout: 5_000 })
    await pageL.waitForTimeout(300)
    await screenshot(pageL, 'lot-selection')

    // 15. Scanning — the scanner modal with the demo DataMatrix framed in the
    //     reticle, fed by the fake camera built above.
    //
    //     The decoder has to be kept from firing. A crisp valid code is read
    //     within a couple of frames, and a successful read closes the modal and
    //     hands the payload to the form — the viewfinder would never be on
    //     screen to photograph. So the decoder's WebAssembly binary (a
    //     same-origin Vite asset) is held open for the life of the scene: the
    //     camera still streams and the reticle still draws, but the scanner
    //     parks in `prepareZXingModule` waiting for the decoder to compile and
    //     never reaches its decode loop.
    //
    //     Holding it open rather than aborting is required: an aborted binary
    //     is a decoder that failed to load, and the modal swaps the viewfinder
    //     for its error panel.
    let releaseWasm
    const wasmHeld = new Promise((resolve) => {
      releaseWasm = resolve
    })
    const holdWasm = async (route) => {
      await wasmHeld
      await route.abort().catch(() => {})
    }
    await context.route('**/*.wasm', holdWasm)

    const pageS = await context.newPage()
    await login(pageS, USER_EMAIL, PASS)
    await pageS.goto(`${BASE}/inventory/${metformin.id}`)
    await pageS.waitForLoadState('networkidle')
    // "Automatic", one of the two ways into adding a lot, opens the camera
    // straight from the stock page — reach the scanner the way a user does.
    // It only renders once the browser lists a camera, which the fake capture
    // device provides.
    const scanButton = pageS.getByTestId('add-lot-scan')
    await scanButton.waitFor({ state: 'visible', timeout: 10_000 })
    await scanButton.click()

    // Both ways this scene can go wrong are silent — a decode that closed the
    // modal photographs the form behind it, and a decoder error photographs an
    // error panel. Neither throws on its own, so assert before shooting.
    const video = pageS.getByTestId('scan-video')
    await video.waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {
      throw new Error(
        'Scanner scene: the viewfinder never appeared. Either the camera did not start, or the decoder ' +
          'read the code and closed the modal — check that the `**/*.wasm` route is still holding.',
      )
    })
    if ((await pageS.getByTestId('scan-error').count()) > 0) {
      throw new Error('Scanner scene: the modal is showing its error panel instead of the viewfinder.')
    }
    await pageS
      .waitForFunction(
        () => {
          const el = document.querySelector('[data-testid="scan-video"]')
          return Boolean(el) && el.readyState >= 2 && el.videoWidth > 0 && !el.paused
        },
        undefined,
        { timeout: 15_000 },
      )
      .catch(() => {
        throw new Error('Scanner scene: the fake camera never produced a playing frame.')
      })

    // Settle, then check again *immediately* before shooting. The checks above
    // pass in the moment the modal opens, which is not enough: if the decoder
    // ever got through it would close the modal a few hundred ms later and the
    // shot would silently capture the form behind it. Re-asserting here is what
    // turns that into a failed run instead of a wrong image.
    await pageS.waitForTimeout(400)
    if (!(await video.isVisible())) {
      throw new Error('Scanner scene: the modal closed before the capture — the decoder was not held off.')
    }
    if ((await pageS.getByTestId('scan-error').count()) > 0) {
      throw new Error('Scanner scene: the modal fell into its error state before the capture.')
    }
    await pageS.screenshot({ path: join(OUT, 'scan-lot.png') })
    console.log('  scan-lot.png')

    releaseWasm()
    await pageS.close()
    await context.unroute('**/*.wasm', holdWasm)

    // 16. Guided creation, the form once the pack is scanned: a medicine's
    //     EAN-13 (Hidroferol, a seed stock with recorded CIMA data, so the
    //     proposal is the same with or without network). Launch flags are per
    //     browser, so this camera needs its own.
    const lookupCamera = await buildFakeCameraVideo({ bcid: 'ean13', text: '8470009345549' })
    const browserL = await chromium.launch({ args: fakeCameraArgs(lookupCamera) })
    try {
      const contextG = await browserL.newContext({
        viewport: { width: 390, height: 844 },
        locale: 'en-US',
        hasTouch: true,
        isMobile: true,
      })
      await setUpDevice(contextG)
      const pageF = await contextG.newPage()
      await login(pageF, USER_EMAIL, PASS)
      await pageF.goto(`${BASE}/inventory`)
      await pageF.getByRole('button', { name: '+ New' }).click()
      await pageF.getByTestId('stock-category-medical').click()
      await pageF.getByTestId('stock-pack-scan').click()
      await pageF.getByTestId('lookup-note').waitFor({ timeout: 20_000 })
      await screenshot(pageF, 'new-stock-lookup')
    } finally {
      await browserL.close()
    }

    // 17. The «pending actions» notice, on a device not set up yet: the app
    //     says what is missing for reminders to work (install, notifications).
    const contextNew = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'en-US',
      hasTouch: true,
      isMobile: true,
    })
    const pageN = await contextNew.newPage()
    await login(pageN, USER_EMAIL, PASS)
    await pageN.goto(`${BASE}/`)
    await pageN.getByTestId('notice-pending').waitFor()
    await screenshot(pageN, 'pending-actions')
    await contextNew.close()

    console.log(`\nDone -> ${OUT}`)
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
