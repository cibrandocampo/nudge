import { expect, test } from '@playwright/test'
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
