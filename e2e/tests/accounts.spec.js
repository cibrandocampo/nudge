import { test, expect } from '@playwright/test'
import {
  SEED,
  asAdmin,
  emailText,
  loginAs,
  loginAsAdmin,
  resetSeed,
  setProviderDown,
  signInAtProvider,
} from './helpers.js'

const PASSWORD = 'a-Long-one-91'
const routines = (page) => page.getByRole('heading', { name: 'Routines', level: 1 })

// The seed again, whatever happened: accounts, access table and administrator.
test.beforeEach(({ context }) => resetSeed(context))
test.afterEach(({ context }) => resetSeed(context))

async function enterEmail(page, email) {
  await page.goto('/login')
  await page.getByPlaceholder('Email').fill(email)
  await page.getByRole('button', { name: 'Continue' }).click()
}

test('somebody registers with a PIN and waits for an administrator', async ({ page, playwright, request }) => {
  const since = Date.now() - 1000
  await asAdmin(playwright, (api) => api.patch('access/', { otp: 'signup' }))
  await enterEmail(page, 'uxia@nudge.test')
  const [code] = (await emailText(request, 'uxia@nudge.test', /./, since)).match(/\b\d{6}\b/)
  await page.getByPlaceholder(/code/i).fill(code) // the last digit sends it
  await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible()

  await asAdmin(playwright, async (api) => {
    const { id } = (await api.get('users/')).find((user) => user.email === 'uxia@nudge.test')
    await api.post(`users/${id}/approve/`)
  })
  await emailText(request, 'uxia@nudge.test', /use Nudge/, since)
})

test('an account made by an administrator is activated from the email', async ({ page, browser, request }) => {
  const since = Date.now() - 1000
  await loginAsAdmin(page)
  await page.goto('/settings/users/new')
  await page.getByLabel('First name').fill('Uxía')
  await page.getByLabel('Last name').fill('Rey')
  await page.getByLabel(/^Email/).fill('uxia@nudge.test')
  await page.getByRole('radio', { name: 'Password' }).check({ force: true })
  await page.getByRole('button', { name: 'Create user' }).click()
  await expect(page.getByRole('link', { name: /Uxía Rey.*Not finished/ })).toBeVisible()

  const [link] = (await emailText(request, 'uxia@nudge.test', /account is ready/, since)).match(/http\S+/)
  const phone = await browser.newContext()
  const uxia = await phone.newPage()
  await uxia.goto(link)
  await expect(uxia).toHaveURL('http://localhost:15173/activate') // the token does not stay in the address
  await uxia.getByLabel('New password').fill('12345678')
  await uxia.getByRole('button', { name: 'Save and enter' }).click()
  await expect(uxia.getByText(/too common/)).toBeVisible()
  await uxia.getByLabel('New password').fill(PASSWORD)
  await uxia.getByRole('button', { name: 'Save and enter' }).click()
  await expect(routines(uxia)).toBeVisible()

  await uxia.goto(link)
  await uxia.getByLabel('New password').fill('another-Long-one-92')
  await uxia.getByRole('button', { name: 'Save and enter' }).click()
  await expect(uxia.getByRole('heading', { name: 'This link no longer works' })).toBeVisible()
  await phone.close()
})

test('the password of .env only serves to set up the first administrator', async ({ page, context }) => {
  await resetSeed(context, { setupPending: true })
  const { email, password } = SEED.admin
  const enter = async (withPassword) => {
    await enterEmail(page, email)
    await page.getByPlaceholder('Password').fill(withPassword)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  }
  await enter(password)
  await expect(page.getByRole('heading', { name: 'Set up your account' })).toBeVisible()
  await page.getByLabel('First name').fill('Admin')
  await page.getByLabel('Last name').fill('User')
  await page.getByLabel('New password').fill(password)
  await page.getByRole('button', { name: 'Save and enter' }).click()
  await expect(page.getByText(/first password stops working/)).toBeVisible()
  await page.getByLabel('New password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Save and enter' }).click()
  await expect(routines(page)).toBeVisible()

  await context.clearCookies()
  await enter(password)
  await expect(page.getByText('Invalid email or password.')).toBeVisible()
  await loginAs(page, email, PASSWORD)
  await expect(routines(page)).toBeVisible()
})

test('the sign-in screen offers what the access table says', async ({ page, browser, request, playwright }) => {
  await setProviderDown(request, false)
  // An administrator with SSO: without one, turning the rest off is refused.
  await asAdmin(playwright, async (api) => {
    const { id } = (await api.get('users/')).find((user) => user.email === SEED.waiting.nerea.email)
    await api.post(`users/${id}/approve/`)
    await api.patch(`users/${id}/`, { is_admin: true })
  })
  await page.goto('/login')
  await signInAtProvider(page, SEED.waiting.nerea)
  await expect(routines(page)).toBeVisible()
  await page.goto('/settings/access')

  const visitor = await (await browser.newContext()).newPage()
  const sso = visitor.getByRole('link', { name: 'Sign in with Synology' })
  const email = visitor.getByPlaceholder('Email')
  await visitor.goto(new URL('/login', page.url()).href)
  await expect(visitor.getByRole('heading', { name: 'Sign in or register' })).toBeVisible()

  const saved = () => page.waitForResponse((res) => res.url().endsWith('/auth/access/') && res.request().method() === 'PATCH')
  await Promise.all([saved(), page.getByRole('checkbox', { name: 'PIN by email: Self-registration and access' }).click()])
  await visitor.reload()
  await expect(visitor.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
  await expect(sso).toBeVisible()

  for (const method of ['PIN by email', 'Password']) {
    await page.getByRole('checkbox', { name: `${method}: Sign in` }).click()
    await Promise.all([saved(), page.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click()])
    await expect(page.getByRole('checkbox', { name: `${method}: Sign in` })).not.toBeChecked()
  }
  await visitor.reload()
  await expect(sso).toBeVisible()
  await expect(email).toBeHidden()
  await visitor.context().close()
})

test('the last administrator cannot be left out', async ({ page }) => {
  await loginAsAdmin(page)
  await page.goto('/settings/access')
  const password = page.getByRole('checkbox', { name: 'Password: Sign in' })
  await password.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click()
  await expect(page.getByText(/Nobody would be left to administer Nudge/)).toBeVisible()
  await expect(password).toBeChecked()
})
