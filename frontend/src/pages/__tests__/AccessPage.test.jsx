import { screen, waitFor, within } from '@testing-library/react'
import { delay, http, HttpResponse } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { server } from '../../test/mocks/server'
import { renderWithProviders } from '../../test/helpers'
import { list } from '../../offline/queue'
import AccessPage from '../AccessPage'

const URL = 'http://localhost/api/auth/access/'
const staff = { user: { id: 1, email: 'boss@example.com', is_staff: true } }

function serve(levels, { answer, configured = true, accounts = [] } = {}) {
  let current = { sso: 'off', otp: 'off', password: 'off', ...levels }
  const calls = []
  const state = () => ({ levels: current, sso_configured: configured })
  server.use(
    http.get('http://localhost/api/auth/users/', () => HttpResponse.json(accounts)),
    http.get(URL, () => HttpResponse.json(state())),
    http.patch(URL, async ({ request }) => {
      const body = await request.json()
      calls.push(body)
      const refusal = await answer?.(calls.length)
      if (refusal) return refusal
      current = { ...current, ...body }
      return HttpResponse.json(state())
    }),
  )
  return calls
}

const render = (auth = staff) =>
  renderWithProviders(
    <Routes>
      <Route path="/" element={<div>Home stub</div>} />
      <Route path="/settings/access" element={<AccessPage />} />
    </Routes>,
    { auth, initialEntries: ['/settings/access'] },
  )

const box = (name) => screen.findByRole('checkbox', { name })
const checked = () => screen.getAllByRole('checkbox', { checked: true }).map((b) => b.getAttribute('aria-label'))

describe('AccessPage', () => {
  it('shows what each method allows', async () => {
    serve({ sso: 'signup', otp: 'signup_access', password: 'login' })
    render()
    await box('SSO: Sign in')
    expect(checked()).toEqual([
      'SSO: Sign in',
      'SSO: Self-registration',
      'PIN by email: Sign in',
      'PIN by email: Self-registration and access',
      'Password: Sign in',
    ])
    const password = screen.getByRole('row', { name: /^Password/ })
    expect(within(password).getAllByRole('checkbox')).toHaveLength(1)
    expect(within(password).getAllByText('Not possible')).toHaveLength(2)
  })

  it.each([
    ['off', 'Sign in', 'login'],
    ['login', 'Sign in', 'off'],
    ['login', 'Self-registration', 'signup'],
    ['login', 'Self-registration and access', 'signup_access'],
    ['signup', 'Self-registration', 'login'],
    ['signup', 'Self-registration and access', 'signup_access'],
    ['signup_access', 'Self-registration', 'signup'],
    ['signup_access', 'Self-registration and access', 'login'],
    ['signup_access', 'Sign in', 'off'],
  ])('from %s, "%s" leads to %s', async (from, column, to) => {
    const calls = serve({ otp: from })
    const { user } = render()
    await user.click(await box(`PIN by email: ${column}`))
    await waitFor(() => expect(calls).toEqual([{ otp: to }]))
    const names = { login: ['Sign in'], signup: ['Sign in', 'Self-registration'] }
    names.signup_access = ['Sign in', 'Self-registration and access']
    await waitFor(() =>
      expect(screen.queryAllByRole('checkbox', { checked: true }).map((b) => b.getAttribute('aria-label'))).toEqual(
        (names[to] ?? []).map((name) => `PIN by email: ${name}`),
      ),
    )
  })

  it('offers no registration while a method is off', async () => {
    serve({ otp: 'off' })
    render()
    expect(await box('PIN by email: Self-registration')).toBeDisabled()
    expect(await box('PIN by email: Self-registration and access')).toBeDisabled()
    expect(await box('PIN by email: Sign in')).toBeEnabled()
  })

  it('leads to the guide while SSO is not set up on the server', async () => {
    serve({}, { configured: false })
    render()
    const row = await screen.findByRole('row', { name: /^SSO/ })
    for (const input of within(row).getAllByRole('checkbox')) expect(input).toBeDisabled()
    expect(within(row).getByRole('link', { name: 'How to do it' })).toHaveAttribute(
      'href',
      expect.stringContaining('docs/configuration.md#sign-in-with-an-identity-provider-oidc'),
    )
  })

  it('says how many accounts use a method before turning it off', async () => {
    const accounts = [
      { id: 1, method: 'otp', state: 'active' },
      { id: 2, method: 'otp', state: 'waiting' },
      { id: 3, method: 'otp', state: 'deactivated' },
      { id: 4, method: 'password', state: 'active' },
    ]
    const calls = serve({ otp: 'signup', password: 'login' }, { accounts })
    const { user } = render()
    await user.click(await box('PIN by email: Sign in'))
    expect(screen.getByRole('dialog')).toHaveTextContent('Turn off PIN by email? 2 accounts sign in that way')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(await box('PIN by email: Sign in')).toBeChecked()
    expect(calls).toEqual([])
    await user.click(await box('PIN by email: Sign in'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(calls).toEqual([{ otp: 'off' }]))
    expect(await box('PIN by email: Sign in')).not.toBeChecked()
  })

  it('puts the previous value back and says why when it is refused', async () => {
    serve(
      { otp: 'login' },
      { answer: () => HttpResponse.json({ detail: 'English', code: 'last_admin' }, { status: 409 }) },
    )
    const { user } = render()
    await user.click(await box('PIN by email: Sign in'))
    expect(await screen.findByText(/Nobody would be left to administer Nudge/)).toBeInTheDocument()
    expect(await box('PIN by email: Sign in')).toBeChecked()
  })

  it('shows what is saved after two changes in a row, the first one refused', async () => {
    const refused = HttpResponse.json({ code: 'last_admin' }, { status: 409 })
    let release
    const calls = serve(
      { sso: 'login' },
      { answer: (n) => n === 1 && new Promise((resolve) => (release = () => resolve(refused))) },
    )
    const { user } = render()
    await user.click(await box('SSO: Self-registration'))
    await user.click(await box('SSO: Self-registration and access'))
    expect(checked()).toEqual(['SSO: Sign in', 'SSO: Self-registration and access'])
    expect(calls).toEqual([{ sso: 'signup' }]) // the second waits for the first
    release()
    await waitFor(() => expect(calls).toEqual([{ sso: 'signup' }, { sso: 'signup_access' }]))
    expect(await screen.findByText(/Nobody would be left/)).toBeInTheDocument()
    expect(checked()).toEqual(['SSO: Sign in', 'SSO: Self-registration and access'])
  })

  it('a refusal shows what another administrator changed', async () => {
    const calls = serve(
      { otp: 'login', password: 'login' },
      { answer: () => HttpResponse.json({ code: 'last_admin' }, { status: 409 }) },
    )
    const { user } = render()
    await user.click(await box('PIN by email: Self-registration')) // refused, and the PIN is still on
    await screen.findByText(/Nobody would be left/)
    expect(checked()).toEqual(['PIN by email: Sign in', 'Password: Sign in'])
    serve(
      { otp: 'off', password: 'login' },
      { answer: () => HttpResponse.json({ code: 'last_admin' }, { status: 409 }) },
    )
    await user.click(await box('Password: Sign in'))
    await waitFor(() => expect(checked()).toEqual(['Password: Sign in']))
    expect(calls).toHaveLength(1)
  })

  it('an error shows the change if it was saved all the same', async () => {
    serve({ sso: 'signup' })
    server.use(
      http.patch(URL, () => {
        serve({ sso: 'signup_access' })
        return new HttpResponse(null, { status: 500 })
      }),
    )
    const { user } = render()
    await user.click(await box('SSO: Self-registration and access'))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await waitFor(() => expect(checked()).toEqual(['SSO: Sign in', 'SSO: Self-registration and access']))
  })

  it('an answer from before a change does not undo it', async () => {
    serve({ otp: 'login' })
    const { user, queryClient } = render()
    await box('PIN by email: Sign in')
    server.use(
      http.get(
        URL,
        async () => {
          await delay(50)
          return HttpResponse.json({ levels: { sso: 'off', otp: 'login', password: 'off' }, sso_configured: true })
        },
        { once: true },
      ),
    )
    queryClient.refetchQueries({ queryKey: ['access'] })
    await user.click(await box('PIN by email: Self-registration'))
    await delay(80)
    expect(await box('PIN by email: Self-registration')).toBeChecked()
  })

  it('leaves nothing for later when the server is out of reach', async () => {
    serve({ otp: 'login' }, { answer: () => HttpResponse.error() })
    const { user } = render()
    await user.click(await box('PIN by email: Self-registration'))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(await box('PIN by email: Self-registration')).not.toBeChecked()
    expect(await list()).toEqual([])
  })

  it.each([
    ['are on their way', () => delay('infinite'), 0],
    ['cannot be loaded', () => new HttpResponse(null, { status: 500 }), 1],
  ])('offers no change while the accounts %s: it could not warn', async (_, answer, errors) => {
    serve({ otp: 'login' })
    server.use(http.get('http://localhost/api/auth/users/', answer))
    const { queryClient } = render()
    await waitFor(() => expect(queryClient.getQueryData(['access'])).toBeDefined())
    await waitFor(() => expect(screen.queryAllByText(/Could not load data/)).toHaveLength(errors))
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('makes the sign-in screen ask again', async () => {
    serve({ otp: 'login' })
    const { user, queryClient } = render()
    queryClient.setQueryData(['auth-config'], { email_form: true })
    await user.click(await box('PIN by email: Self-registration'))
    await waitFor(() => expect(queryClient.getQueryState(['auth-config']).isInvalidated).toBe(true))
  })

  it('says when it cannot be loaded', async () => {
    server.use(http.get(URL, () => new HttpResponse(null, { status: 500 })))
    render()
    expect(await screen.findByText(/Could not load data/)).toBeInTheDocument()
  })

  it('is for administrators only', () => {
    render({ user: { ...staff.user, is_staff: false } })
    expect(screen.getByText('Home stub')).toBeInTheDocument()
  })
})
