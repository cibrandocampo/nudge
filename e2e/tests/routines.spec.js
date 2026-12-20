import { test, expect } from '@playwright/test'
import { chooseFromMoreMenu, login } from './helpers.js'

const ROUTINE_NAME = `E2E routine ${Date.now()}`

test.describe('Routines', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    await expect(page.getByTestId('offline-banner')).toBeHidden()
  })

  test('navigate to new routine form', async ({ page }) => {
    await page.getByRole('link', { name: '+ New routine' }).click()
    await expect(page).toHaveURL('/routines/new')
    await expect(page.getByText('New routine')).toBeVisible()
  })

  test('create a routine with a weekly interval via the picker', async ({ page }) => {
    await page.goto('/routines/new')

    await page.getByPlaceholder(/change water filter/i).fill(ROUTINE_NAME)

    // Switch the IntervalPicker unit to Weeks; default value = 1.
    await page.getByRole('combobox', { name: 'Unit' }).selectOption('weeks')

    await page.getByRole('button', { name: 'Save' }).click()

    // Should redirect to routine detail
    await expect(page).toHaveURL(/\/routines\/\d+$/)
    await expect(page.getByText(ROUTINE_NAME)).toBeVisible()
    await expect(page.getByText('Every week')).toBeVisible()
  })

  test('edit a routine', async ({ page }) => {
    // Create first
    await page.goto('/routines/new')
    const name = `Edit test ${Date.now()}`
    await page.getByPlaceholder(/change water filter/i).fill(name)
    await page.getByRole('button', { name: 'Save' }).click()
    await page.waitForURL(/\/routines\/\d+$/)

    // Edit (T182: pencil is now a button, not a link).
    await page.getByRole('button', { name: 'Edit' }).click()
    await expect(page).toHaveURL(/\/routines\/\d+\/edit$/)

    const newName = name + ' (edited)'
    const nameInput = page.getByPlaceholder(/change water filter/i)
    await nameInput.clear()
    await nameInput.fill(newName)
    await page.getByRole('button', { name: 'Save' }).click()
    await page.waitForURL(/\/routines\/\d+$/)

    await expect(page.getByText(newName)).toBeVisible()
  })

  test('an edit someone else overtook says so, loads their version, and the next save goes through', async ({
    page,
  }) => {
    await page.goto('/routines/new')
    const name = `Two tabs ${Date.now()}`
    await page.getByPlaceholder(/change water filter/i).fill(name)
    await page.getByRole('button', { name: 'Save' }).click()
    await page.waitForURL(/\/routines\/\d+$/)
    const editUrl = `${new URL(page.url()).pathname}/edit`

    // Both tabs open the form on the same version.
    await page.goto(editUrl)
    const first = page.getByPlaceholder(/change water filter/i)
    await expect(first).toHaveValue(name)
    const other = await page.context().newPage()
    await other.goto(editUrl)
    const second = other.getByPlaceholder(/change water filter/i)
    await expect(second).toHaveValue(name)

    // The other tab saves first.
    await second.fill(`${name} (theirs)`)
    await other.getByRole('button', { name: 'Save' }).click()
    await other.waitForURL(/\/routines\/\d+$/)
    await other.close()

    // This tab's save was based on the older version: refused, explained, and the form reloaded.
    await first.fill(`${name} (mine)`)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('alert')).toHaveText(
      'Someone else changed this meanwhile. The current version is loaded; try again.',
    )
    await expect(first).toHaveValue(`${name} (theirs)`)
    await expect(page).toHaveURL(/\/edit$/)

    // Trying again on the current version goes through.
    await first.fill(`${name} (mine)`)
    await page.getByRole('button', { name: 'Save' }).click()
    await page.waitForURL(/\/routines\/\d+$/)
    await expect(page.getByText(`${name} (mine)`)).toBeVisible()
  })

  test('delete a routine', async ({ page }) => {
    // Create first
    await page.goto('/routines/new')
    const name = `Delete test ${Date.now()}`
    await page.getByPlaceholder(/change water filter/i).fill(name)
    await page.getByRole('button', { name: 'Save' }).click()
    await page.waitForURL(/\/routines\/\d+$/)

    // Delete — opens ConfirmModal, then confirm
    await chooseFromMoreMenu(page, 'menu-delete')
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
    await expect(page).toHaveURL('/')
  })

  test('interval custom value and unit', async ({ page }) => {
    await page.goto('/routines/new')
    await page.getByPlaceholder(/change water filter/i).fill(`Interval test ${Date.now()}`)

    // Pick Months via the unit select, then set the amount to 6.
    await page.getByRole('combobox', { name: 'Unit' }).selectOption('months')
    await page.getByRole('textbox', { name: 'months' }).fill('6')

    await page.getByRole('button', { name: 'Save' }).click()
    await page.waitForURL(/\/routines\/\d+$/)

    await expect(page.getByText('Every 6 months')).toBeVisible()
  })

  test('routine form validation — empty name', async ({ page }) => {
    await page.goto('/routines/new')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText(/Name is required/)).toBeVisible()
  })
})
