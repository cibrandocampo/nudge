import { test, expect } from '@playwright/test'
import { SEED, emailText, loginAsAdmin, logout, resetSeed, setProviderDown, signInAtProvider } from './helpers.js'

const cibran = { username: 'cibran-nas', email: SEED.user1.email }

test.beforeEach(async ({ context, request }) => {
  await setProviderDown(request, false) // an interrupted run may have left it down
  await resetSeed(context)
})

// The seed again: the accounts linked, approved or created here go away.
test.afterEach(async ({ context, request }) => {
  await setProviderDown(request, false)
  await resetSeed(context)
})

test('the first sign-in links the account with a code; the next ones need none', async ({ page, request }) => {
  const since = Date.now() - 1000
  await page.goto('/login')
  await signInAtProvider(page, cibran)
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  await expect(page).toHaveURL('/login') // the result does not stay in the address
  const text = await emailText(request, cibran.email, /Synology/, since)
  await page.getByLabel('6-digit code').fill(text.match(/\b\d{6}\b/)[0])
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('heading', { name: 'Routines', level: 1 })).toBeVisible()
  await expect(page.getByTestId('routine-card').filter({ hasText: SEED.routines.iplHairRemoval })).toBeVisible()

  await logout(page)
  await signInAtProvider(page, cibran)
  await expect(page).toHaveURL('/')
  await expect(page.getByTestId('routine-card').filter({ hasText: SEED.routines.iplHairRemoval })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Routines', level: 1 })).toBeVisible()
  await expect(page.getByTestId('offline-banner')).toBeHidden()
})

test('with the provider down, the email is the way in', async ({ page, request }) => {
  const since = Date.now() - 1000
  const email = 'sso-down@nudge.test'
  await setProviderDown(request, true)
  await page.goto('/login')
  await page.getByRole('link', { name: 'Sign in with Synology' }).click()
  await expect(page.getByRole('alert')).toHaveText(/^Synology is not available right now/)
  await page.getByPlaceholder('Email').fill(email)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  const text = await emailText(request, email, /Nudge/, since)
  await page.getByLabel('6-digit code').fill(text.match(/\b\d{6}\b/)[0])
  await expect(page.getByPlaceholder('First name')).toBeVisible()
})

test('giving up at the provider comes back to the login screen', async ({ page }) => {
  await page.goto('/login')
  await page.getByRole('link', { name: 'Sign in with Synology' }).click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('alert')).toHaveText(/^We couldn't sign you in with Synology/)
  await expect(page.getByPlaceholder('Email')).toBeVisible()
})

test('an administrator approves one request and rejects another', async ({ page, browser, request }) => {
  const since = Date.now() - 1000
  const { nerea, xoan } = SEED.waiting
  await loginAsAdmin(page)
  await page.getByRole('link', { name: 'Settings, 2 people are waiting' }).click()
  await page.getByRole('link', { name: 'Review requests' }).click()

  await expect(page.getByRole('listitem').filter({ hasText: nerea.email })).toContainText('Username: nerea')
  await page.getByRole('button', { name: `Approve ${nerea.email}` }).click()
  await expect(page.getByText(`${nerea.email} can use Nudge now`)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Settings, 1 person is waiting' })).toBeVisible()

  await page.getByRole('button', { name: `Reject ${xoan.email}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reject' }).click()
  await expect(page.getByText('No requests')).toBeVisible()
  const tabs = page.getByRole('navigation', { name: 'Main' })
  await expect(tabs.getByRole('link', { name: 'Settings', exact: true })).toBeVisible()

  // The person learns it by email, and gets in: the account was linked when it asked.
  await emailText(request, nerea.email, /use Nudge/, since)
  const theirs = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const phone = await theirs.newPage()
  await phone.goto('/login')
  await signInAtProvider(phone, nerea)
  await expect(phone).toHaveURL('/')
  await expect(phone.getByRole('heading', { name: 'Routines', level: 1 })).toBeVisible()
  await theirs.close()
})

test('somebody still waiting is told so', async ({ page }) => {
  const { nerea } = SEED.waiting
  await page.goto('/login?sso=pending')
  await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByPlaceholder('Email')).toBeVisible()
  // The dev stack lets anyone in, so the code is what this person gets there.
  await signInAtProvider(page, nerea)
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
})
