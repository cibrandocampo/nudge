import { expect, test } from '@playwright/test'
import { SEED } from './helpers/constants.js'
import { freshSession, logout, resetSeed, routineCard, waitForServiceWorkerReady } from './helpers.js'

const API = /^https?:\/\/[^/]+\/api\//
const apiCopies = (page) =>
  page.evaluate(async () => {
    const cache = await caches.open('nudge-api-cache')
    return (await cache.keys()).map((request) => new URL(request.url).pathname)
  })

test.beforeEach(async ({ page, context }) => {
  await resetSeed(context)
  await freshSession(page, context, { loginAs: 'user1' })
  await waitForServiceWorkerReady(page)
  // Loaded through the worker, so that it holds a copy of the user's data.
  await page.reload()
  await expect(routineCard(page, 'iplHairRemoval')).toBeVisible()
  await expect.poll(() => apiCopies(page)).toContain('/api/auth/me/')
})

test('after signing out the app opens on the login screen, server down included', async ({ page, context }) => {
  await logout(page)
  await expect.poll(() => apiCopies(page)).not.toContain('/api/auth/me/')
  // Until the server confirms the sign-out a mark on the device opens the login screen by itself.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('nudge_signed_out'))).toBeNull()

  await context.route(API, (route) => route.abort('connectionrefused'))
  await page.goto('/')
  await expect(page).toHaveURL('/login')
  await expect(page.getByPlaceholder('Email')).toBeVisible()
  await expect(routineCard(page, 'iplHairRemoval')).toBeHidden()
})

test('an answer that arrives after signing out is not kept', async ({ page, context }) => {
  let release
  const held = new Promise((resolve) => (release = resolve))
  await context.route(/\/api\/entries\//, async (route) => {
    const response = await route.fetch()
    await held
    await route.fulfill({ response })
  })
  const asked = context.waitForEvent('request', (request) => request.url().includes('/api/entries/'))
  await page.getByRole('link', { name: 'History' }).click()
  await asked

  await logout(page)
  const answered = context.waitForEvent('requestfinished', (request) => request.url().includes('/api/entries/'))
  release()
  await answered
  await page.waitForTimeout(1000) // the worker stores after answering: give a late write time to show
  expect(await apiCopies(page)).not.toContain('/api/entries/')
})

test('when the server ends the session, the next user finds nothing of the previous one', async ({ page, context }) => {
  // The access token is refused and the session cannot be renewed.
  let ended = true
  await context.route(API, (route) => {
    const request = route.request()
    if (ended && (request.headers().authorization || request.url().endsWith('/auth/refresh/'))) {
      return route.fulfill({ status: 401, json: {} })
    }
    return route.fallback()
  })
  await page.getByRole('link', { name: 'History' }).click()
  await expect(page).toHaveURL('/login')
  ended = false

  // Slow answers: whatever was left from before would show meanwhile.
  await context.route(/\/api\/(dashboard|routines)\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.fallback()
  })
  await page.getByPlaceholder('Email').fill(SEED.user2.email)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByPlaceholder('Password').fill(SEED.user2.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/')
  await page.waitForTimeout(700) // inside the wait for the slow answers
  await expect(routineCard(page, 'iplHairRemoval')).toBeHidden()
  await page.waitForLoadState('networkidle')
  await expect(routineCard(page, 'iplHairRemoval')).toBeHidden()
})

test('a signed-in device with nothing saved gets its user back when the server answers', async ({ page, context }) => {
  await context.route(API, (route) => route.abort('connectionrefused'))
  // As after the browser cleared the site's data, except for the cookie. From a page without the
  // app, which would save its data again.
  await page.goto('/manifest.webmanifest')
  await page.evaluate(async () => {
    await caches.delete('nudge-api-cache')
    for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name)
  })
  await page.goto('/')
  await expect(page).toHaveURL('/login')

  // The next check on the server is up to 20 s away: the network coming back asks at once.
  await context.unroute(API)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page).toHaveURL('/')
  await expect(routineCard(page, 'iplHairRemoval')).toBeVisible()
})
