import { test, expect } from '@playwright/test'
import { SEED, asAdmin, emailText, loginAsAdmin, resetSeed, setProviderDown, signInAtProvider } from './helpers.js'

const button = (page) => page.getByRole('link', { name: 'Sign in with Synology' })

test.beforeEach(async ({ context, request }) => {
  await setProviderDown(request, false) // an interrupted run may have left it down
  await resetSeed(context)
})

// The seed again: the accounts registered, approved or rejected here go away.
test.afterEach(async ({ context, request }) => {
  await setProviderDown(request, false)
  await resetSeed(context)
})

test('a new person waits until an administrator approves, then enters', async ({ page, browser, request }) => {
  const since = Date.now() - 1000
  const uxia = { username: 'uxia', email: 'uxia@nudge.test' }
  const { nerea, xoan } = SEED.waiting
  await page.goto('/login')
  await signInAtProvider(page, uxia)
  await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible()
  await expect(page).toHaveURL('/login') // the result does not stay in the address
  await page.getByRole('button', { name: 'Back' }).click()
  await signInAtProvider(page, uxia) // asking again changes nothing
  await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible()

  const office = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const admin = await office.newPage()
  await loginAsAdmin(admin)
  await admin.getByRole('link', { name: 'Settings, 3 people are waiting' }).click()
  await admin.getByRole('link', { name: 'Manage users' }).click()
  await expect(admin.getByRole('listitem').filter({ hasText: uxia.email })).toContainText('Username: uxia')
  await admin.getByRole('button', { name: `Approve ${uxia.email}` }).click()
  await expect(admin.getByText(`${uxia.email} can use Nudge now`)).toBeVisible()
  for (const { email } of [nerea, xoan]) {
    await admin.getByRole('button', { name: `Reject ${email}` }).click()
    await admin.getByRole('dialog').getByRole('button', { name: 'Reject' }).click()
    await expect(admin.getByRole('button', { name: `Reject ${email}` })).toBeHidden()
  }
  await expect(admin.getByRole('link', { name: uxia.email })).toBeVisible()
  await expect(admin.getByRole('heading', { name: /waiting/ })).toBeHidden()
  const tabs = admin.getByRole('navigation', { name: 'Main' })
  await expect(tabs.getByRole('link', { name: 'Settings', exact: true })).toBeVisible()
  await office.close()

  await emailText(request, uxia.email, /use Nudge/, since)
  await page.goto('/login')
  await signInAtProvider(page, uxia)
  await expect(page.getByPlaceholder('First name')).toBeVisible()
  await page.getByPlaceholder('First name').fill('Uxía')
  await page.getByPlaceholder('Last name').fill('Castro')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: 'Routines', level: 1 })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Routines', level: 1 })).toBeVisible()
})

test('with self-registration and access, a new person enters at once', async ({ page, playwright }) => {
  await asAdmin(playwright, (api) => api.patch('access/', { sso: 'signup_access' }))
  await page.goto('/login')
  await signInAtProvider(page, { username: 'uxia', email: 'uxia@nudge.test' })
  await expect(page.getByPlaceholder('First name')).toBeVisible()
})

test('an account with a password is linked with it, and then only uses the provider', async ({ page, context }) => {
  const person = { username: 'cibran-nas', email: SEED.user1.email }
  await page.goto('/login')
  await signInAtProvider(page, person)
  await expect(page.getByRole('heading', { name: 'You already have a Nudge account' })).toBeVisible()
  await page.getByPlaceholder('Password').fill('not-this-one')
  await page.getByRole('button', { name: 'Link and enter' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByPlaceholder('Password').fill(SEED.user1.password)
  await page.getByRole('button', { name: 'Link and enter' }).click()
  await expect(page.getByText(SEED.routines.takeVitaminD).first()).toBeVisible() // the same account

  await context.clearCookies()
  await page.goto('/login')
  await page.getByPlaceholder('Email').fill(person.email)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('alert')).toHaveText(/signs in with Synology/)
  await signInAtProvider(page, person)
  await expect(page.getByText(SEED.routines.takeVitaminD).first()).toBeVisible()
})

test('an account with a PIN is linked with a code', async ({ page, playwright, request }) => {
  const since = Date.now() - 1000
  const { xoan } = SEED.waiting
  await asAdmin(playwright, async (api) => {
    const { id } = (await api.get('users/')).find((user) => user.email === xoan.email)
    await api.post(`users/${id}/approve/`)
  })
  await page.goto('/login')
  await signInAtProvider(page, xoan)
  await expect(page.getByRole('heading', { name: 'You already have a Nudge account' })).toBeVisible()
  // The account is in Galician, and so are its email and the app.
  const [code] = (await emailText(request, xoan.email, /^Benvido/, since)).match(/\b\d{6}\b/)
  await page.getByPlaceholder(/code/i).fill(code)
  await expect(page.getByRole('heading', { name: 'Rutinas', level: 1 })).toBeVisible()
})

test('with the provider down, the button says so', async ({ page, request }) => {
  await setProviderDown(request, true)
  await page.goto('/login')
  await button(page).click()
  await expect(page.getByRole('alert')).toHaveText('Synology is not available right now. Try again in a while.')
})

test('giving up at the provider comes back to the login screen', async ({ page }) => {
  await page.goto('/login')
  await button(page).click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('alert')).toHaveText(/^We couldn't sign you in with Synology/)
  await expect(button(page)).toBeVisible()
})
