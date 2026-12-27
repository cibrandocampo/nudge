import { expect, test } from '@playwright/test'
import { SEED } from './helpers/constants.js'
import { goToSettings, loginAsUser1, resetSeed } from './helpers.js'

/**
 * S1 phase 2 (T081–T083): the refresh token is an httpOnly cookie and the
 * access token lives in the page's memory only. These specs pin the session as
 * the browser sees it; the unit tests cover the client's logic.
 */

const tokensIn = (page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => /token/i.test(key)))

const refreshCookie = async (context) => (await context.cookies()).find((cookie) => cookie.name === 'nudge_refresh')

test.describe('session in an httpOnly cookie', () => {
  test.beforeEach(async ({ context }) => {
    await resetSeed(context)
  })

  test('login sets the refresh cookie and leaves no token in storage', async ({ page, context }) => {
    await loginAsUser1(page)
    const cookie = await refreshCookie(context)
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/auth/' })
    expect(await tokensIn(page)).toEqual([])
  })

  test('a reload keeps the session through the cookie', async ({ page }) => {
    await loginAsUser1(page)
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Routines' })).toBeVisible()
    expect(page.url()).not.toContain('/login')
  })

  test('a session from before the cookie migrates on the next start', async ({ page, context }) => {
    // The installed PWA of the previous version kept both tokens in storage.
    const res = await page.request.post('/api/auth/login/verify/', {
      data: { email: SEED.user1.email, password: SEED.user1.password },
    })
    const legacy = await res.json()
    await context.clearCookies()
    await page.goto('/login')
    await page.waitForLoadState('networkidle')
    await page.evaluate(({ access, refresh }) => {
      localStorage.setItem('access_token', access)
      localStorage.setItem('refresh_token', refresh)
    }, legacy)

    const handedOver = page.waitForResponse((r) => r.url().endsWith('/api/auth/refresh/') && r.ok())
    await page.goto('/')
    await handedOver
    await expect(page.getByRole('heading', { level: 1, name: 'Routines' })).toBeVisible()
    expect(await tokensIn(page)).toEqual([])
    expect(await refreshCookie(context)).toBeTruthy()
  })

  test('after signing out the old cookie is revoked and gone', async ({ page, context }) => {
    await loginAsUser1(page)
    const before = (await refreshCookie(context)).value
    await goToSettings(page)
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.waitForURL('/login')

    await expect.poll(async () => (await refreshCookie(context))?.value ?? null).toBeNull()
    const replay = await page.request.post('/api/auth/refresh/', {
      headers: { Cookie: `nudge_refresh=${before}` },
      data: {},
    })
    expect(replay.status()).toBe(401)
  })

  test('two tabs refreshing at the same moment both keep the session', async ({ page, context }) => {
    await loginAsUser1(page)
    const second = await context.newPage()
    // Both start at once: one rotates the cookie; the other waits on the
    // cross-tab lock, or sends the old cookie inside the reuse window. Neither
    // may be signed out.
    await Promise.all([page.reload(), second.goto('/')])
    for (const tab of [page, second]) {
      await expect(tab.getByRole('heading', { level: 1, name: 'Routines' })).toBeVisible()
      expect(tab.url()).not.toContain('/login')
    }
  })

  test('signing out in one tab ends the session in the others', async ({ page, context }) => {
    await loginAsUser1(page)
    const second = await context.newPage()
    await second.goto('/')
    await expect(second.getByRole('heading', { level: 1, name: 'Routines' })).toBeVisible()

    await goToSettings(page)
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.waitForURL('/login')

    await second.waitForURL('/login')
  })
})
