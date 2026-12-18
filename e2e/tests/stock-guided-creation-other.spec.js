import { test, expect } from '@playwright/test'
import { buildFakeCameraVideo, fakeCameraArgs } from '../fakeCamera.js'
import { loginAsUser1, resetSeed } from './helpers/session.js'
import { chooseFromMoreMenu } from './helpers/navigation.js'
import { scanThePack, startNewStock } from './helpers/stocks.js'

/**
 * Guided stock creation of another product (see `stock-guided-creation`). The
 * camera shows a restricted-circulation EAN-13 and the lookup answers that no
 * database knows it. The answer is stubbed: Open Food Facts is a live database
 * users add to (it has known this very code since 2019, #225), so a spec that
 * asked it would pass or fail on what strangers upload.
 */

const UNKNOWN_EAN = '2000000000008'
// What `GET /api/stock/lookup/` answers for a code it cannot find (`_answer` in
// backend/apps/routines/lookup.py).
const NOT_FOUND = {
  source: null,
  found: false,
  unavailable: false,
  national_code: '',
  name: '',
  kind: null,
  use_within_days: null,
  use_within_no_limit: false,
}

const camera = await buildFakeCameraVideo({ bcid: 'ean13', text: UNKNOWN_EAN })
test.use({ launchOptions: { args: fakeCameraArgs(camera) }, permissions: ['camera'] })

const nameInput = (page) => page.getByPlaceholder(/ibuprofen/i)

test.describe('Guided creation — another product', () => {
  test.beforeEach(async ({ page, context }) => {
    await resetSeed(context)
    await context.route('**/api/stock/lookup/**', (route) => route.fulfill({ json: NOT_FOUND }))
    await loginAsUser1(page)
  })

  test('an unknown barcode keeps the code and asks for the name; it stays an other product', async ({ page }) => {
    await startNewStock(page, 'other')
    await scanThePack(page)

    await expect(page.getByTestId('lookup-note')).toBeVisible()
    await expect(nameInput(page)).toHaveValue('')
    await expect(page.getByPlaceholder('14 digits from the barcode')).toHaveValue(`0${UNKNOWN_EAN}`)
    await expect(page.getByTestId('national-code-input')).toHaveCount(0)

    await nameInput(page).fill('Water filter')
    await page.getByRole('button', { name: 'Create' }).click()
    await page.waitForURL(/\/inventory\/\d+$/)

    await chooseFromMoreMenu(page, 'menu-edit')
    await page.waitForURL(/\/inventory\/\d+\/edit$/)
    await expect(page.getByRole('radio', { name: 'Other product' })).toBeChecked()
    await expect(page.getByPlaceholder('14 digits from the barcode')).toHaveValue(`0${UNKNOWN_EAN}`)
    await expect(page.getByTestId('national-code-input')).toHaveCount(0)
  })
})
