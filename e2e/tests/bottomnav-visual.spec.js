import { expect, test } from '@playwright/test'
import { goToSettings, loginAsUser1, loginAsUser2, resetSeed } from './helpers.js'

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

  test('tabs that take no part in a change stay put while the labels swap', async ({ page }) => {
    // One label folds as the other unfolds: if one ran ahead, the bar would
    // hold both for a moment and squeeze the other icons, which then sprang
    // back (a 20 px wobble of Routines and Inventory on History → Settings).
    const nav = page.getByRole('navigation', { name: 'Main' })
    await nav.getByRole('link', { name: 'History' }).click()
    await expect(nav.getByRole('link', { name: 'History' })).toHaveAttribute('aria-current', 'page')
    await settled(nav)

    const frames = await nav.locator('ul').evaluate(async (ul) => {
      const icons = () => [...ul.children].slice(0, 2).map((li) => li.querySelector('svg').getBoundingClientRect().left)
      const seen = [icons()]
      ul.querySelector('a[href="/settings"]').click()
      const start = performance.now()
      while (performance.now() - start < 400) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        seen.push(icons())
      }
      return seen
    })
    for (const tab of [0, 1]) {
      const path = frames.map((frame) => frame[tab])
      const [first, last] = [path[0], path.at(-1)]
      // Never outside the range between where it starts and where it ends.
      for (const x of path) {
        expect(x).toBeGreaterThanOrEqual(Math.min(first, last) - 1)
        expect(x).toBeLessThanOrEqual(Math.max(first, last) + 1)
      }
    }
  })
})

test.describe('Bottom bar, edge cases', () => {
  // The text size is saved on the profile: start and end from the seed.
  test.beforeEach(async ({ context }) => {
    await resetSeed(context)
  })

  test.afterAll(async ({ browser }) => {
    const context = await browser.newContext()
    await resetSeed(context)
    await context.close()
  })

  /** Press an option in Settings and wait until the profile has saved it. */
  async function choose(page, group, option) {
    const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/me/') && r.request().method() === 'PATCH')
    await page.getByRole('group', { name: group }).getByRole('button', { name: option, exact: true }).click()
    expect((await saved).ok()).toBe(true)
  }

  // user1 is in English, user2 (María) in Spanish: «Inventario» is the widest label.
  for (const [lang, login, group, option] of [
    ['en', loginAsUser1, 'Text size', 'Extra large'],
    ['es', loginAsUser2, 'Tamaño del texto', 'Muy grande'],
  ]) {
    test(`four tabs fit at 320 px with Extra large text (${lang}), each current in turn`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 })
      await login(page)
      await goToSettings(page)
      await choose(page, group, option)
      const nav = page.locator('nav').first()

      for (const route of ['/', '/inventory', '/history', '/settings']) {
        await page.goto(route)
        await expect(nav.locator('[aria-current="page"]')).toHaveAttribute('href', route)
        await settled(nav)
        const fit = await nav.locator('ul').evaluate((ul) => {
          const label = ul.querySelector('[aria-current="page"] > span:last-child')
          const tabs = [...ul.querySelectorAll('li > a, li > button')].map((t) => t.getBoundingClientRect())
          return {
            overflow: ul.scrollWidth > ul.clientWidth,
            whole: label.getBoundingClientRect().width > 0 && label.scrollWidth <= label.clientWidth + 1,
            smallest: Math.min(...tabs.flatMap((r) => [r.width, r.height])),
          }
        })
        expect(fit, route).toEqual({
          overflow: false,
          whole: true,
          smallest: expect.any(Number),
        })
        expect(fit.smallest, route).toBeGreaterThanOrEqual(44)
      }
    })
  }

  test('with reduced motion the pill does not slide', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await loginAsUser1(page)
    await page.waitForURL('/')
    const nav = page.getByRole('navigation', { name: 'Main' })

    await nav.getByRole('link', { name: 'Inventory' }).click()

    await expect(nav.getByRole('link', { name: 'Inventory' })).toHaveAttribute('aria-current', 'page')
    expect(await nav.locator('ul').evaluate((ul) => ul.getAnimations({ subtree: true }).length)).toBe(0)
  })

  test('with forced colours the current tab carries a border', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' })
    await loginAsUser1(page)
    await page.waitForURL('/')
    const current = page.getByRole('navigation', { name: 'Main' }).locator('[aria-current="page"]')

    const border = await current.evaluate((el) => {
      const s = getComputedStyle(el)
      return { style: s.borderTopStyle, width: s.borderTopWidth }
    })
    expect(border).toEqual({ style: 'solid', width: '2px' })
  })
})
