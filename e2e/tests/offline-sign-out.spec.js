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
