import { expect, test } from '@playwright/test'
import { loginAsUser1 } from './helpers.js'

/**
 * Bottom bar, "expanding label" (T229): the current tab is a pill with its icon
 * and label, the others show their icon only, and one pill (the list's
 * `::before`, anchored to the current tab) slides between tabs. jsdom applies
 * no CSS, so these contracts live here.
 */

// Each tab's label (tab > [iconWrap, label]) as the user sees it.
const readLabels = (nav) =>
  nav.evaluate((el) =>
    [...el.querySelectorAll('li > a, li > button')].map((tab) => {
      const label = tab.querySelector(':scope > span:last-child')
      const r = label.getBoundingClientRect()
      return {
        text: label.textContent,
        current: tab.getAttribute('aria-current') === 'page',
        shown: getComputedStyle(label).opacity === '1' && r.width > 0,
        whole: label.scrollWidth <= label.clientWidth + 1,
      }
    }),
  )

// Waits for the slide (and the labels' transitions) to finish.
const settled = (nav) =>
  expect.poll(() => nav.locator('ul').evaluate((ul) => ul.getAnimations({ subtree: true }).length)).toBe(0)

test.describe('Bottom bar', () => {
  test.use({ viewport: { width: 412, height: 915 } })

  test.beforeEach(async ({ page }) => {
    await loginAsUser1(page)
    await page.waitForURL('/')
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
  })

  test('only the current tab shows its label, whole; the others keep it as their name', async ({ page }) => {
    const nav = page.getByRole('navigation', { name: 'Main' })
    await settled(nav)
    const labels = await readLabels(nav)

    expect(labels.map(({ text }) => text)).toEqual(['Routines', 'Inventory', 'History', 'Settings'])
    expect(labels.filter((l) => l.current)).toEqual([{ text: 'Routines', current: true, shown: true, whole: true }])
    expect(labels.filter((l) => !l.current).every((l) => !l.shown)).toBe(true)
    for (const name of ['Inventory', 'History', 'Settings']) {
      await expect(nav.getByRole('link', { name })).toBeVisible()
    }
  })

  test('the pill sits on the current tab after a slide', async ({ page }) => {
    const nav = page.getByRole('navigation', { name: 'Main' })
    await nav.getByRole('link', { name: 'Inventory' }).click()
    await expect(nav.getByRole('link', { name: 'Inventory' })).toHaveAttribute('aria-current', 'page')
    await settled(nav)

    const { pill, tab } = await nav.locator('ul').evaluate((ul) => {
      const before = getComputedStyle(ul, '::before')
      const box = ul.getBoundingClientRect()
      const current = ul.querySelector('[aria-current="page"]').getBoundingClientRect()
      return {
        pill: { left: box.left + parseFloat(before.left), width: parseFloat(before.width) },
        tab: { left: current.left, width: current.width },
      }
    })
    expect(Math.abs(pill.left - tab.left)).toBeLessThanOrEqual(1)
    expect(Math.abs(pill.width - tab.width)).toBeLessThanOrEqual(1)
  })
})
