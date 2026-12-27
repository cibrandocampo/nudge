import { expect } from '@playwright/test'

// The fake provider and Mailpit of the dev stack. The provider only sends people
// back to localhost, so these are fixed.
const PROVIDER = 'http://localhost:19000'
const MAILPIT = 'http://localhost:18025'

/** From the login screen to the provider, signing in there. */
export async function signInAtProvider(page, { username, email }) {
  await page.getByRole('link', { name: 'Sign in with Synology' }).click()
  await expect(page.getByRole('heading', { name: 'Fake NAS sign-in' })).toBeVisible()
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

export async function setProviderDown(request, down) {
  const res = await request.post(`${PROVIDER}/control`, { data: { down } })
  if (!res.ok()) throw new Error(`the fake provider answered ${res.status()}`)
}

/** The text of the email to `to` sent after `since` (ms) whose subject matches. */
export async function emailText(request, to, subject, since) {
  let found
  await expect(async () => {
    const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)
    const { messages } = await res.json()
    found = messages.find((m) => subject.test(m.Subject) && Date.parse(m.Created) >= since)
    expect(found, `no email to ${to} matching ${subject}`).toBeTruthy()
  }).toPass({ timeout: 15_000 })
  return (await (await request.get(`${MAILPIT}/api/v1/message/${found.ID}`)).json()).Text
}
