import { act, createEvent, fireEvent, screen, waitFor } from '@testing-library/react'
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

const button = () => screen.queryByRole('link', { name: 'Sign in with Synology' })
const emailField = () => screen.queryByPlaceholderText('Email')

describe('LoginPage — the ways in that are on', () => {
  it.each([
    ['only the provider', { emailForm: false }, true, false],
    ['the provider and the form', { emailForm: true }, true, true],
    ['only the form', { ssoName: null, emailForm: true }, false, true],
    ['none known yet', { ssoName: null, emailForm: null }, false, false],
    ['the provider, the form not known yet', { emailForm: null }, true, false],
  ])('%s', (_, auth, withButton, withForm) => {
    render(auth)
    expect(Boolean(button())).toBe(withButton)
    expect(Boolean(emailField())).toBe(withForm)
    expect(Boolean(screen.queryByText('or'))).toBe(withButton && withForm)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sign in')
  })

  it('the button comes before the form', () => {
    render()
    expect(button().compareDocumentPosition(emailField())).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('with everything off, says so', () => {
    render({ ssoName: null, emailForm: false })
    expect(screen.getByText(/No way to sign in is turned on/)).toBeInTheDocument()
  })
})

describe('LoginPage — identity provider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setReachable(true)
  })
  afterEach(() => sessionStorage.clear())

  it('its button is a page load that marks the tab', () => {
    render()
    expect(button()).toHaveAttribute('href', '/api/auth/oidc/start/')
    expect(click(button())).toBe(true)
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
    ['unavailable', 'Synology is not available right now. Try again in a while.'],
    ['no_account', 'There is no Nudge account for that Synology account.'],
    ['email_taken', 'belongs to a Nudge account that signs in another way'],
    ['email_changed', 'The email of your Synology account has changed.'],
    ['off', 'Signing in with Synology is turned off.'],
    ['denied', "That Synology account can't get into Nudge. Ask your administrator."],
    ['no_email', 'Your Synology account has no email address.'],
    ['limited', 'Too many attempts. Try again later.'],
    ['failed', "We couldn't sign you in with Synology."],
    ['anything-else', "We couldn't sign you in with Synology."],
  ])('back with «%s»: explains it, and the email form is not in error', (ssoResult, text) => {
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

  it('an email of an account that uses it: points to its button', async () => {
    const { user } = render({ loginStart: vi.fn().mockResolvedValue({ method: 'sso' }) })
    await user.type(emailField(), 'nerea@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That account signs in with Synology: use its button.')
    expect(button()).toBeInTheDocument()
    expect(screen.queryByLabelText('6-digit code')).toBeNull()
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
})

describe('LoginPage — an account to link', () => {
  beforeEach(() => vi.clearAllMocks())
  const arrive = async (method, auth) => {
    const linkStart = vi.fn().mockResolvedValue({ email: 'ana@example.com', method })
    const linkAccount = vi.fn().mockResolvedValue({ is_new: false })
    const loginVerify = vi.fn()
    const rendered = render({ ssoResult: 'link', linkStart, linkAccount, loginVerify, ...auth })
    await screen.findByRole('heading', { level: 1, name: 'You already have a Nudge account' })
    return { linkStart, linkAccount, loginVerify, ...rendered }
  }

  it('with its password', async () => {
    const { user, linkStart, linkAccount, loginVerify } = await arrive('password')
    expect(screen.getByText(/ana@example.com. Enter its password to link it to Synology/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Password'), 'pw')
    await user.click(screen.getByRole('button', { name: 'Link and enter' }))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/'))
    expect(linkAccount).toHaveBeenCalledWith({ password: 'pw' })
    expect(linkStart).toHaveBeenCalledOnce()
    expect(loginVerify).not.toHaveBeenCalled()
  })

  it('with a code', async () => {
    const { user, linkAccount } = await arrive('otp')
    expect(screen.getByText(/ana@example.com. Enter the code/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Resend in/ })).toBeDisabled()
    await typeCode(user)
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/'))
    expect(linkAccount).toHaveBeenCalledWith({ code: '123456' })
  })

  it.each([
    ['otp', 'invalid', 400, 'Invalid or expired code.'],
    ['otp', 'locked', 429, 'Too many attempts'],
    ['password', 'locked', 429, 'Too many attempts'],
    ['password', 'invalid', 400, 'Invalid email or password.'],
  ])('%s refused with «%s»: stays there', async (method, message, status, text) => {
    const { user } = await arrive(method, { linkAccount: vi.fn().mockRejectedValue(refusal(message, status)) })
    if (method === 'otp') await typeCode(user)
    else await user.type(screen.getByLabelText('Password'), 'pw{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expect(screen.getByRole('heading', { name: 'You already have a Nudge account' })).toBeInTheDocument()
  })

  it.each([
    ['otp', 'expired', 'Linking the account took too long'],
    ['password', 'expired', 'Linking the account took too long'],
    ['otp', 'method_off', 'Signing in with Synology is turned off.'],
    ['password', 'method_off', 'Signing in with Synology is turned off.'],
  ])('%s, over with «%s»: back to the button', async (method, message, text) => {
    const { user } = await arrive(method, { linkAccount: vi.fn().mockRejectedValue(refusal(message)) })
    if (method === 'otp') await typeCode(user)
    else await user.type(screen.getByLabelText('Password'), 'pw{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expect(button()).toBeInTheDocument()
  })

  it.each([
    [refusal('expired'), 'Linking the account took too long'],
    [refusal('x', 429), 'Too many attempts'],
    [new TypeError('Failed to fetch'), "We couldn't sign you in with Synology."],
  ])('it cannot be asked which: %s', async (error, text) => {
    render({ ssoResult: 'link', linkStart: vi.fn().mockRejectedValue(error) })
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expect(button()).toBeInTheDocument()
  })

  it('going back leaves an ordinary form', async () => {
    const { user, linkAccount, loginVerify } = await arrive('password', {
      loginStart: vi.fn().mockResolvedValue({ method: 'password' }),
    })
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(await screen.findByLabelText('Password'), 'pw{Enter}')
    await waitFor(() => expect(loginVerify).toHaveBeenCalledWith('ana@example.com', { password: 'pw' }))
    expect(linkAccount).not.toHaveBeenCalled()
  })
})

describe('LoginPage — another code', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  const seconds = async (n) => {
    for (let i = 0; i < n; i++) await act(() => vi.advanceTimersByTimeAsync(1000))
  }
  const resend = () => act(async () => fireEvent.click(screen.getByRole('button', { name: 'Resend code' })))

  it('to sign in', async () => {
    const loginStart = vi.fn().mockResolvedValue({ method: 'otp' })
    render({ loginStart })
    fireEvent.change(emailField(), { target: { value: 'ana@example.com' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Continue' })))
    await seconds(30)
    await resend()
    expect(loginStart.mock.calls).toEqual([['ana@example.com'], ['ana@example.com']])
    expect(screen.getByRole('button', { name: 'Resend in 30s' })).toBeDisabled()
    await seconds(30)
    loginStart.mockRejectedValueOnce(refusal('x', 429))
    await resend()
    expect(screen.getByRole('alert')).toHaveTextContent('Too many attempts')
    loginStart.mockRejectedValueOnce(refusal('x', 500))
    await resend()
    expect(screen.getByRole('alert')).not.toHaveTextContent('Too many attempts')
  })

  it('to link the account, until it is too late', async () => {
    const linkStart = vi.fn().mockResolvedValue({ email: 'ana@example.com', method: 'otp' })
    const { authValue } = render({ ssoResult: 'link', linkStart })
    await seconds(31)
    await resend()
    expect(linkStart).toHaveBeenCalledTimes(2)
    expect(authValue.loginStart).not.toHaveBeenCalled()
    await seconds(30)
    linkStart.mockRejectedValueOnce(refusal('expired'))
    await resend()
    expect(screen.getByRole('alert')).toHaveTextContent('Linking the account took too long')
    expect(button()).toBeInTheDocument()
  })
})

describe('LoginPage — an email that does not go on', () => {
  it.each([
    ['method_off', 'The way that account signs in is turned off.'],
    ['not_activated', 'That account has no password yet.'],
    ['disposable_email', 'Please use a permanent email address'],
  ])('%s', async (message, text) => {
    const { user } = render({ loginStart: vi.fn().mockRejectedValue(refusal(message, 403)) })
    await user.type(emailField(), 'ana@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expect(emailField()).toHaveAttribute('aria-invalid', 'true')
  })
})

describe('LoginPage — a method turned off after the email', () => {
  it.each([
    ['password', 'Password', 'pw'],
    ['otp', '6-digit code', '123456'],
  ])('%s', async (method, field, value) => {
    const { user } = render({
      loginStart: vi.fn().mockResolvedValue({ method }),
      loginVerify: vi.fn().mockRejectedValue(refusal('method_off', 403)),
    })
    await user.type(emailField(), 'ana@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(await screen.findByPlaceholderText(field), value)
    if (method === 'password') await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText(/The way that account signs in is turned off/)).toBeInTheDocument()
  })
})

describe('LoginPage — the first administrator', () => {
  const reachSetup = async (auth, newEmail) => {
    const rendered = render({
      ssoName: null,
      loginStart: vi.fn().mockResolvedValue({ method: 'password' }),
      loginVerify: vi.fn().mockRejectedValue(refusal('setup_required', 403)),
      ...auth,
    })
    const { user } = rendered
    await user.type(emailField(), 'admin@example.com')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(await screen.findByPlaceholderText('Password'), 'from-env')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { level: 1, name: 'Set up your account' })
    if (newEmail) {
      await user.clear(screen.getByLabelText('Email'))
      await user.type(screen.getByLabelText('Email'), newEmail)
    }
    await user.type(screen.getByLabelText('First name'), ' Uxía ')
    await user.type(screen.getByLabelText('Last name'), 'Rey')
    await user.type(screen.getByLabelText('New password'), 'a-Long-one')
    await user.click(screen.getByRole('button', { name: 'Save and enter' }))
    return rendered
  }

  beforeEach(() => vi.clearAllMocks())

  it('can change the email of `.env` for their own', async () => {
    const { authValue } = await reachSetup({}, 'uxia@example.com')
    await waitFor(() => expect(authValue.setUp).toHaveBeenCalled())
    expect(authValue.setUp.mock.calls[0][0]).toMatchObject({
      email: 'admin@example.com',
      new_email: 'uxia@example.com',
    })
  })

  it('gives their details and a password of their own, and is in', async () => {
    const { authValue } = await reachSetup()
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/'))
    expect(authValue.setUp).toHaveBeenCalledWith({
      email: 'admin@example.com',
      password: 'from-env',
      new_email: 'admin@example.com',
      first_name: 'Uxía',
      last_name: 'Rey',
      new_password: 'a-Long-one',
    })
  })

  it.each([
    [refusal('email_taken', 409), 'That email belongs to another account.', 'Email'],
    [refusal('same_password'), 'Choose a different one', 'New password'],
    [Object.assign(refusal('weak_password'), { detail: 'Too common.' }), 'Too common.', 'New password'],
    [refusal('locked', 429), 'Too many attempts. Try again later.', null],
    [new TypeError('Failed to fetch'), "We couldn't save your account.", null],
  ])('refused: %s', async (error, text, field) => {
    await reachSetup({ setUp: vi.fn().mockRejectedValue(error) })
    expect(await screen.findByText(new RegExp(text))).toBeInTheDocument()
    if (field) await waitFor(() => expect(screen.getByLabelText(field)).toHaveFocus())
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('done by somebody else meanwhile: starts again', async () => {
    await reachSetup({ setUp: vi.fn().mockRejectedValue(refusal('invalid')) })
    expect(await screen.findByPlaceholderText('Email')).toBeInTheDocument()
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
