import { createEvent, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setReachable } from '../../offline/reachability'
import { renderWithProviders } from '../../test/helpers'
import LoginPage from '../LoginPage'

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...actual, useNavigate: () => mockNavigate }
})

const signedOut = { user: null, ssoName: 'Synology' }
const render = (auth) => renderWithProviders(<LoginPage />, { auth: { ...signedOut, ...auth } })
const refusal = (message, status = 400) => Object.assign(new Error(message), { status })
const typeCode = (user) => user.type(screen.getByLabelText('6-digit code'), '123456')

// Clicks without leaving the page (jsdom cannot), and tells whether the page let it go.
function click(link) {
  const event = createEvent.click(link)
  let stopped
  const last = (e) => {
    stopped = e.defaultPrevented
    e.preventDefault()
  }
  window.addEventListener('click', last, { once: true })
  fireEvent(link, event)
  return !stopped
}

describe('LoginPage — identity provider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setReachable(true)
  })
  afterEach(() => sessionStorage.clear())

  it('offers it under the email form, as a page load that marks the tab', () => {
    render()
    const link = screen.getByRole('link', { name: 'Sign in with Synology' })
    expect(link).toHaveAttribute('href', '/api/auth/oidc/start/')
    expect(click(link)).toBe(true)
    expect(sessionStorage.getItem('nudge_sso_trip')).toBe('1')
  })

  it('offers nothing when there is no provider', () => {
    render({ ssoName: null })
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('stays here, and says why, when the server cannot be reached', () => {
    setReachable(false)
    render()
    expect(click(screen.getByRole('link', { name: 'Sign in with Synology' }))).toBe(false)
    expect(screen.getByRole('alert')).toHaveTextContent("Nudge can't be reached right now")
    expect(sessionStorage.getItem('nudge_sso_trip')).toBeNull()
  })

  it.each([
    ['unavailable', 'Synology is not available right now. Enter your email to get in without it.'],
    ['denied', "That Synology account can't get into Nudge. Ask your administrator."],
    ['no_email', 'Your Synology account has no email address.'],
    ['limited', 'Too many attempts. Try again later.'],
    ['failed', "We couldn't sign you in with Synology."],
    ['anything-else', "We couldn't sign you in with Synology."],
  ])('back with «%s»: explains it over the email form, which is not in error', (ssoResult, text) => {
    const { authValue } = render({ ssoResult })
    expect(screen.getByRole('alert')).toHaveTextContent(text)
    expect(screen.getByPlaceholderText('Email')).not.toHaveAttribute('aria-invalid')
    expect(authValue.clearSsoResult).toHaveBeenCalled()
  })

  it('the notice goes away when the person goes on with the email', async () => {
    const { user } = render({ ssoResult: 'unavailable', loginStart: vi.fn().mockRejectedValue(new Error('x')) })
    await user.type(screen.getByPlaceholderText('Email'), 'ana@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('alert')).not.toHaveTextContent('not available')
  })

  it('back with «done»: says so while the session is picked up, and offers no form', () => {
    render({ ssoResult: 'done' })
    expect(screen.getByRole('heading', { level: 1, name: 'Signing you in…' })).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Email')).toBeNull()
  })

  it('back with «pending»: waits for an administrator', async () => {
    const { user } = render({ ssoResult: 'pending' })
    expect(screen.getByRole('heading', { level: 1, name: 'Waiting for approval' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByPlaceholderText('Email')).toBeInTheDocument()
  })

  it('back with «code»: the code links the account and signs in, with no resend', async () => {
    const { user, authValue } = render({ ssoResult: 'code' })
    expect(screen.getByText(/email address of your Synology account/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Resend/ })).toBeNull()
    await typeCode(user)
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/'))
    expect(authValue.loginLink).toHaveBeenCalledWith('123456')
    expect(authValue.loginVerify).not.toHaveBeenCalled()
  })

  it('a new account goes on to its name', async () => {
    const { user } = render({ ssoResult: 'code', loginLink: vi.fn().mockResolvedValue({ is_new: true }) })
    await typeCode(user)
    expect(await screen.findByPlaceholderText('First name')).toBeInTheDocument()
  })

  it.each([
    ['approval_pending', 403, 'Waiting for approval'],
    ['login_verify_failed', 400, 'Invalid or expired code.'],
    ['login_verify_failed', 429, 'Too many attempts. Try again later.'],
    ['expired', 400, 'That took too long. Sign in with Synology again.'],
  ])('the link is refused with %s (%i)', async (message, status, text) => {
    const { user } = render({ ssoResult: 'code', loginLink: vi.fn().mockRejectedValue(refusal(message, status)) })
    await typeCode(user)
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})

describe('LoginPage — an account that waits for approval, by email', () => {
  beforeEach(() => vi.clearAllMocks())

  it('when it asks for a code', async () => {
    const { user } = render({ loginStart: vi.fn().mockRejectedValue(refusal('approval_pending', 403)) })
    await user.type(screen.getByPlaceholderText('Email'), 'ana@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('heading', { name: 'Waiting for approval' })).toBeInTheDocument()
  })

  it('when it enters the code of its sign-up', async () => {
    const { user } = render({
      loginStart: vi.fn().mockResolvedValue({ method: 'otp' }),
      loginVerify: vi.fn().mockRejectedValue(refusal('approval_pending', 403)),
    })
    await user.type(screen.getByPlaceholderText('Email'), 'ana@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByLabelText('6-digit code')
    await typeCode(user)
    expect(await screen.findByRole('heading', { name: 'Waiting for approval' })).toBeInTheDocument()
  })
})
