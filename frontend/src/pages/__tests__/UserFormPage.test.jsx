import { act, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { server } from '../../test/mocks/server'
import { renderWithProviders } from '../../test/helpers'
import { list } from '../../offline/queue'
import UserFormPage from '../UserFormPage'

const USERS = 'http://localhost/api/auth/users/'
const ACCESS = 'http://localhost/api/auth/access/'
const staff = { user: { id: 1, email: 'boss@example.com', is_staff: true } }
const ANA = {
  id: 7,
  first_name: 'Ana',
  last_name: 'Gil',
  email: 'ana@example.com',
  method: 'otp',
  is_admin: false,
  state: 'active',
  requested_at: null,
  external_username: null,
  last_login: new Date(Date.now() - 3 * 3_600_000).toISOString(),
}

// Answers each write with the account as it would be, or with `answer(body)`.
function serve(account, answer) {
  const calls = []
  const write = async ({ request, params }) => {
    const text = await request.text()
    const body = text ? JSON.parse(text) : undefined
    const path = new URL(request.url).pathname.replace('/api/auth/users/', '')
    calls.push([request.method, path, body])
    if (answer) return answer(body)
    if (request.method === 'DELETE' || params.action) return new HttpResponse(null, { status: 204 })
    return HttpResponse.json({ ...ANA, ...account, ...body })
  }
  server.use(
    http.get(USERS, () => HttpResponse.json(account ? [account] : [])),
    http.post(USERS, write),
    http.patch(`${USERS}:id/`, write),
    http.delete(`${USERS}:id/`, write),
    http.post(`${USERS}:id/:action/`, write),
  )
  return calls
}

function render(id, auth = staff) {
  return renderWithProviders(
    <Routes>
      <Route path="/" element={<div>Home stub</div>} />
      <Route path="/settings/users" element={<div>List stub</div>} />
      <Route path="/settings/users/new" element={<UserFormPage />} />
      <Route path="/settings/users/:id" element={<UserFormPage />} />
    </Routes>,
    { auth, initialEntries: [`/settings/users/${id}`] },
  )
}

const refuse = (code) => () => HttpResponse.json({ detail: 'English', code }, { status: 409 })
const levels = (more) =>
  server.use(
    http.get(ACCESS, () =>
      HttpResponse.json({ levels: { sso: 'off', otp: 'login', password: 'login', ...more }, sso_configured: true }),
    ),
  )
const press = async (user, name) => user.click(await screen.findByRole('button', { name }))

describe('UserFormPage: a new user', () => {
  it('creates one with a PIN', async () => {
    const calls = serve(null)
    const { user } = render('new')
    await user.type(await screen.findByLabelText('First name'), ' Ana ')
    await user.type(screen.getByLabelText('Last name'), 'Gil')
    await user.type(screen.getByLabelText(/Email/), 'ana@example.com')
    await press(user, 'Create user')
    expect(await screen.findByText('List stub')).toBeInTheDocument()
    expect(screen.getByText('Saved')).toBeInTheDocument()
    expect(calls).toEqual([
      ['POST', '', { first_name: 'Ana', last_name: 'Gil', email: 'ana@example.com', method: 'otp', is_admin: false }],
    ])
  })

  it.each([
    [true, 'Saved. ana@example.com will get a link to choose a password.'],
    [false, /the email couldn't be sent/],
  ])('says whether the link of one with a password was sent (%s)', async (linkSent, text) => {
    const calls = serve(null, (body) => HttpResponse.json({ ...ANA, ...body, link_sent: linkSent }, { status: 201 }))
    const { user } = render('new')
    await user.type(await screen.findByLabelText(/Email/), 'ana@example.com')
    await user.click(screen.getByRole('radio', { name: 'Password' }))
    await user.click(screen.getByRole('switch', { name: 'Administrator' }))
    await press(user, 'Create user')
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(calls[0][2]).toMatchObject({ method: 'password', is_admin: true })
  })

  it('marks the email when another account has it, or when it is not one', async () => {
    serve(null, refuse('email_taken'))
    const { user } = render('new')
    const email = await screen.findByLabelText(/Email/)
    await user.type(email, 'ana@example.com')
    await press(user, 'Create user')
    expect(await screen.findByText('That email belongs to another account.')).toBeInTheDocument()
    expect(email).toHaveFocus()
    expect(email).toBeInvalid()
    await user.type(email, 'x')
    expect(email).toBeValid()
    serve(null, () => HttpResponse.json({ email: ['Enter a valid email address.'] }, { status: 400 }))
    await press(user, 'Create user')
    expect(await screen.findByText('That email is not valid.')).toBeInTheDocument()
  })

  it('says why one with a password cannot be created without the address of the site', async () => {
    serve(null, refuse('no_site_url'))
    const { user } = render('new')
    await user.type(await screen.findByLabelText(/Email/), 'ana@example.com')
    await press(user, 'Create user')
    expect(await screen.findByText(/NUDGE_SITE_URL is missing/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Email/)).toHaveValue('ana@example.com')
  })

  it('offers only the methods that are on', async () => {
    levels({ otp: 'off' })
    serve(null)
    render('new')
    expect(await screen.findByRole('radio', { name: 'Password' })).toBeChecked()
    expect(screen.queryByRole('radio', { name: 'PIN by email' })).toBeNull()
  })

  it('explains itself when neither is on', async () => {
    levels({ sso: 'signup', otp: 'off', password: 'off' })
    serve(null)
    render('new')
    expect(await screen.findByText(/PIN and password are off/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create user' })).toBeNull()
  })
})

describe('UserFormPage: an account', () => {
  it('sends only what changed', async () => {
    const calls = serve(ANA)
    const { user } = render(7)
    const name = await screen.findByLabelText('First name')
    await user.clear(name)
    await user.type(name, 'Anna')
    await press(user, 'Save')
    expect(await screen.findByText('List stub')).toBeInTheDocument()
    expect(calls).toEqual([['PATCH', '7/', { first_name: 'Anna' }]])
  })

  it('does not send back what another administrator changed meanwhile', async () => {
    serve(ANA)
    const { user, queryClient } = render(7)
    await user.type(await screen.findByLabelText('First name'), 'bel')
    const calls = serve({ ...ANA, email: 'new@example.com', is_admin: true })
    await act(() => queryClient.refetchQueries({ queryKey: ['accounts'] }))
    await press(user, 'Save')
    expect(await screen.findByText('List stub')).toBeInTheDocument()
    expect(calls).toEqual([['PATCH', '7/', { first_name: 'Anabel' }]])
  })

  it('leaves nothing for later when the server is out of reach', async () => {
    serve(ANA, () => HttpResponse.error())
    const { user } = render(7)
    await user.type(await screen.findByLabelText('First name'), 'bel')
    await press(user, 'Save')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(await list()).toEqual([])
  })

  it('warns before moving somebody to a password', async () => {
    const calls = serve(ANA, () =>
      HttpResponse.json({ ...ANA, method: 'password', state: 'unfinished', link_sent: true }),
    )
    const { user } = render(7)
    expect(await screen.findByRole('radio', { name: 'PIN by email' })).toBeChecked()
    expect(screen.queryByText(/Until they choose a password/)).toBeNull()
    await user.click(screen.getByRole('radio', { name: 'Password' }))
    expect(screen.getByText(/Until they choose a password/)).toBeInTheDocument()
    await press(user, 'Save')
    expect(await screen.findByText(/ana@example.com will get a link/)).toBeInTheDocument()
    expect(calls[0][2]).toEqual({ method: 'password' })
  })

  it('keeps showing its method when it is off', async () => {
    levels({ otp: 'off' })
    serve(ANA)
    render(7)
    expect(await screen.findByRole('radio', { name: 'PIN by email' })).toBeChecked()
  })

  it.each([
    ['ana-nas', 'SSO, as ana-nas'],
    [null, 'SSO'],
  ])('does not offer another method to one with SSO (%s)', async (username, text) => {
    serve({ ...ANA, method: 'sso', external_username: username })
    render(7)
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.getByText(/Has to be the one of their account/)).toBeInTheDocument()
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('explains why the last administrator stays', async () => {
    serve({ ...ANA, is_admin: true }, refuse('last_admin'))
    const { user } = render(7)
    await user.click(await screen.findByRole('switch', { name: 'Administrator' }))
    await press(user, 'Save')
    expect(await screen.findByText(/Nobody would be left to administer Nudge/)).toBeInTheDocument()
  })

  it('goes back without saving', async () => {
    const calls = serve(ANA)
    const { user } = render(7)
    await press(user, 'Cancel')
    expect(await screen.findByText('List stub')).toBeInTheDocument()
    expect(calls).toEqual([])
  })

  it('deactivates and activates', async () => {
    const calls = serve(ANA, (body) => HttpResponse.json({ ...ANA, state: body.is_active ? 'active' : 'deactivated' }))
    const { user } = render(7)
    expect(await screen.findByText('Last sign-in: 3h ago')).toBeInTheDocument()
    await press(user, 'Deactivate')
    expect(await screen.findByRole('heading', { name: 'Deactivated' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Deactivate' })).toBeNull()
    await press(user, 'Activate')
    expect(await screen.findByRole('heading', { name: 'Active' })).toBeInTheDocument()
    expect(calls.map(([, , body]) => body)).toEqual([{ is_active: false }, { is_active: true }])
  })

  it.each([
    ['active', ['Send link to choose a password', 'Deactivate', 'Delete']],
    ['unfinished', ['Send link to choose a password', 'Delete']],
    ['deactivated', ['Activate', 'Delete']],
  ])('offers what one with a password can do when it is %s', async (state, names) => {
    serve({ ...ANA, method: 'password', state, last_login: null })
    render(7)
    const section = (await screen.findByText('Has never signed in')).closest('section')
    expect(
      within(section)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(names)
  })

  it('sends the link', async () => {
    const calls = serve({ ...ANA, method: 'password' })
    const { user } = render(7)
    await press(user, 'Send link to choose a password')
    expect(await screen.findByText('Link sent to ana@example.com')).toBeInTheDocument()
    expect(calls).toEqual([['POST', '7/send-link/', undefined]])
  })

  it('says when reactivating one without a password could not send the link', async () => {
    serve({ ...ANA, method: 'password', state: 'deactivated' }, () =>
      HttpResponse.json({ ...ANA, method: 'password', state: 'unfinished', link_sent: false }),
    )
    const { user } = render(7)
    await press(user, 'Activate')
    expect(await screen.findByText(/the email couldn't be sent/)).toBeInTheDocument()
  })

  it('warns that deleting takes the data too, and offers deactivating', async () => {
    const calls = serve(ANA)
    const { user } = render(7)
    await press(user, 'Delete')
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Delete Ana Gil? Their routines and products are deleted too, even those shared')
    await user.click(within(dialog).getByRole('button', { name: 'Only deactivate' }))
    await waitFor(() => expect(calls).toEqual([['PATCH', '7/', { is_active: false }]]))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('deletes once confirmed', async () => {
    const calls = serve({ ...ANA, state: 'deactivated' })
    const { user } = render(7)
    await press(user, 'Delete')
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'Only deactivate' })).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(calls).toEqual([])
    await press(user, 'Delete')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('List stub')).toBeInTheDocument()
    expect(calls).toEqual([['DELETE', '7/', undefined]])
  })

  it('stays on the page of the last administrator, saying why it is not deleted', async () => {
    serve({ ...ANA, is_admin: true }, refuse('last_admin'))
    const { user } = render(7)
    await press(user, 'Delete')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(/Nobody would be left to administer Nudge/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Ana Gil' })).toBeInTheDocument()
  })

  it('leaves the role and the end of your own account to another administrator', async () => {
    serve({ ...ANA, id: 1, is_admin: true })
    render(1)
    expect(await screen.findByText(/This is your account/)).toBeInTheDocument()
    expect(screen.queryByRole('switch')).toBeNull()
    for (const name of ['Deactivate', 'Delete']) expect(screen.queryByRole('button', { name })).toBeNull()
  })

  it('asks for your profile again after changing your own account', async () => {
    serve({ ...ANA, id: 1 })
    const { user, queryClient } = render(1)
    queryClient.setQueryData(['me'], { id: 1 })
    await user.type(await screen.findByLabelText('First name'), 'x')
    await press(user, 'Save')
    await screen.findByText('List stub')
    expect(queryClient.getQueryState(['me']).isInvalidated).toBe(true)
  })

  it('says when it no longer exists', async () => {
    serve(null)
    render(7)
    expect(await screen.findByText('That user no longer exists.')).toBeInTheDocument()
  })

  it('says when it cannot be loaded', async () => {
    server.use(http.get(ACCESS, () => new HttpResponse(null, { status: 500 })))
    serve(ANA)
    render(7)
    expect(await screen.findByText(/Could not load data/)).toBeInTheDocument()
  })

  it('is for administrators only', () => {
    render(7, { user: { ...staff.user, is_staff: false } })
    expect(screen.getByText('Home stub')).toBeInTheDocument()
  })
})
