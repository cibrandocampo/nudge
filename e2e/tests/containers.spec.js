import { test, expect } from '@playwright/test'
import {
  SEED,
  apiToken,
  expectPendingBadge,
  goOffline,
  goOnline,
  goToDashboard,
  goToInventory,
  goToStockDetail,
  loginAsUser1,
  resetSeed,
  routineCard,
  stockCard,
  waitForSyncDrain,
} from './helpers.js'

/**
 * Container stocks (docs/plans/container-stocks.md): a bottle product's open
 * bottles, their dial, opening and emptying, the inventory swipe, the routine
 * toast, the CIMA suggestion and an offline level change. Real touch events for
 * the dial and the swipe (CDP), like swipe-to-consume.spec.
 */
test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true })

const EMADINE = SEED.containers.emadine
const bottles = (page) => page.getByTestId('open-container')
const dial = (page, name) => page.getByRole('slider', { name: `How much is left in ${name}` })
const isLevelPatch = (r) => /\/stock\/\d+\/containers\/\d+\/$/.test(r.url()) && r.request().method() === 'PATCH'

/**
 * The element's box once the page has stopped moving it. The product page
 * keeps growing above the dials while the CIMA details load (47 px here), so a
 * box read too early sends the finger above the dial and nothing is saved (#223).
 */
async function settledBox(locator) {
  let previous = await locator.boundingBox()
  for (;;) {
    await locator.page().waitForTimeout(150)
    const box = await locator.boundingBox()
    if (box.x === previous.x && box.y === previous.y && box.height === previous.height) return box
    previous = box
  }
}

/** Touch-drag from one point to another in `steps` moves, then lift. */
async function drag(page, from, to, steps = 10) {
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, x, y) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  await touch('touchStart', from.x, from.y)
  for (let i = 1; i <= steps; i += 1) {
    await touch('touchMove', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps)
    await page.waitForTimeout(16)
  }
  await touch('touchEnd')
}

/**
 * Another device of the same account, as the API: `setLevel` sets the Home bottle's level now,
 * by the server's clock. Built while the page is online (it needs the page's session).
 */
async function otherDevice(page, request) {
  const stockId = new URL(page.url()).pathname.split('/').pop()
  const headers = { Authorization: `Bearer ${await apiToken(page)}` }
  const stock = await (await request.get(`/api/stock/${stockId}/`, { headers })).json()
  const home = stock.open_containers.find((c) => c.label === EMADINE.home.label)
  return {
    async setLevel(level) {
      const res = await request.patch(`/api/stock/${stockId}/containers/${home.id}/`, { headers, data: { level } })
      expect(res.status()).toBe(200)
    },
  }
}

test.describe('Container stocks', () => {
  test.beforeEach(async ({ page, context }) => {
    await resetSeed(context)
    await loginAsUser1(page)
  })

  test('the product page shows the open bottles with their dials and the sealed count', async ({ page }) => {
    await goToStockDetail(page, 'emadine')
    await expect(page.getByRole('heading', { name: 'Open bottles' })).toBeVisible()
    await expect(bottles(page)).toHaveCount(2)
    await expect(dial(page, EMADINE.home.label)).toHaveAttribute('aria-valuetext', '¾')
    await expect(page.getByText(`${EMADINE.sealed} sealed`).first()).toBeVisible()
    await expect(page.getByTestId('consume-one')).toHaveCount(0)
    // The unnamed bottle is 4 days from its discard-by date: amber.
    const reserveBottle = bottles(page).filter({ has: page.getByRole('slider', { name: /Opened/ }) })
    await expect(reserveBottle).toHaveAttribute('data-severity', 'soon')
  })

  test('renaming a bottle from its pencil keeps the new name after a reload', async ({ page }) => {
    await goToStockDetail(page, 'emadine')
    // The pencil's box (filled on hover and offline) never covers the name.
    const homeRow = bottles(page).filter({ has: dial(page, EMADINE.home.label) })
    const nameBox = await homeRow.getByText(EMADINE.home.label, { exact: true }).boundingBox()
    const pencilBox = await homeRow.getByTestId('rename-container').boundingBox()
    expect(pencilBox.x).toBeGreaterThanOrEqual(nameBox.x + nameBox.width)
    await page.getByRole('button', { name: `Rename ${EMADINE.home.label}` }).click()
    const dialog = page.getByRole('dialog', { name: 'Rename the bottle' })
    const name = dialog.getByRole('textbox', { name: /Name/ })
    await expect(name).toHaveValue(EMADINE.home.label)
    await name.fill('Bag')
    const saved = page.waitForResponse(isLevelPatch)
    await dialog.getByRole('button', { name: 'Save' }).click()
    expect((await saved).ok()).toBe(true)
    await expect(dial(page, 'Bag')).toBeVisible()

    await page.reload()
    await expect(dial(page, 'Bag')).toBeVisible()
    // A rename is not a reading: the level stays as it was.
    await expect(dial(page, 'Bag')).toHaveAttribute('aria-valuetext', '¾')
  })

  test('dragging the needle to F saves Full once, on release', async ({ page }) => {
    await goToStockDetail(page, 'emadine')
    const gauge = dial(page, EMADINE.home.label)
    await gauge.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const box = await settledBox(gauge)
    let patches = 0
    page.on('request', (r) => {
      if (/\/containers\/\d+\/$/.test(r.url()) && r.method() === 'PATCH') patches += 1
    })
    const saved = page.waitForResponse(isLevelPatch)
    // From the top of the dial (½) to its right end (F).
    await drag(
      page,
      { x: box.x + box.width / 2, y: box.y + box.height * 0.2 },
      { x: box.x + box.width - 4, y: box.y + box.height * 0.82 },
    )
    const response = await saved
    expect(response.ok()).toBe(true)
    expect(JSON.parse(response.request().postData()).level).toBe(4)
    await expect(gauge).toHaveAttribute('aria-valuetext', 'Full')
    expect(patches).toBe(1)
  })

  test('dragging the Reserve needle to the dial’s end finishes the bottle after two seconds, and Undo reopens it', async ({
    page,
  }) => {
    await goToStockDetail(page, 'emadine')
    const reserveBottle = bottles(page).filter({ has: page.getByRole('slider', { name: /Opened/ }) })
    const gauge = reserveBottle.getByRole('slider')
    await gauge.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const box = await settledBox(gauge)
    let emptiedAt = null
    page.on('request', (r) => {
      if (/\/empty\/$/.test(r.url())) emptiedAt = Date.now()
    })
    // From the top of the dial (½) to its left end, past Reserve.
    await drag(
      page,
      { x: box.x + box.width / 2, y: box.y + box.height * 0.2 },
      { x: box.x + 4, y: box.y + box.height * 0.82 },
    )
    const releasedAt = Date.now()
    await expect(gauge).toHaveAttribute('data-emptying', 'true')
    await expect(gauge).toHaveAttribute('aria-valuetext', 'Empty')
    const toast = page.getByTestId('toast-success')
    await expect(toast).toContainText(`Bottle of ${SEED.stocks.emadine} finished`, { timeout: 5000 })
    expect(emptiedAt - releasedAt).toBeGreaterThanOrEqual(1500)
    await expect(bottles(page)).toHaveCount(1)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    const reopened = page.waitForResponse((r) => /\/reopen\/$/.test(r.url()))
    await toast.getByRole('button', { name: 'Undo' }).click()
    expect((await reopened).ok()).toBe(true)
    await expect(bottles(page)).toHaveCount(2)
    await expect(reserveBottle.getByRole('slider')).toHaveAttribute('aria-valuetext', 'Reserve')
  })

  test('a needle taken back up within the two seconds finishes nothing: the new level is saved', async ({ page }) => {
    await goToStockDetail(page, 'emadine')
    const reserveBottle = bottles(page).filter({ has: page.getByRole('slider', { name: /Opened/ }) })
    const gauge = reserveBottle.getByRole('slider')
    await gauge.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const box = await settledBox(gauge)
    let emptied = false
    page.on('request', (r) => {
      if (/\/empty\/$/.test(r.url())) emptied = true
    })
    const top = { x: box.x + box.width / 2, y: box.y + box.height * 0.2 }
    const end = { x: box.x + 4, y: box.y + box.height * 0.82 }
    await drag(page, top, end)
    await expect(gauge).toHaveAttribute('data-emptying', 'true')
    const saved = page.waitForResponse(isLevelPatch)
    await drag(page, end, top)
    const response = await saved
    expect(JSON.parse(response.request().postData()).level).toBe(2)
    await expect(gauge).not.toHaveAttribute('data-emptying')
    await page.waitForTimeout(2500)
    expect(emptied).toBe(false)
    await expect(bottles(page)).toHaveCount(2)
  })

  test('from the keyboard, one step below Reserve finishes the bottle', async ({ page }) => {
    await goToStockDetail(page, 'emadine')
    const reserveBottle = bottles(page).filter({ has: page.getByRole('slider', { name: /Opened/ }) })
    const gauge = reserveBottle.getByRole('slider')
    await gauge.focus()
    const emptied = page.waitForResponse((r) => /\/empty\/$/.test(r.url()))
    await page.keyboard.press('ArrowLeft')
    await expect(gauge).toHaveAttribute('aria-valuetext', 'Empty')
    expect((await emptied).ok()).toBe(true)
    await expect(bottles(page)).toHaveCount(1)
  })

  test('opening with a name, then Undo, gives the sealed bottle back', async ({ page }) => {
    await goToStockDetail(page, 'emadine')
    await page.getByTestId('open-container-button').click()
    await page.getByRole('textbox', { name: /Name/ }).fill('Bag')
    await page.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(dial(page, 'Bag')).toHaveAttribute('aria-valuetext', 'Full')
    await page.getByTestId('toast-success').getByRole('button', { name: 'Undo' }).click()
    await expect(dial(page, 'Bag')).toHaveCount(0)
    await expect(page.getByTestId('open-container-button')).toContainText('1 sealed')
  })

  test('swiping a bottle row in the inventory opens the sheet and takes nothing', async ({ page }) => {
    await goToInventory(page)
    const row = stockCard(page, 'emadine').first()
    await expect(row.getByTestId('row-bottles').getByRole('img', { name: 'Level: Reserve' })).toBeVisible()
    let consumed = false
    page.on('request', (r) => {
      if (/\/consume\/$/.test(r.url())) consumed = true
    })
    const link = row.getByTestId('row-open-detail')
    await link.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const box = await settledBox(link)
    const y = box.y + box.height / 2
    await drag(page, { x: box.x + box.width / 3, y }, { x: box.x + box.width / 3 + 240, y }, 12)
    await expect(page.getByTestId('container-sheet')).toBeVisible()
    await expect(page.getByTestId('container-sheet').getByRole('slider')).toHaveCount(2)
    expect(consumed).toBe(false)
  })

  test('the inventory row says a bottle is to be discarded soon', async ({ page }) => {
    await goToInventory(page)
    await expect(stockCard(page, 'emadine').first().getByTestId('row-reason')).toContainText('discard a bottle by')
  })

  test('completing the eye-drops routine offers "How much is left?" beside Undo', async ({ page }) => {
    await goToDashboard(page)
    const card = routineCard(page, 'eyeDrops')
    await expect(card.getByTestId('stock-line')).toHaveText(SEED.stocks.emadine)
    // On a phone the check sits under the card (the swipe reveals it): press it.
    await card.getByRole('button', { name: 'Mark as done' }).focus()
    await page.keyboard.press('Enter')
    const toast = page.getByTestId('toast-success')
    await expect(toast.getByRole('button', { name: 'Undo' })).toBeVisible()
    await toast.getByRole('button', { name: 'How much is left?' }).click()
    await expect(page.getByRole('dialog', { name: `How much ${SEED.stocks.emadine} is left?` })).toBeVisible()
  })

  test('a level set offline is queued and synced when back online', async ({ page, context }) => {
    await goToStockDetail(page, 'emadine')
    await goOffline(page, context)
    const gauge = dial(page, EMADINE.home.label)
    await gauge.focus()
    await page.keyboard.press('ArrowLeft')
    await expect(gauge).toHaveAttribute('aria-valuetext', '½')
    await expectPendingBadge(page, { count: 1 })
    await goOnline(page, context)
    await waitForSyncDrain(page)
    await page.reload()
    await expect(dial(page, EMADINE.home.label)).toHaveAttribute('aria-valuetext', '½')
  })

  // The bottle's level is the reading taken last, by when it was taken, not by when it reaches
  // the server. "Another device" is the API, called from outside the browser (unaffected by
  // its offline switch), with the same account.
  test('a reading taken offline before a newer one elsewhere is refused on sync, and says why', async ({
    page,
    context,
    request,
  }) => {
    await goToStockDetail(page, 'emadine')
    const other = await otherDevice(page, request)

    await goOffline(page, context)
    const gauge = dial(page, EMADINE.home.label)
    await gauge.focus()
    await page.keyboard.press('ArrowLeft')
    await expect(gauge).toHaveAttribute('aria-valuetext', '½')
    await expectPendingBadge(page, { count: 1 })

    // Later, on the other device, with the connection: a quarter left.
    await page.waitForTimeout(1_100)
    await other.setLevel(1)

    await goOnline(page, context)
    const badge = page.getByTestId('pending-badge')
    await expect(badge).toHaveAttribute('data-state', 'error', { timeout: 15_000 })
    await badge.click()
    await page.getByRole('button', { name: /show error details/i }).click()
    await expect(page.getByTestId('error-detail')).toHaveText('Not saved: a newer level was set for this bottle.')

    await page.reload()
    await expect(dial(page, EMADINE.home.label)).toHaveAttribute('aria-valuetext', '¼')
  })

  test('a reading taken offline after one elsewhere wins when it syncs, though it arrives last', async ({
    page,
    context,
    request,
  }) => {
    await goToStockDetail(page, 'emadine')
    const other = await otherDevice(page, request)
    await goOffline(page, context)

    // First the other device, with the connection: a quarter left.
    await other.setLevel(1)
    await page.waitForTimeout(1_100)

    // Then this one, offline: half left. It reaches the server last, and was also taken last.
    const gauge = dial(page, EMADINE.home.label)
    await gauge.focus()
    await page.keyboard.press('ArrowLeft')
    await expect(gauge).toHaveAttribute('aria-valuetext', '½')
    await expectPendingBadge(page, { count: 1 })

    await goOnline(page, context)
    await waitForSyncDrain(page)
    await page.reload()
    await expect(dial(page, EMADINE.home.label)).toHaveAttribute('aria-valuetext', '½')
  })

  test('the CIMA suggestion sets the Avancort period after opening, as the owner corrects it', async ({ page }) => {
    await goToStockDetail(page, 'avancort')
    const offer = page.getByTestId('container-offer')
    await expect(offer).toBeVisible()
    // Already a bottle product: only the period is asked, not the kind.
    await expect(offer.getByRole('checkbox', { name: /says it is a/ })).toHaveCount(0)
    await expect(offer.getByTestId('container-offer-text')).toContainText(SEED.regulatory.avancort.shelfLifeSentence)
    await expect(offer.getByRole('spinbutton', { name: 'Amount' })).toHaveValue('2')
    await expect(offer.getByRole('combobox', { name: 'Unit' })).toHaveValue('months')
    // The owner corrects the period: 3 months instead of the 2 read.
    await offer.getByRole('spinbutton', { name: 'Amount' }).fill('3')
    const answered = page.waitForResponse(
      (r) => /\/container-offer\/$/.test(r.url()) && r.request().method() === 'POST',
    )
    await offer.getByRole('button', { name: 'Confirm' }).click()
    const answer = await answered
    expect(JSON.parse(answer.request().postData())).toEqual({ accept: true, kind: 'container', use_within_days: 90 })
    const saved = await answer.json()
    expect(saved).toMatchObject({ kind: 'container', use_within_days: 90, use_within_set: true })
    await expect(offer).toHaveCount(0)
    await page.reload()
    await expect(page.getByTestId('container-offer')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Open bottles' })).toBeVisible()
  })
})
