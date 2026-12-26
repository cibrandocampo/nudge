import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { server } from '../../test/mocks/server'
import { renderWithProviders } from '../../test/helpers'
import UsersPage from '../UsersPage'

const URL = 'http://localhost/api/auth/users/'
const staff = { user: { id: 1, username: 'boss', email: 'boss@example.com', is_staff: true } }
const hoursAgo = (n) => new Date(Date.now() - n * 3_600_000).toISOString()
const account = (id, email, more) => ({
  id,
  email,
  first_name: '',
  last_name: '',
  method: 'otp',
  is_admin: false,
  state: 'active',
  requested_at: null,
  external_username: null,
  last_login: null,
  ...more,
})
const ANA = account(7, 'ana@example.com', {
  state: 'waiting',
  method: 'sso',
  external_username: 'ana-nas',
  requested_at: hoursAgo(3),
})
const BEA = account(8, 'bea@example.com', { state: 'waiting', requested_at: hoursAgo(1) })
const BOSS = account(1, 'boss@example.com', {
  first_name: 'Zoe',
  last_name: 'Boss',
  method: 'password',
  is_admin: true,
})

// A stateful server: settling a request takes it off the list, as the API does.
function serve(initial, { settle } = {}) {
  let rows = [...initial]
  const calls = []
  server.use(
    http.get(URL, () => HttpResponse.json(rows)),
    http.post(`${URL}:id/:action/`, ({ params }) => {
      calls.push(`${params.action} ${params.id}`)
      rows = rows.filter((r) => String(r.id) !== params.id)
      return settle ? settle() : new HttpResponse(null, { status: 204 })
    }),
  )
  return calls
}

function render(auth = staff) {
  return renderWithProviders(
    <Routes>
      <Route path="/" element={<div>Home stub</div>} />
      <Route path="/settings/users" element={<UsersPage />} />
    </Routes>,
    { auth, initialEntries: ['/settings/users'] },
  )
}

const rowOf = async (email) => (await screen.findByText(email)).closest('li')

describe('UsersPage', () => {
  it('shows who asks, their name in the provider if any, and since when', async () => {
    serve([ANA, BEA])
    render()
    const ana = await rowOf(ANA.email)
    expect(ana).toHaveTextContent('Username: ana-nas')
    expect(ana).toHaveTextContent('Asked 3h ago')
    expect(await rowOf(BEA.email)).not.toHaveTextContent('Username')
  })

  it('puts those who have waited longest first', async () => {
    serve([BEA, BOSS, ANA])
    render()
    const waiting = await screen.findAllByRole('button', { name: /^Approve/ })
    expect(waiting.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Approve ana@example.com',
      'Approve bea@example.com',
    ])
    expect(screen.getByRole('heading', { name: '2 people are waiting' })).toBeInTheDocument()
  })

  it('lists the accounts by name, with how they sign in and what is unusual', async () => {
    serve([
      BOSS,
      account(4, 'eva@example.com', { state: 'unfinished', method: 'password' }),
      account(5, 'carl@example.com', { first_name: 'Carl', state: 'deactivated' }),
    ])
    render()
    const rows = await screen.findAllByRole('link', { name: /example\.com/ })
    expect(rows.map((row) => row.textContent)).toEqual([
      'Carlcarl@example.comPIN by emailDeactivated',
      'eva@example.comPasswordNot finished',
      'Zoe Bossboss@example.comPassword · Administrator',
    ])
    expect(rows[2]).toHaveAttribute('href', '/settings/users/1')
    expect(screen.queryByText(/waiting/)).toBeNull()
    expect(screen.getByRole('link', { name: 'New' })).toHaveAttribute('href', '/settings/users/new')
  })

  it('approves at once and says so', async () => {
    const calls = serve([ANA, BEA], { settle: () => HttpResponse.json({ ...ANA, state: 'active', link_sent: null }) })
    const { user } = render()
    await user.click(await screen.findByRole('button', { name: 'Approve ana@example.com' }))
    expect(await screen.findByText('ana@example.com can use Nudge now')).toBeInTheDocument()
    expect(calls).toEqual(['approve 7'])
    expect(screen.queryByRole('button', { name: 'Approve ana@example.com' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Approve bea@example.com' })).toBeEnabled()
    // The pressed button is gone: the focus must not fall back to the page.
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  })

  it('keeps the request when the rejection is cancelled', async () => {
    const calls = serve([ANA])
    const { user } = render()
    await user.click(await screen.findByRole('button', { name: 'Reject ana@example.com' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Reject ana@example.com? The request is deleted.')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(calls).toEqual([])
    expect(screen.getByText(ANA.email)).toBeInTheDocument()
  })

  it('rejects once confirmed and says so', async () => {
    const calls = serve([ANA])
    const { user } = render()
    await user.click(await screen.findByRole('button', { name: 'Reject ana@example.com' }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }))
    expect(await screen.findByText('Request from ana@example.com rejected')).toBeInTheDocument()
    expect(calls).toEqual(['reject 7'])
  })

  it('reloads the list when another administrator answered first', async () => {
    serve([ANA], { settle: () => HttpResponse.json({ detail: 'Request not found.' }, { status: 404 }) })
    const { user } = render()
    await user.click(await screen.findByRole('button', { name: 'Approve ana@example.com' }))
    expect(await screen.findByText('Someone had already answered this request')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(ANA.email)).toBeNull())
  })

  it('keeps the request when the server fails', async () => {
    serve([ANA])
    server.use(http.post(`${URL}:id/:action/`, () => new HttpResponse(null, { status: 500 })))
    const { user } = render()
    await user.click(await screen.findByRole('button', { name: 'Approve ana@example.com' }))
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Approve ana@example.com' })).toBeEnabled()
  })

  it('says when the list cannot be loaded', async () => {
    server.use(http.get(URL, () => new HttpResponse(null, { status: 500 })))
    render()
    expect(await screen.findByText(/Could not load data/)).toBeInTheDocument()
  })

  it('waits for the user to be known before deciding, as when a notification opens the app', () => {
    render({ user: null, loading: true })
    expect(screen.getByTestId('spinner')).toBeInTheDocument()
    expect(screen.queryByText('Home stub')).toBeNull()
  })

  it('sends anyone else home without asking the server', async () => {
    let asked = false
    server.use(
      http.get(URL, () => {
        asked = true
        return HttpResponse.json([])
      }),
    )
    render({ user: { ...staff.user, is_staff: false } })
    expect(screen.getByText('Home stub')).toBeInTheDocument()
    expect(asked).toBe(false)
  })
})
