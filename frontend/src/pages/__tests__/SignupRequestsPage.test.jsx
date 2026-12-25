import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { server } from '../../test/mocks/server'
import { renderWithProviders } from '../../test/helpers'
import SignupRequestsPage from '../SignupRequestsPage'

const URL = 'http://localhost/api/auth/signup-requests/'
const staff = { user: { id: 1, username: 'boss', email: 'boss@example.com', is_staff: true } }
const hoursAgo = (n) => new Date(Date.now() - n * 3_600_000).toISOString()
const ANA = { id: 7, email: 'ana@example.com', external_username: 'ana-nas', requested_at: hoursAgo(3) }
const BEA = { id: 8, email: 'bea@example.com', external_username: '', requested_at: hoursAgo(1) }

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
      <Route path="/settings/requests" element={<SignupRequestsPage />} />
    </Routes>,
    { auth, initialEntries: ['/settings/requests'] },
  )
}

const rowOf = async (email) => (await screen.findByText(email)).closest('li')

describe('SignupRequestsPage', () => {
  it('shows who asks, their name in the provider if any, and since when', async () => {
    serve([ANA, BEA])
    render()
    const ana = await rowOf(ANA.email)
    expect(ana).toHaveTextContent('Username: ana-nas')
    expect(ana).toHaveTextContent('Asked 3h ago')
    expect(await rowOf(BEA.email)).not.toHaveTextContent('Username')
  })

  it('approves at once and says so', async () => {
    const calls = serve([ANA, BEA])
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
    expect(screen.getByText('No requests')).toBeInTheDocument()
  })

  it('reloads the list when another administrator answered first', async () => {
    serve([ANA], { settle: () => HttpResponse.json({ detail: 'Request not found.' }, { status: 404 }) })
    const { user } = render()
    await user.click(await screen.findByRole('button', { name: 'Approve ana@example.com' }))
    expect(await screen.findByText('Someone had already answered this request')).toBeInTheDocument()
    expect(await screen.findByText('No requests')).toBeInTheDocument()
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
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Could not load data')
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
