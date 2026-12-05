import { screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import { setAccessToken } from '../../api/client'
import { renderWithProviders } from '../../test/helpers'
import Header from '../Header'

describe('Header', () => {
  it('shows nudge logo', () => {
    renderWithProviders(<Header />)
    expect(screen.getByText('nudge')).toBeInTheDocument()
  })

  it('has no Sign out button (it lives at the end of Settings)', () => {
    renderWithProviders(<Header />)
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
  })

  it('shows Admin button for staff users', () => {
    renderWithProviders(<Header />, {
      auth: { user: { id: 1, username: 'admin', is_staff: true } },
    })
    expect(screen.getByText('Admin')).toBeInTheDocument()
  })

  it('hides Admin button for non-staff users', () => {
    renderWithProviders(<Header />)
    expect(screen.queryByText('Admin')).not.toBeInTheDocument()
  })

  // The admin panel takes the access token as a one-off form post; it is held
  // in memory now (T082), and a fresh page may need a refresh to get it.
  describe('Admin', () => {
    let submitted
    let appendSpy
    beforeEach(() => {
      submitted = null
      const origAppend = document.body.appendChild.bind(document.body)
      appendSpy = vi.spyOn(document.body, 'appendChild').mockImplementation((el) => {
        if (el.tagName === 'FORM') {
          el.submit = vi.fn(() => {
            submitted = { action: el.action, method: el.method, token: el.querySelector('input[name=token]').value }
          })
        }
        return origAppend(el)
      })
    })
    afterEach(() => {
      appendSpy.mockRestore()
      setAccessToken(null)
    })

    const clickAdmin = async () => {
      const { user } = renderWithProviders(<Header />, { auth: { user: { id: 1, username: 'admin', is_staff: true } } })
      await user.click(screen.getByText('Admin'))
      await waitFor(() => expect(submitted).not.toBeNull())
    }

    it('posts the access token held in memory to the admin handoff', async () => {
      setAccessToken('admin-token')
      await clickAdmin()
      expect(submitted.action).toContain('/api/auth/admin-access/')
      expect(submitted.method.toUpperCase()).toBe('POST')
      expect(submitted.token).toBe('admin-token')
    })

    it('does nothing when there is no session to hand over', async () => {
      server.use(http.post('http://localhost/api/auth/refresh/', () => new HttpResponse(null, { status: 401 })))
      const { user } = renderWithProviders(<Header />, { auth: { user: { id: 1, username: 'admin', is_staff: true } } })
      await user.click(screen.getByText('Admin'))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(submitted).toBeNull()
    })

    it('refreshes first when the page has no access token yet', async () => {
      await clickAdmin()
      expect(submitted.token).toBe('new-access')
    })
  })
})
