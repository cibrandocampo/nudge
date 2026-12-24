import { test, expect } from '@playwright/test'
import {
  freshSession,
  resetSeed,
  waitForServiceWorkerReady,
  expectOfflineBanner,
  expectPendingBadge,
  waitForSyncDrain,
  routineCard,
  expectRoutineState,
  goToInventory,
  goToDashboard,
  goToSettings,
  stockCard,
  apiToken,
  SEED,
  serverDown,
  serverUp,
  serverGatewayDown,
  serverBack,
} from './helpers.js'

/**
 * #244 — the network is up and the server is not (a NAS switched off, a VPN down): the case the
 * user met on the phone. `setOffline` cannot reproduce it, because TanStack Query then knows it is
 * offline; here the browser is online, every API request is refused and the service worker answers
 * from its cache. What the user changed must survive that cache, other screens and a reload.
 */
// Names under Upcoming in the dashboard the persister saved (idb-keyval's `keyval-store`).
function persistedUpcoming(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('keyval-store')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const read = open.result.transaction('keyval').objectStore('keyval').get('nudge-query-cache')
          read.onerror = () => reject(read.error)
          read.onsuccess = () => {
            const saved = read.result ? JSON.parse(read.result) : null
            const dashboard = saved?.clientState.queries.find((q) => q.queryKey[0] === 'dashboard')
            resolve((dashboard?.state.data?.upcoming ?? []).map((r) => r.name))
          }
        }
      }),
  )
}

test.describe('offline-server-down', () => {
  test.beforeEach(async ({ page, context }) => {
    await resetSeed(context)
    await freshSession(page, context, { loginAs: 'user1' })
    await waitForServiceWorkerReady(page)
    await expect(routineCard(page, 'iplHairRemoval')).toBeVisible()
  })

  test('a routine done with the server down stays done across screens and a reload, then syncs', async ({
    page,
    context,
  }) => {
    await serverDown(page, context)
    await expectRoutineState(page, 'iplHairRemoval', 'due')
    await routineCard(page, 'iplHairRemoval').getByRole('button', { name: 'Done' }).click()
    await expectRoutineState(page, 'iplHairRemoval', 'upcoming')
    await expectPendingBadge(page, { count: 1 })

    // Another screen and back: the dashboard is not refetched over the queued change.
    await goToInventory(page)
    await goToDashboard(page)
    await expectRoutineState(page, 'iplHairRemoval', 'upcoming')

    // Reopen the app: still signed in, the change still there. The persister writes up to 1 s late,
    // so wait for the saved dashboard to hold the change before reloading.
    await expect
      .poll(() => persistedUpcoming(page), { timeout: 3_000 })
      .toContain(SEED.routines.iplHairRemoval)
    await page.reload()
    await expect(page).toHaveURL('/')
    await expectOfflineBanner(page, { visible: true })
    await expectRoutineState(page, 'iplHairRemoval', 'upcoming')
    await expectPendingBadge(page, { count: 1 })
    expect(await page.evaluate(() => navigator.onLine)).toBe(true)

    await serverUp(page, context)
    await waitForSyncDrain(page)
    await expectOfflineBanner(page, { visible: false })
    await expectRoutineState(page, 'iplHairRemoval', 'upcoming')
    // The server has the completion.
    const token = await apiToken(page)
    const res = await page.request.get('/api/routines/', { headers: { Authorization: `Bearer ${token}` } })
    const body = await res.json()
    const routine = (body.results ?? body).find((r) => r.name === SEED.routines.iplHairRemoval)
    expect(routine.entry_count).toBe(1)
  })

  test('the first action after the server goes down stays done, though the app did not know yet', async ({
    page,
    context,
  }) => {
    // The proxy answers 502 from now on; the app still counts as online.
    await serverGatewayDown(page, context)
    await expectOfflineBanner(page, { visible: false })
    await routineCard(page, 'iplHairRemoval').getByRole('button', { name: 'Done' }).click()
    await expectPendingBadge(page, { count: 1 })
    await expectOfflineBanner(page, { visible: true })
    // The dashboard's refresh after the action would be answered with the cached copy from before it.
    await page.waitForLoadState('networkidle')
    await expectRoutineState(page, 'iplHairRemoval', 'upcoming')
    await expect
      .poll(() => persistedUpcoming(page), { timeout: 3_000 })
      .toContain(SEED.routines.iplHairRemoval)

    await serverBack(page, context)
    await waitForSyncDrain(page)
    await expectRoutineState(page, 'iplHairRemoval', 'upcoming')
  })

  test('an edit saved just after the server went down is refused, not queued (#258)', async ({ page, context }) => {
    // Editing is online-only. The app does not know yet that the server is down, so the form is open
    // and Save is enabled: the save must fail in view, not slip into the queue.
    await routineCard(page, 'iplHairRemoval').click()
    await expect(page).toHaveURL(/\/routines\/\d+$/)
    await page.getByRole('button', { name: 'Edit' }).click()
    await expect(page).toHaveURL(/\/routines\/\d+\/edit$/)
    await serverGatewayDown(page, context)

    const name = page.getByPlaceholder(/change water filter/i)
    await name.fill('Renamed with the server down')
    await page.getByRole('button', { name: 'Save' }).click()

    await expect(page.getByRole('alert')).toHaveText('Action not available offline')
    await expect(page).toHaveURL(/\/routines\/\d+\/edit$/)
    await expectPendingBadge(page, { count: 0 })
  })

  test('a product used with the server down keeps its new quantity across screens', async ({
    page,
    context,
  }) => {
    // Editing a product needs the server; a consumption is the stock change that queues.
    await goToInventory(page)
    const card = stockCard(page, 'britaFilter').first()
    const total = async () => Number((await card.innerText()).match(/(\d+) u\./)[1])
    const before = await total()
    await serverDown(page, context)

    // Focus + Enter: on touch the button sits behind the row (T130). One lot, so no picker.
    await card.getByRole('button', { name: 'Consume 1 unit' }).focus()
    await page.keyboard.press('Enter')
    await expectPendingBadge(page, { count: 1 })
    await expect.poll(total).toBe(before - 1)

    // Another screen and back: the inventory is not refetched over the queued consumption.
    await goToDashboard(page)
    await goToInventory(page)
    await expect.poll(total).toBe(before - 1)
  })

  test('a theme saved before the server went down survives reopening the app (#250)', async ({ page, context }) => {
    // The service worker's copy of the profile is from the sign-in: still the light theme.
    await goToSettings(page)
    const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/me/') && r.request().method() === 'PATCH')
    await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark', exact: true }).click()
    expect((await saved).ok()).toBe(true)
    await goToDashboard(page)
    await serverDown(page, context)

    // More than once: the first reopen rewrites what the device has saved.
    for (let reopen = 1; reopen <= 3; reopen += 1) {
      const copy = page.waitForResponse((r) => r.url().endsWith('/api/auth/me/'))
      await page.reload()
      expect((await copy).headers()['x-from-cache']).toBe('offline')
      await expectOfflineBanner(page, { visible: true })
      await expect(routineCard(page, 'iplHairRemoval')).toBeVisible()
      await page.waitForTimeout(1_500) // the persister writes up to 1 s late
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
    }

    // The reload lost the access token: a 401 and a refresh come before the profile.
    const live = page.waitForResponse(
      (r) => r.url().endsWith('/api/auth/me/') && r.status() === 200 && !r.headers()['x-from-cache'],
    )
    await serverUp(page, context)
    await live
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  })

  test('a screen with nothing saved says it needs the server, and loads once it answers', async ({
    page,
    context,
  }) => {
    await serverDown(page, context)
    // A product that was never loaded on this device (none has this id).
    await page.goto('/inventory/999999')
    await expect(page.getByTestId('offline-locked-placeholder')).toBeVisible({ timeout: 15_000 })

    await serverUp(page, context)
    await expect(page.getByRole('heading', { level: 1, name: 'Stock not found.' })).toBeVisible()
  })

  test('the queue drains when an ordinary request finds the server back first', async ({ page, context }) => {
    // Only the passive path can drain here: the health poll would come in ten minutes.
    await page.evaluate(() => {
      window.__NUDGE_REACHABILITY_POLL_MS__ = 600_000
    })
    await serverDown(page, context)
    await routineCard(page, 'iplHairRemoval').getByRole('button', { name: 'Done' }).click()
    await expectPendingBadge(page, { count: 1 })

    // The server is back and nothing tells the app (no `online` event, no poll). The next action
    // reaches it live, which flips reachability back; the queued completion must follow.
    await context.unroute(/^https?:\/\/[^/]+\/api\//)
    await routineCard(page, 'waterCactus').getByRole('button', { name: 'Done' }).click()
    await expectOfflineBanner(page, { visible: false })
    await waitForSyncDrain(page, { timeout: 5_000 })

    const token = await apiToken(page)
    const res = await page.request.get('/api/routines/', { headers: { Authorization: `Bearer ${token}` } })
    const body = await res.json()
    const routine = (body.results ?? body).find((r) => r.name === SEED.routines.iplHairRemoval)
    expect(routine.entry_count).toBe(1)
  })
})
