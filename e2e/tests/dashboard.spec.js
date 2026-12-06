import { test, expect } from '@playwright/test'
import { login, loginAsUser1 } from './helpers.js'

test.describe('Dashboard', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await expect(page.getByTestId('offline-banner')).toBeHidden()
  })

  // The admin has no routines (#184): the invitation stands alone.
  test('with no routines, shows the invitation without empty sections', async ({ page }) => {
    await expect(page.getByText('No routines yet')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Today' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Upcoming' })).toHaveCount(0)
  })

  test('has New routine button', async ({ page }) => {
    await expect(page.getByRole('link', { name: '+ New routine' })).toBeVisible()
  })

  test('bottom nav is visible', async ({ page }) => {
    await expect(page.getByRole('link', { name: 'Routines' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'History' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Inventory' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible()
  })
})

test.describe('Dashboard with routines', () => {
  test('shows Today and Upcoming sections', async ({ page }) => {
    await loginAsUser1(page)
    await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Upcoming' })).toBeVisible()
  })
})
