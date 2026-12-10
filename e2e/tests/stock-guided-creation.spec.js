import { test, expect } from '@playwright/test'
import { buildFakeCameraVideo, fakeCameraArgs } from '../fakeCamera.js'
import { SEED } from './helpers/constants.js'
import { loginAsUser1, resetSeed } from './helpers/session.js'
import { chooseFromMoreMenu, goToInventory, goToStockDetail } from './helpers/navigation.js'
import { chooseStockCategory, scanThePack, startNewStock } from './helpers/stocks.js'

/**
 * Guided stock creation (plan guided-stock-creation, T250–T257): step ①
 * (medicine or other), step ② (scan the pack), the lookup's proposal, the
 * product type on edit and the scan button beside the barcode.
 *
 * The medical answers come from the seed's recorded AEMPS data (Hidroferol,
 * CN 934554), never from the live agency, so they are the same in CI (lookups
 * off) and locally.
 *
 * The camera shows Hidroferol's barcode. Launch flags are per file, so the
 * Bidi and the unknown barcode have their own spec files
 * (`stock-guided-creation-bidi`, `-other`).
 */

const REG = SEED.regulatory
const MEDICINE_EAN = '8470009345549' // Hidroferol's barcode: NTIN, CN 934554
// The name the lookup proposes: the medicine's, the same one the official-name
// offer uses, so a product made from a scan is not asked about its name again.
const OFFICIAL_NAME = REG.hidroferol.officialName

const camera = await buildFakeCameraVideo({ bcid: 'ean13', text: MEDICINE_EAN })
test.use({ launchOptions: { args: fakeCameraArgs(camera) }, permissions: ['camera'] })

const nameInput = (page) => page.getByPlaceholder(/ibuprofen/i)

async function openEdit(page, stockKey) {
  await goToStockDetail(page, stockKey)
  await chooseFromMoreMenu(page, 'menu-edit')
  await page.waitForURL(/\/inventory\/\d+\/edit$/)
}

test.describe('Guided creation — a medicine barcode', () => {
  test.beforeEach(async ({ page, context }) => {
    await resetSeed(context)
    await loginAsUser1(page)
  })

  test('the barcode fills the name from CIMA and the national code is derived', async ({ page }) => {
    await startNewStock(page, 'medical')
    await scanThePack(page)

    await expect(nameInput(page)).toHaveValue(OFFICIAL_NAME)
    await expect(page.getByTestId('lookup-note')).toHaveText('Details proposed from CIMA: check them.')
    const cn = page.getByTestId('national-code-input')
    await expect(cn).toHaveValue(REG.hidroferol.cn)
    await expect(cn).toHaveAttribute('readonly', '')

    await page.getByRole('button', { name: 'Create' }).click()
    await page.waitForURL(/\/inventory\/\d+$/)
    await expect(page.getByTestId('regulatory-official-name')).toHaveText(REG.hidroferol.officialName)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(OFFICIAL_NAME)
    await expect(page.getByRole('dialog', { name: 'Use the official name?' })).toHaveCount(0)
  })

  test("on edit, the scan button proposes CIMA's name; applied and saved, it is the name", async ({ page }) => {
    await openEdit(page, 'hidroferol')
    await page.getByTestId('stock-gtin-scan').click()

    const review = page.getByRole('dialog', { name: 'Use the scanned values?' })
    await expect(review).toBeVisible({ timeout: 20_000 })
    const nameRow = review.getByTestId('stock-values-row').filter({ hasText: 'Name' })
    await expect(nameRow).toContainText(SEED.stocks.hidroferol)
    await expect(nameRow).toContainText(OFFICIAL_NAME)
    await review.getByRole('button', { name: 'Apply' }).click()
    await expect(review).toHaveCount(0)

    await expect(nameInput(page)).toHaveValue(OFFICIAL_NAME)
    await expect(page.getByPlaceholder('14 digits from the barcode')).toHaveValue(`0${MEDICINE_EAN}`)
    await page.getByRole('button', { name: 'Save' }).click()
    await page.waitForURL(/\/inventory\/\d+$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(OFFICIAL_NAME)
  })
})

test.describe('Guided creation — by hand, and the type on edit', () => {
  test.beforeEach(async ({ page, context }) => {
    await resetSeed(context)
    await loginAsUser1(page)
  })

  test('a bottle typed by hand has no default quantity per lot', async ({ page }) => {
    await goToInventory(page)
    await page.getByRole('button', { name: '+ New' }).click()
    await chooseStockCategory(page, 'other')
    await expect(page.getByText('Default quantity per lot')).toBeVisible()
    await page.getByRole('radio', { name: 'By bottle or tube' }).check({ force: true })
    await expect(page.getByText('Default quantity per lot')).toHaveCount(0)

    await nameInput(page).fill('Hand soap refill')
    await page.getByRole('button', { name: 'Create' }).click()
    await page.waitForURL(/\/inventory\/\d+$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hand soap refill')
  })

  test('turning a medicine into another product warns, and saving drops its national code', async ({ page }) => {
    await openEdit(page, 'hidroferol')
    await expect(page.getByTestId('national-code-input')).toHaveValue(REG.hidroferol.cn)
    await page.getByRole('radio', { name: 'Other product' }).check({ force: true })
    await expect(page.getByText('Saving removes the national code and the CIMA information.')).toBeVisible()
    await expect(page.getByTestId('national-code-input')).toHaveCount(0)

    await page.getByRole('button', { name: 'Save' }).click()
    await page.waitForURL(/\/inventory\/\d+$/)
    await expect(page.getByTestId('regulatory-section')).toHaveCount(0)
    await chooseFromMoreMenu(page, 'menu-edit')
    await expect(page.getByRole('radio', { name: 'Other product' })).toBeChecked()
    await expect(page.getByTestId('national-code-input')).toHaveCount(0)
  })
})
