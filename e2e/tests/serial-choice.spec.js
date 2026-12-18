import { test, expect } from '@playwright/test'
import { SEED, loginAsUser1, resetSeed, goToStockDetail } from './helpers.js'

/**
 * T261 — a product with one unit per pack (a sensor) is consumed by serial:
 * the picker asks the lot, then the serial, and the history records the one
 * chosen (docs/plans/serial-choice-for-single-unit-packs.md). The seed's
 * "CGM sensors" holds CGM-A (three serialized sensors and one without a
 * serial) and CGM-B (one sensor). Multi-unit products keep the lot-only
 * picker: `consumption-rules.spec.js` covers Metformin.
 *
 * Every test mutates stock, so each starts from a fresh seed.
 */

const CGM = SEED.lots.CGM

async function api(page, path, init = {}) {
  return page.evaluate(
    async ({ path, init }) => {
      const token = await window.e2eToken()
      const res = await fetch(path, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      })
      if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status}: ${await res.text()}`)
      return res.json()
    },
    { path, init },
  )
}

async function fetchSensors(page) {
  const data = await api(page, '/api/stock/')
  return (data.results ?? data).find((s) => s.name === SEED.stocks.cgmSensors)
}

const lotIdOf = (stock, serial) => stock.lots.find((lot) => lot.serial_number === serial).id

/** In an open picker: pick lot `lotNumber`, go on, pick `serial`, confirm. */
async function pickLotThenSerial(dialog, { lotNumber, serial, confirm }) {
  await dialog.getByRole('radio').filter({ hasText: lotNumber }).click()
  await dialog.getByRole('button', { name: confirm }).click()
  await expect(dialog.getByRole('heading', { name: 'Which serial number?' })).toBeVisible()
  // The first sensor in consumption order comes preselected.
  await expect(dialog.getByRole('radio', { name: new RegExp(CGM.A_SERIALS[0]) })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await dialog.getByRole('radio', { name: new RegExp(serial) }).click()
  await dialog.getByTestId('serial-confirm').click()
}

test.describe('Serial choice for single-unit packs', () => {
  test.beforeEach(async ({ page, context }) => {
    await resetSeed(context)
    await loginAsUser1(page)
  })

  test('the product page asks the lot, then the serial, and the history records it', async ({ page }) => {
    const serial = CGM.A_SERIALS[1]
    await goToStockDetail(page, 'cgmSensors')
    const before = await fetchSensors(page)

    await page.getByTestId('consume-one').click()
    const dialog = page.getByRole('dialog')
    const consumed = page.waitForResponse(
      (r) => /\/stock\/\d+\/consume\/$/.test(r.url()) && r.request().method() === 'POST',
    )
    await pickLotThenSerial(dialog, { lotNumber: CGM.A, serial, confirm: 'Consume 1' })
    const response = await consumed
    expect(response.ok()).toBe(true)
    await expect(dialog).toBeHidden()

    expect(response.request().postDataJSON().lot_selections).toEqual([{ lot_id: lotIdOf(before, serial), quantity: 1 }])
    const after = await fetchSensors(page)
    expect(after.lots.map((lot) => lot.serial_number)).not.toContain(serial)

    await page.getByTestId('stock-history').click()
    // The history card names the consumed sensor by its serial.
    await page.waitForURL(/\/history/)
    await expect(page.getByTestId('history-entry').filter({ hasText: serial })).toHaveCount(1)
  })

  test('a routine on the product asks the serial too', async ({ page }) => {
    const serial = CGM.A_SERIALS[2]
    const name = `Change CGM sensor ${Date.now()}`
    const stock = await fetchSensors(page)
    await api(page, '/api/routines/', {
      method: 'POST',
      body: JSON.stringify({ name, interval_hours: 240, stock: stock.id, stock_usage: 1 }),
    })

    await page.goto('/')
    const card = page.getByTestId('routine-card').filter({ hasText: name })
    const logged = page.waitForResponse(
      (r) => /\/routines\/\d+\/log\/$/.test(r.url()) && r.request().method() === 'POST',
    )
    await card.getByRole('button', { name: 'Done' }).click()
    const dialog = page.getByRole('dialog')
    await pickLotThenSerial(dialog, { lotNumber: CGM.A, serial, confirm: 'Confirm' })
    const response = await logged
    expect(response.ok()).toBe(true)
    expect(response.request().postDataJSON().lot_selections).toEqual([{ lot_id: lotIdOf(stock, serial), quantity: 1 }])

    await goToStockDetail(page, 'cgmSensors')
    await page.getByTestId('stock-history').click()
    // The history card names the consumed sensor by its serial.
    await page.waitForURL(/\/history/)
    await expect(page.getByTestId('history-entry').filter({ hasText: serial })).toHaveCount(1)
  })
})
