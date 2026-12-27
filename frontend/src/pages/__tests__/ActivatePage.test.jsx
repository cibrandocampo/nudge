import { screen, waitFor } from '@testing-library/react'
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../../test/helpers'
import ActivatePage from '../ActivatePage'

function Where() {
  const navigate = useNavigate()
  const { pathname, hash } = useLocation()
  return (
    <>
      <output aria-label="address">{pathname + hash}</output>
      <button onClick={() => navigate('/activate#9.new')}>other link</button>
    </>
  )
}

const render = (address, auth) =>
  renderWithProviders(
    <>
      <Where />
      <Routes>
        <Route path="/activate" element={<ActivatePage />} />
        <Route path="*" element={null} />
      </Routes>
    </>,
    { auth: { user: null, ...auth }, initialEntries: [address] },
  )
const address = () => screen.getByLabelText('address').textContent
const refusal = (message, status = 400, detail) => Object.assign(new Error(message), { status, detail })

async function choose(user, password = 'a-Long-one') {
  await user.type(screen.getByLabelText('New password'), password)
  await user.click(screen.getByRole('button', { name: 'Save and enter' }))
}

describe('ActivatePage', () => {
  beforeEach(() => vi.clearAllMocks())

  it('takes the token out of the address, sends it with the password and enters', async () => {
    const { user, authValue } = render('/activate#12.abc-DEF')
    expect(address()).toBe('/activate')
    expect(screen.getByRole('heading', { level: 1, name: 'Choose your password' })).toBeInTheDocument()
    expect(screen.getByLabelText('New password')).toHaveAttribute('autocomplete', 'new-password')
    await choose(user)
    await waitFor(() => expect(address()).toBe('/'))
    expect(authValue.choosePassword).toHaveBeenCalledWith({ uid: '12', token: 'abc-DEF', password: 'a-Long-one' })
  })

  it.each(['/activate', '/activate#', '/activate#12', '/activate#x.abc'])('without a link in %s, says so', (where) => {
    render(where)
    expect(screen.getByRole('heading', { level: 1, name: 'This link no longer works' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toHaveAttribute('href', '/login')
  })

  it('a link that no longer works', async () => {
    const { user } = render('/activate#12.abc', { choosePassword: vi.fn().mockRejectedValue(refusal('invalid_link')) })
    await choose(user)
    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeInTheDocument()
  })

  it('another link opened over the same screen', async () => {
    const { user } = render('/activate')
    await user.click(screen.getByText('other link'))
    expect(screen.getByLabelText('New password')).toBeInTheDocument()
    expect(address()).toBe('/activate')
  })

  it('a weak password says why, until it is changed', async () => {
    const choosePassword = vi.fn().mockRejectedValue(refusal('weak_password', 400, 'Too common.'))
    const { user } = render('/activate#12.abc', { choosePassword })
    await choose(user, 'password1')
    const field = screen.getByLabelText('New password')
    expect(await screen.findByText('Too common.')).toBeInTheDocument()
    expect(field).toHaveFocus()
    expect(field).toHaveAccessibleDescription('Too common.')
    await user.type(field, '2')
    expect(screen.queryByText('Too common.')).toBeNull()
    expect(field).not.toHaveAttribute('aria-invalid')
  })

  it.each([
    [refusal('method_off', 403), 'Signing in with a password is turned off'],
    [refusal('sign_in_failed', 429), 'Too many attempts'],
    [new TypeError('Failed to fetch'), "We couldn't save the password"],
  ])('refused: %s', async (error, text) => {
    const { user } = render('/activate#12.abc', { choosePassword: vi.fn().mockRejectedValue(error) })
    await choose(user)
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expect(screen.getByLabelText('New password')).toHaveValue('a-Long-one')
  })
})
