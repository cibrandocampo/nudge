import { render, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { beforeEach, expect, it } from 'vitest'
import { server } from '../test/mocks/server'
import App from '../App'
import { queryClient } from '../query/queryClient'

const API = 'http://localhost/api'
const BOSS = { id: 1, email: 'boss@example.com', first_name: 'Zoe', last_name: 'Boss', is_staff: true, language: 'en' }
const ANA = { id: 7, email: 'ana@example.com', first_name: 'Ana', last_name: 'Gil', method: 'otp', state: 'active' }

beforeEach(() => {
  queryClient.clear() // the app's own, shared by these tests
  server.use(
    http.get(`${API}/auth/me/`, () => HttpResponse.json(BOSS)),
    http.get(`${API}/auth/users/`, () => HttpResponse.json([{ ...ANA, is_admin: false }])),
    http.get(`${API}/auth/access/`, () =>
      HttpResponse.json({ levels: { sso: 'off', otp: 'login', password: 'login' }, sso_configured: false }),
    ),
  )
})

// The profile is asked for once the session is known: let it arrive before the next test.
const settled = () => waitFor(() => expect(queryClient.getQueryState(['me'])?.status).toBe('success'))

it('leads the link of the email to choosing a password, and leaves no trace of its token', async () => {
  window.history.pushState(null, '', '/activate#12.abc-DEF')
  const entries = window.history.length
  render(<App />)
  expect(await screen.findByRole('heading', { name: 'Choose your password' })).toBeInTheDocument()
  await waitFor(() => expect(window.location.hash).toBe(''))
  expect(window.location.pathname).toBe('/activate')
  expect(window.history).toHaveLength(entries) // replaced, so going back does not show it
  await settled()
})

it.each([
  ['/settings/users', 'Users'], // where the push of somebody waiting leads
  ['/settings/users/new', 'New user'],
  ['/settings/users/7', 'Ana Gil'],
  ['/settings/access', 'Ways to sign in'],
])('takes an administrator to %s', async (path, title) => {
  window.history.pushState(null, '', path)
  render(<App />)
  expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
  await settled()
})
