import { test, expect } from '@playwright/test'
import { loginAsAdmin, loginAsUser1 } from './helpers.js'

// Administrators sign in to Nudge, with their own method, and enter from there.
test.describe('Django Admin', () => {
  test('without a session it leads to the sign-in screen', async ({ page }) => {
    await page.goto('/admin/')
    await expect(page).toHaveURL('/login')
    await expect(page.getByPlaceholder('Email')).toBeVisible()
  })

  test('an administrator enters from the header', async ({ page }) => {
    await loginAsAdmin(page)
    await page.getByRole('button', { name: 'Admin', exact: true }).click()
    await expect(page).toHaveURL('/admin/')
    await expect(page.locator('#site-name')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Routines' }).first()).toBeVisible()
    await page.getByRole('link', { name: 'Users' }).first().click()
    await expect(page.getByRole('link', { name: /Add user/i })).toHaveCount(0)
    await expect(page.getByTestId('offline-banner')).toBeHidden()
  })

  test('nobody else sees the way in', async ({ page }) => {
    await loginAsUser1(page)
    await expect(page.getByRole('button', { name: 'Admin', exact: true })).toHaveCount(0)
  })
})
