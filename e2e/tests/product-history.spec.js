import { test, expect } from '@playwright/test'
import { SEED } from './helpers/constants.js'
import { historyEntry } from './helpers/locators.js'
import { goToDashboard, goToHistory, goToStockDetail } from './helpers/navigation.js'
import { markRoutineDone, unshareRoutineFrom } from './helpers/routines.js'
import { freshSession, loginAsUser1, resetSeed } from './helpers/session.js'

/**
 * Every use of a product is a consumption (docs/plans/stock-page-redesign.md).
 * The production bug this covers: a routine's use of a product never reached
 * the product's history, which read only the consumptions logged by hand.
 * Each test starts from a fresh seed (they log and undo), and the spec leaves
 * one behind for the specs after it.
 */
test.beforeEach(async ({ context }) => {
  await resetSeed(context)
})

test.afterAll(async ({ browser }) => {
  const context = await browser.newContext()
  await resetSeed(context)
  await context.close()
})

const ROUTINE = SEED.routines.changeBritaFilter

/** The product's consumptions, through the page's History button. */
async function openProductHistory(page, stockKey) {
  await goToStockDetail(page, stockKey)
  await page.getByTestId('stock-history').click()
  await expect(page).toHaveURL(/\/history\?type=consumptions&stock=\d+$/)
}

/** The product's consumptions that came from the Brita routine. */
const fromRoutine = (page) => historyEntry(page, { type: 'consumption' }).filter({ has: page.getByTestId('entry-origin') })

test.describe('product history', () => {
  test("a routine's use shows in the product's history, with the routine as origin", async ({ page }) => {
    await loginAsUser1(page)
    await goToDashboard(page)
    await markRoutineDone(page, 'changeBritaFilter')

    await openProductHistory(page, 'britaFilter')
    await expect(fromRoutine(page)).toHaveCount(1)
    await expect(fromRoutine(page).getByTestId('entry-origin')).toContainText(ROUTINE)
  })

  test("undoing the routine takes its use out of the product's history", async ({ page }) => {
    await loginAsUser1(page)
    await goToDashboard(page)
    await markRoutineDone(page, 'changeBritaFilter')
    const undone = page.waitForResponse(
      (r) => /\/routines\/\d+\/entries\/\d+\/$|\/entries\/\d+\/$/.test(r.url()) && r.request().method() === 'DELETE',
    )
    await page.getByRole('button', { name: 'Undo' }).click()
    await undone

    await openProductHistory(page, 'britaFilter')
    // Loaded (the product has no other consumption in the seed) before counting.
    await expect(page.getByText('No entries found.').or(historyEntry(page).first())).toBeVisible()
    await expect(fromRoutine(page)).toHaveCount(0)
  })

  test("«All» lists a routine's use once: the routine's entry, not its consumption too", async ({ page }) => {
    await loginAsUser1(page)
    await goToHistory(page)
    const routineEntries = historyEntry(page, { type: 'routine', routineKey: 'changeBritaFilter' })
    const britaConsumptions = historyEntry(page, { type: 'consumption', stockKey: 'britaFilter' })
    // Loaded before counting: the seed has entries in the default range.
    await expect(historyEntry(page).first()).toBeVisible()
    const routinesBefore = await routineEntries.count()

    await goToDashboard(page)
    await markRoutineDone(page, 'changeBritaFilter')
    await goToHistory(page)

    await expect(routineEntries).toHaveCount(routinesBefore + 1)
    await expect(britaConsumptions).toHaveCount(0)
  })

  test("a recipient of the product sees the owner's routine use, read-only", async ({ page, context }) => {
    // The routine is not shared with maria, the product is: she sees the use
    // through the product.
    await loginAsUser1(page)
    await unshareRoutineFrom(page, 'changeBritaFilter', SEED.user2.name)
    await goToDashboard(page)
    await markRoutineDone(page, 'changeBritaFilter')

    await freshSession(page, context, { loginAs: 'user2' })
    await openProductHistory(page, 'britaFilter')
    await expect(fromRoutine(page)).toHaveCount(1)
    await expect(fromRoutine(page).getByTestId('entry-origin')).toContainText(ROUTINE)
    // Undone only from the routine: no note to add or edit here.
    await expect(fromRoutine(page).getByTestId('add-note')).toHaveCount(0)
    await expect(fromRoutine(page).getByTestId('edit-note')).toHaveCount(0)
  })
})

test.describe('product page', () => {
  test('the owner has History and «More» with Edit and Delete; no recent consumption', async ({ page }) => {
    await loginAsUser1(page)
    // Metformin has hand-logged consumptions: the old page listed them here.
    await goToStockDetail(page, 'metformin')
    await expect(page.getByTestId('stock-history')).toBeVisible()
    await page.getByTestId('more-menu').click()
    await expect(page.getByTestId('menu-edit')).toBeVisible()
    await expect(page.getByTestId('menu-delete')).toBeVisible()
    await expect(page.getByRole('heading', { name: /recent consumption/i })).toHaveCount(0)
  })

  test('a recipient has History and «More» with Edit only', async ({ page }) => {
    await loginAsUser1(page)
    await goToStockDetail(page, 'descalerTablets')
    await expect(page.getByTestId('stock-history')).toBeVisible()
    await expect(page.getByTestId('owner-info')).toBeVisible()
    await page.getByTestId('more-menu').click()
    await expect(page.getByTestId('menu-edit')).toBeVisible()
    await expect(page.getByTestId('menu-delete')).toHaveCount(0)
  })

  /** The identity sits above the folds and outside them: nothing to open. */
  async function expectIdentityInSight(page, officialName) {
    const section = page.getByTestId('regulatory-section')
    await expect(section.getByTestId('regulatory-official-name')).toHaveText(officialName)
    for (const id of ['regulatory-chips', 'regulatory-source', 'regulatory-agency-link']) {
      const el = section.getByTestId(id)
      await expect(el).toBeVisible()
      expect(await el.evaluate((node) => node.closest('[data-testid$="-fold"]'))).toBeNull()
    }
  }

  const expanded = (page, fold) => page.getByTestId(`${fold}-toggle`)

  test('an active supply problem opens its fold', async ({ page }) => {
    await loginAsUser1(page)
    await goToStockDetail(page, 'fastInsulin')
    // The seed leaves the first-link name offer pending on this product.
    await page.getByTestId('stock-values-keep').click()
    await expectIdentityInSight(page, SEED.regulatory.fastInsulin.officialName)
    await expect(expanded(page, 'supply-fold')).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByTestId('regulatory-active-problem')).toBeVisible()
    await expect(expanded(page, 'leaflet-fold')).toHaveAttribute('aria-expanded', 'false')
  })

  test('safety notices open their fold', async ({ page }) => {
    await loginAsUser1(page)
    await goToStockDetail(page, 'hidroferol')
    await expectIdentityInSight(page, SEED.regulatory.hidroferol.officialName)
    await expect(expanded(page, 'notices-fold')).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByTestId('regulatory-notices')).toBeVisible()
    await expect(expanded(page, 'leaflet-fold')).toHaveAttribute('aria-expanded', 'false')
  })

  test('a medicine with no warning keeps every fold folded', async ({ page }) => {
    await loginAsUser1(page)
    // Emadine: the agency has no warning on it, only its leaflet (ibuprofen
    // has safety notices).
    await goToStockDetail(page, 'emadine')
    await expectIdentityInSight(page, 'EMADINE 0,5 MG/ML COLIRIO EN SOLUCION')
    const toggles = page.getByTestId('regulatory-section').locator('[data-testid$="-fold-toggle"]')
    expect(await toggles.count()).toBeGreaterThan(0)
    for (const toggle of await toggles.all()) await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  test('the medicine card draws whole: nothing arrives later to push the page down (#237)', async ({
    page,
    context,
  }) => {
    // Anything the card asked for on its own would land half a second late.
    await context.route(/\/api\/stock\/\d+\/regulatory\/$/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 500))
      await route.continue()
    })
    await loginAsUser1(page)
    // Its safety notices open by themselves: the case that moved the most (272 px).
    await goToStockDetail(page, 'hidroferol')
    const section = page.getByTestId('regulatory-section')
    await expect(section.getByTestId('regulatory-official-name')).toBeVisible()
    const height = () => section.evaluate((node) => node.getBoundingClientRect().height)
    const first = await height()
    await expect(section.getByTestId('regulatory-notices')).toBeVisible()
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(700)
    expect(await height()).toBe(first)
  })
})
