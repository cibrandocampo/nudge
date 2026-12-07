import { test, expect } from '@playwright/test'
import {
  SEED,
  freshSession,
  goOffline,
  goOnline,
  goToDashboard,
  goToInventory,
  goToStockDetail,
  waitForServiceWorkerReady,
  expectOfflineBanner,
  mockApiRoute,
  routineCard,
  stockCard,
} from './helpers.js'

/**
 * T069 — Offline read + reachability + cache warm.
 *
 * Four atomic tests, each a single assertion about the offline-read
 * side of the PWA. Mutation / sync flows live in T070 / T071.
 */
test.describe('offline-read', () => {
  test.beforeEach(async ({ page, context }) => {
    await freshSession(page, context, { loginAs: 'user1' })
    await waitForServiceWorkerReady(page)
    // The dashboard must render fully before we go offline — otherwise the
    // reload test below cannot fall back to a warm TQ cache.
    await expect(routineCard(page, 'takeVitaminD')).toBeVisible()
  })

  test('dashboard reload offline mantiene la vista desde caché', async ({ page, context }) => {
    await goOffline(page, context)
    await expectOfflineBanner(page, { visible: true })

    await page.reload()

    // After reload with no network, TQ persister + SW runtime cache must
    // re-render the dashboard. Any redirect to /login indicates AuthContext
    // evicted the user because /auth/me/ failed (offline-hardening regression).
    await expect(page).toHaveURL('/')
    await expect(routineCard(page, 'takeVitaminD')).toBeVisible()
    await expectOfflineBanner(page, { visible: true })
  })

  test('reload offline sin red no expulsa al login (AuthContext hidratación)', async ({ page, context }) => {
    // Simulate closing the tab, then reopening with no network: navigate
    // away first so the in-memory TQ state is released, then flip offline,
    // then navigate back to `/`.
    await page.goto('about:blank')
    await goOffline(page, context)
    await page.goto('/')

    await expect(page).toHaveURL('/')
    await expect(routineCard(page, 'takeVitaminD')).toBeVisible()
    await expectOfflineBanner(page, { visible: true })
  })

  test('backend unreachable dispara OfflineBanner sin cambiar navigator.onLine', async ({ page, context }) => {
    // Simulate "backend process down, WiFi fine" (ECONNREFUSED). Two
    // pieces are needed together:
    //   1. `context.route` so browser-level fetches reject even when
    //      the Service Worker makes them (page.route does not intercept
    //      SW-originated requests).
    //   2. Wipe every Cache-API bucket — the SW's NetworkFirst strategy
    //      falls back to cached 200s when fetch rejects, and the api
    //      client would then observe "success" and keep reachable=true.
    // This matches the real-world failure mode where the backend is
    // down and the SW has stale cache: the app should still surface
    // the banner so the user knows their mutations won't sync.
    await page.evaluate(() => {
      window.__NUDGE_REACHABILITY_POLL_MS__ = 500
    })
    await page.evaluate(async () => {
      for (const name of await caches.keys()) await caches.delete(name)
    })
    // Narrow to an absolute-URL pattern so the abort does NOT also hit
    // `/src/api/client.js` (Vite dev serves React modules from /src/api/*
    // and `**/api/**` matches those as well). Hitting those makes the
    // reload render a blank page because React never mounts.
    const pattern = /^https?:\/\/[^/]+\/api\//
    const abortHandler = (route) => route.abort('connectionrefused')
    await context.route(pattern, abortHandler)

    await page.reload()
    await expectOfflineBanner(page, { visible: true })
    expect(await page.evaluate(() => navigator.onLine)).toBe(true)

    await context.unroute(pattern, abortHandler)
    await page.evaluate(() => {
      window.__NUDGE_REACHABILITY_LOCK__ = false
      if (typeof window.__NUDGE_REACHABILITY_SET__ === 'function') {
        window.__NUDGE_REACHABILITY_SET__(true)
      }
    })
    await expectOfflineBanner(page, { visible: false })
  })

  test('backend caído con caché: las lecturas de caché no reabren Historial ni Ajustes', async ({ page, context }) => {
    // The user's phone, 2026-11-18 (UX-044): server unreachable, WiFi fine,
    // and — unlike the test above — the SW cache left in place. Every read
    // the SW served from its cache arrived as a 200, the api client took it
    // for the backend answering, and the app flipped back to "reachable":
    // the offline banner blinked away and History / Settings unlocked. Cache
    // copies now carry `X-From-Cache: offline` and count as unreachable.
    await goToStockDetail(page, 'hidroferol') // warms the inventory and the detail
    await goToInventory(page)

    const pattern = /^https?:\/\/[^/]+\/api\//
    await context.route(pattern, (route) => route.abort('connectionrefused'))

    // Reopen the product with the server down, as the user did: a reload
    // makes the app ask again (navigating within 30 s would be served by the
    // query cache and never reach the SW), and the SW answers from its cache.
    await goToStockDetail(page, 'hidroferol')
    await page.reload()
    await expect(page.getByText(SEED.stocks.hidroferol).first()).toBeVisible()
    await expectOfflineBanner(page, { visible: true })
    // Move around the cached screens: still offline, still locked.
    await goToInventory(page)
    await goToStockDetail(page, 'hidroferol')

    expect(await page.evaluate(() => navigator.onLine)).toBe(true)
    // The deterministic half of the fix: the real SW marks what it serves from
    // its cache (the api client's handling of the marker is unit-tested in
    // client.test.js). Without the marker every cached 200 looked live.
    const servedFrom = await page.evaluate(async () => {
      const res = await fetch('/api/stock/', {
        // No Authorization: the server is down, so no token can be renewed, and
        // the service worker matches its cache on the URL (no Vary on it).
        headers: { 'Content-Type': 'application/json' },
      })
      return { ok: res.ok, marker: res.headers.get('X-From-Cache') }
    })
    expect(servedFrom).toEqual({ ok: true, marker: 'offline' })
    await expectOfflineBanner(page, { visible: true })
    // The bottom bar's tabs (the product page has a History of its own, locked too).
    const nav = page.getByRole('navigation')
    for (const name of ['History', 'Settings']) {
      await expect(nav.getByRole('button', { name, exact: true })).toHaveAttribute('aria-disabled', 'true')
      await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0)
    }
    await expect(page.getByTestId('stock-history')).toHaveAttribute('aria-disabled', 'true')
  })

  test('warm de stock permite seleccionar lote offline sin /lots-for-selection', async ({ page, context }) => {
    // Warm: visiting /inventory populates the ['stock'] TQ cache with
    // each stock's lots (incl. Pills' PILL-1/2/3 from the seed).
    await goToInventory(page)
    await expect(stockCard(page, 'ebastine')).toBeVisible()

    await goToDashboard(page)

    // Any /lots-for-selection/ call while offline would have to come from
    // the old direct api.get path — fail the test loudly if one leaks.
    const lotsForSelectionRequests = []
    page.on('request', (req) => {
      if (req.url().includes('/lots-for-selection/')) lotsForSelectionRequests.push(req.url())
    })

    await goOffline(page, context)
    await expectOfflineBanner(page, { visible: true })

    // Medication has Pills with 3 lots (PILL-1/2/3) with SNs and qty > 0
    // → `requires_lot_selection` is true → the lot-selection modal opens.
    await routineCard(page, 'takeAntihistamine').getByRole('button', { name: 'Done' }).click()

    const modal = page.getByRole('dialog')
    await expect(modal).toBeVisible()
    for (const lotNumber of SEED.lots.EBASTINE_LOTS) {
      await expect(modal.getByText(lotNumber)).toBeVisible()
    }

    expect(lotsForSelectionRequests).toEqual([])

    // Close the modal so the test doesn't leak an open overlay.
    await page.keyboard.press('Escape')
    await goOnline(page, context)
  })
})
