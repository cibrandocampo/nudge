import { expect } from '@playwright/test'
import { SEED } from './constants.js'
import { stockCard } from './locators.js'
import { chooseFromMoreMenu, enterEditMode, goToInventory, goToStockDetail } from './navigation.js'

// Creating a stock starts with step ①: what the product is. Medical shows the
// full form (GTIN and national code); other hides the national code. Where the
// browser has a camera (specs launched with the fake one) step ② asks for the
// pack: these flows fill the form by hand.
export async function chooseStockCategory(page, category = 'medical') {
  await page.getByTestId(`stock-category-${category}`).click()
  const name = page.getByPlaceholder(/ibuprofen/i)
  const byHand = page.getByTestId('stock-pack-manual')
  await expect(name.or(byHand)).toBeVisible()
  if (await byHand.isVisible()) await byHand.click()
  await expect(name).toBeVisible()
}

export async function createStock(page, { name }) {
  await goToInventory(page)
  await page.getByRole('button', { name: '+ New' }).click()
  await chooseStockCategory(page)
  await page.getByPlaceholder(/ibuprofen/i).fill(name)
  await page.getByRole('button', { name: 'Create' }).click()
  // Create navigates to the detail page — go back to the list before returning.
  await page.waitForURL(/\/inventory\/\d+$/)
  await page.getByRole('link', { name: /back to inventory/i }).click()
  await expect(stockCard(page, name)).toBeVisible()
}

export async function deleteStock(page, stockKeyOrName) {
  const name = SEED.stocks[stockKeyOrName] ?? stockKeyOrName
  await goToStockDetail(page, stockKeyOrName)
  await chooseFromMoreMenu(page, 'menu-delete')
  await page.getByRole('dialog').getByRole('button', { name: 'Delete stock' }).click()
  await page.waitForURL('/inventory')
  await expect(page.getByTestId('product-card').filter({ hasText: name })).toHaveCount(0)
}

/**
 * Add a lot to an existing stock from its detail page.
 * @param {{ quantity: number, expiryDate?: string, lotNumber?: string }}
 *   `expiryDate` must be ISO `YYYY-MM-DD`. `lotNumber` can be empty for
 *   lots without SN (dedup tests).
 */
export async function addLot(page, stockKeyOrName, { quantity, expiryDate = '', lotNumber = '' }) {
  await goToStockDetail(page, stockKeyOrName)
  // The stock detail offers two ways in, Automatic (camera) and Manual; the
  // helper types the values, so it takes Manual.
  await page.getByTestId('add-lot-manual').click()
  await page.locator('input[type="number"]').first().fill(String(quantity))
  if (expiryDate) await page.locator('input[type="date"]').first().fill(expiryDate)
  if (lotNumber) {
    // The batch number and the serial start folded (T049); quantity and expiry
    // are the only fields on screen until the reveal control is pressed. It
    // disappears once nothing is left folded, so this is a one-time click.
    const moreFields = page.getByTestId('more-fields')
    if (await moreFields.count()) await moreFields.click()
    const lotInput = page.getByTestId('lot-input')
    await lotInput.fill(lotNumber)
    // The lot-number input opens a custom Combobox listbox on focus
    // (PR #56). The popover is anchored to the input and overlaps the
    // "Save" button below; if it stays open Playwright's click
    // lands on the listbox option and never reaches the submit. Escape
    // dismisses it via the component's `useEscapeKey` hook (`blur`
    // alone does not — closing is gated on `useClickOutside`).
    await lotInput.press('Escape')
  }
  await page.getByRole('button', { name: 'Save' }).click()

  // Saving a lot whose quantity disagrees with what the product has learned
  // (`default_lot_quantity`) raises the product-values question — the modal
  // from T031/T033. Either answer creates the lot; it asks which product
  // values to write, not whether to save. Keeping the stored values is the
  // neutral answer for callers that are testing lots, not product learning.
  // Left unanswered, its overlay swallows every later click on the page.
  const keepValues = page.getByTestId('stock-values-keep')
  if (await keepValues.isVisible().catch(() => false)) {
    await keepValues.click()
  }
  await expect(page.getByTestId('stock-values-confirm')).toHaveCount(0)
}

export async function deleteLot(page, stockKeyOrName, lotNumber) {
  await goToStockDetail(page, stockKeyOrName)
  // T169 renamed the lot row CSS class to `cardLotRow`; the substring
  // `[class*="lotRow"]` selector is case-sensitive and no longer
  // matches. Use the stable `data-testid="lot-row"` instead.
  const row = page.getByTestId('lot-row').filter({ hasText: lotNumber }).first()
  // Lot deletes only show in the lots' «Edit» mode (T153).
  await enterEditMode(page)
  await row.getByTestId('row-delete').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
}

/**
 * Consume N units of a stock from the inventory list (single-unit quick
 * button, tapped `quantity` times).
 */
export async function consumeStock(page, stockKeyOrName, quantity = 1) {
  await goToInventory(page)
  // `.first()` for the same reason as `goToStockDetail`: a pinned product has
  // a row in Destacados and another in its group, and both decrement the same
  // stock.
  const card = stockCard(page, stockKeyOrName).first()
  for (let i = 0; i < quantity; i += 1) {
    // Focus + Enter: on touch the button sits behind the row (T130).
    await card.getByRole('button', { name: 'Consume 1 unit' }).focus()
    await page.keyboard.press('Enter')
  }
}

/**
 * Share (or toggle — call twice to unshare) a stock with a contact.
 * The card on the inventory list has no share button after T090+; sharing
 * is edited from the stock detail page via «More» → Edit → StockFormPage
 * → ShareWithSection → ShareModal.
 */
export async function shareStockWith(page, stockKeyOrName, username) {
  await goToStockDetail(page, stockKeyOrName)
  await chooseFromMoreMenu(page, 'menu-edit')
  await page.waitForURL(/\/inventory\/\d+\/edit$/)
  // The ShareWithSection header button label is "Share with…" (with the
  // ellipsis). Match it exactly so the "Unshare with <name>" chip remove
  // button — which also contains "share with" — is not selected.
  await page.getByRole('button', { name: 'Share with…', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.locator('li').filter({ hasText: username }).click()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.getByRole('button', { name: 'Save' }).click()
  await page.waitForURL(/\/inventory\/\d+$/)
}

/** The new stock form at step ②: "+ New", then the category. */
export async function startNewStock(page, category) {
  await goToInventory(page)
  await page.getByRole('button', { name: '+ New' }).click()
  await page.getByTestId(`stock-category-${category}`).click()
}

/** Step ② with a fake camera: scan, then wait for the lookup to hand over the form. */
export async function scanThePack(page) {
  await page.getByTestId('stock-pack-scan').click()
  await expect(page.getByPlaceholder(/ibuprofen/i)).toBeVisible({ timeout: 20_000 })
}
