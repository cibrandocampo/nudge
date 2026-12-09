import { test, expect } from '@playwright/test'
import { chooseFromMoreMenu, chooseStockCategory, enterEditMode, goToStockDetail, login, loginAsUser1 } from './helpers.js'

test.describe('Inventory', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await page.getByRole('link', { name: 'Inventory' }).click()
    await expect(page).toHaveURL('/inventory')
    await expect(page.getByTestId('offline-banner')).toBeHidden()
  })

  test('inventory page loads', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Inventory' })).toBeVisible()
    await expect(page.getByRole('button', { name: '+ New' })).toBeVisible()
  })

  test('create a stock item via the form page', async ({ page }) => {
    const name = `Test item ${Date.now()}`

    await page.getByRole('button', { name: '+ New' }).click()
    await expect(page).toHaveURL('/inventory/new')

    await chooseStockCategory(page)

    await page.getByPlaceholder(/ibuprofen/i).fill(name)
    await page.getByRole('button', { name: 'Create' }).click()

    await expect(page).toHaveURL(/\/inventory\/\d+$/)
    // Navigate back and confirm the card is listed.
    await page.getByRole('link', { name: /back to inventory/i }).click()
    await expect(page.locator('[data-testid="product-card"]').filter({ hasText: name })).toBeVisible()
  })

  test('create a stock item with two initial batches', async ({ page }) => {
    const name = `Batch test ${Date.now()}`

    await page.getByRole('button', { name: '+ New' }).click()

    await chooseStockCategory(page)
    await page.getByPlaceholder(/ibuprofen/i).fill(name)

    const addBatchBtn = page.getByRole('button', { name: 'Add batch' })
    await addBatchBtn.click()
    await addBatchBtn.click()

    const qtyInputs = page.getByLabel(/Batch \d+ quantity/)
    await qtyInputs.nth(0).fill('3')
    await qtyInputs.nth(1).fill('5')

    await page.getByRole('button', { name: 'Create' }).click()

    // Detail page shows total 8 units across the two lots.
    await expect(page).toHaveURL(/\/inventory\/\d+$/)
    await expect(page.getByText('8 total')).toBeVisible()
  })

  test('delete a stock item from its detail page', async ({ page }) => {
    const name = `Delete item ${Date.now()}`

    await page.getByRole('button', { name: '+ New' }).click()

    await chooseStockCategory(page)
    await page.getByPlaceholder(/ibuprofen/i).fill(name)
    await page.getByRole('button', { name: 'Create' }).click()
    await expect(page).toHaveURL(/\/inventory\/\d+$/)

    await chooseFromMoreMenu(page, 'menu-delete')
    await page.getByRole('dialog').getByRole('button', { name: 'Delete stock' }).click()

    await expect(page).toHaveURL('/inventory')
    await expect(page.locator('[data-testid="product-card"]').filter({ hasText: name })).toHaveCount(0)
  })

  test('add and delete a lot from the detail page', async ({ page }) => {
    const name = `Lot flow ${Date.now()}`

    // Create an empty stock first.
    await page.getByRole('button', { name: '+ New' }).click()
    await chooseStockCategory(page)
    await page.getByPlaceholder(/ibuprofen/i).fill(name)
    await page.getByRole('button', { name: 'Create' }).click()
    await expect(page).toHaveURL(/\/inventory\/\d+$/)

    // Detail page still hosts lot CRUD. The form opens from "Manual", one of
    // the two ways in (the other is the camera).
    await page.getByTestId('add-lot-manual').click()
    await page.getByPlaceholder('0').fill('3')
    await page.getByRole('button', { name: 'Save' }).click()
    // Wait for the optimistic lot to settle into the list.
    await expect(page.getByText('3 total', { exact: false })).toBeVisible({ timeout: 10_000 })

    // Delete the lot: the lots' «Edit» mode (T153) shows its trash, scoped
    // to the row by the stable test ids, then confirm.
    const lotRow = page.getByTestId('lot-row').first()
    await enterEditMode(page)
    await lotRow.getByTestId('row-delete').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()

    await expect(page.getByText('0 total', { exact: false })).toBeVisible({ timeout: 10_000 })
  })
})

test.describe('Inventory — lot rows', () => {
  // #194: a row with a boxes expander (a 44 px control) and a row without one
  // are the same height, so the last row of a mixed list does not look squeezed.
  // Read-only on the seed's Metformin (MET-A has boxes, MET-C has none).
  test('lot rows with and without a boxes expander share one height', async ({ page }) => {
    await loginAsUser1(page)
    await goToStockDetail(page, 'metformin')
    const withBoxes = page.getByTestId('lot-row').filter({ hasText: 'MET-A' })
    const withoutBoxes = page.getByTestId('lot-row').filter({ hasText: 'MET-C' })
    await expect(withBoxes.getByTestId('group-expander')).toBeVisible()
    await expect(withoutBoxes.getByTestId('group-expander')).toHaveCount(0)

    // clientHeight: without the separator line, which only rows after the first carry.
    const heightWith = await withBoxes.evaluate((row) => row.clientHeight)
    const heightWithout = await withoutBoxes.evaluate((row) => row.clientHeight)
    expect(heightWithout).toBe(heightWith)
  })
})
