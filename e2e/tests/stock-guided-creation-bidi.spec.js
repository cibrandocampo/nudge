import { test, expect } from '@playwright/test'
import { buildFakeCameraVideo, fakeCameraArgs } from '../fakeCamera.js'
import { loginAsUser1, resetSeed } from './helpers/session.js'
import { scanThePack, startNewStock } from './helpers/stocks.js'

/**
 * Guided stock creation with a medicine's Bidi (see `stock-guided-creation`).
 * The camera shows the seed's demo DataMatrix (lot MET-A), whose GTIN is no
 * NTIN: no source knows it. That is answered "not found" with the lookups on
 * and "unavailable" with them off (CI); the test relies only on what both
 * share, a note and an empty name to type.
 */

const camera = await buildFakeCameraVideo()
test.use({ launchOptions: { args: fakeCameraArgs(camera) }, permissions: ['camera'] })

const nameInput = (page) => page.getByPlaceholder(/ibuprofen/i)

test.describe('Guided creation — a medicine Bidi', () => {
  test.beforeEach(async ({ page, context }) => {
    await resetSeed(context)
    await loginAsUser1(page)
  })

  test('the Bidi fills the first lot; the name is typed when no source knows the code', async ({ page }) => {
    await startNewStock(page, 'medical')
    await scanThePack(page)

    await expect(page.getByTestId('lookup-note')).toBeVisible()
    await expect(nameInput(page)).toHaveValue('')
    await expect(page.getByLabel('Batch 1 lot number')).toHaveValue('MET-A')
    await expect(page.getByLabel('Batch 1 expiry')).toHaveValue('2027-09-30')

    await nameInput(page).fill('Guided Bidi product')
    await page.getByRole('button', { name: 'Create' }).click()
    await page.waitForURL(/\/inventory\/\d+$/)
    await expect(page.getByTestId('lot-row').filter({ hasText: 'MET-A' })).toBeVisible()
  })
})
