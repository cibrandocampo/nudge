import { test, expect } from '@playwright/test'
import { freshSession, waitForServiceWorkerReady } from './helpers.js'

// The trip starts under /api/: the service worker must not answer that page load
// with the app shell. (That its /api/ cache leaves page loads alone is checked in
// swRouting.test.js: here Chromium gets through either way.)
test('with the service worker in control, the button reaches the provider', async ({ page, context }) => {
  await freshSession(page, context)
  await waitForServiceWorkerReady(page)
  await page.getByRole('link', { name: 'Sign in with Synology' }).click()
  await expect(page.getByRole('heading', { name: 'Fake NAS sign-in' })).toBeVisible()
  await expect(page).toHaveURL(/^http:\/\/localhost:19000\/authorize\?/)
})
