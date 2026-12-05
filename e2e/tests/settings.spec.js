import { test, expect } from '@playwright/test'
import { login, loginAsUser1, SEED } from './helpers.js'

test.describe('Settings', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    // Reset language to English so all text assertions work regardless of stored preference
    await page.evaluate(async () => {
      const token = localStorage.getItem('access_token')
      await fetch('/api/auth/me/', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: 'en' }),
      })
    })
    await page.reload()
    await page.getByRole('link', { name: 'Settings' }).click()
    await expect(page).toHaveURL('/settings')
    await expect(page.getByTestId('offline-banner')).toBeHidden()
  })

  test('settings page loads', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
    await expect(page.getByText('Profile')).toBeVisible()
    await expect(page.getByText('Timezone', { exact: true })).toBeVisible()
    await expect(page.getByText('Push notifications')).toBeVisible()
  })

  test('shows the signed-in user email in the profile block', async ({ page }) => {
    // Post-T197 the profile renders the display name as a heading (h3 under
    // the «Profile» h2 since #169) with the
    // email below it; `username` is internal-only and never surfaces.
    // The email is the stable, deterministic identifier to assert on.
    await expect(page.getByText(SEED.admin.email)).toBeVisible()
  })

  test('save timezone change', async ({ page }) => {
    // SettingsPage autosaves the timezone on selection — no "Save changes"
    // button any more. Hop through two timezones so at least one is a
    // change regardless of the admin's existing setting, then reload and
    // assert the last pick survives the round-trip.
    const tzInput = page.getByPlaceholder('Search timezone…')

    await tzInput.click()
    await tzInput.fill('Tokyo')
    await page.getByRole('option', { name: 'Asia/Tokyo' }).click()

    await tzInput.click()
    await tzInput.fill('Madrid')
    // Autosave fires a PATCH on selection — wait for this pick's own PATCH
    // before reloading. The Tokyo one may still be answering at this point.
    const saved = page.waitForResponse(
      (r) =>
        r.url().includes('/api/auth/me/') &&
        r.request().method() === 'PATCH' &&
        r.request().postDataJSON()?.timezone === 'Europe/Madrid' &&
        r.ok(),
    )
    await page.getByRole('option', { name: 'Europe/Madrid' }).click()
    await saved

    await page.reload()
    await expect(page.getByPlaceholder('Search timezone…')).toHaveValue('Europe/Madrid')
  })

  test('shows push notification status', async ({ page }) => {
    await expect(page.getByText('Push notifications')).toBeVisible()
    // Should show some status (granted/not enabled/blocked)
    const section = page.locator('div').filter({ hasText: 'Push notifications' }).last()
    await expect(section).toBeVisible()
  })
})

// #163: at 320 px with «Extra large» text the quiet-hours times were cut
// («10:0») and the email ran under the change-password button. A native time
// field does not report its own clipping (`scrollWidth` equals `clientWidth`),
// so the layout is what is checked: the two fields stack when half the row is
// too narrow, and stay side by side where they fit.
test.describe('Settings reflow', () => {
  const layout = (page, emailText) =>
    page.evaluate((emailText) => {
      const [from, to] = [...document.querySelectorAll('[data-testid^="quiet-hours-"][type="time"]')].map((el) =>
        el.getBoundingClientRect(),
      )
      const email = [...document.querySelectorAll('p')].find((p) => p.textContent.trim() === emailText)
      return {
        stacked: to.top > from.bottom - 1,
        fieldWidth: Math.round(from.width),
        emailFits: email.scrollWidth <= email.clientWidth + 1,
      }
    }, emailText)

  test('at 320 px with Extra large text the times stack and the email fits', async ({ page, context }) => {
    // Forced on the page, as the 320 px sweep does: the profile stays untouched.
    await context.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style')
        style.textContent = 'html{font-size:125%!important}'
        document.head.append(style)
      })
    })
    await page.setViewportSize({ width: 320, height: 800 })
    await loginAsUser1(page)
    await page.goto('/settings')
    await expect(page.getByTestId('quiet-hours-start')).toBeVisible()
    await expect(page.getByText(SEED.user1.email, { exact: true })).toBeVisible()
    expect(await layout(page, SEED.user1.email)).toMatchObject({ stacked: true, emailFits: true })
  })

  test('at 412 px at Normal the times stay side by side', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 })
    await loginAsUser1(page)
    await page.goto('/settings')
    await expect(page.getByTestId('quiet-hours-start')).toBeVisible()
    await expect(page.getByText(SEED.user1.email, { exact: true })).toBeVisible()
    expect(await layout(page, SEED.user1.email)).toMatchObject({ stacked: false, emailFits: true })
  })
})
