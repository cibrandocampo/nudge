import { render, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import App from '../App'

it('leads the link of the email to choosing a password, and leaves no trace of its token', async () => {
  window.history.pushState(null, '', '/activate#12.abc-DEF')
  const entries = window.history.length
  render(<App />)
  expect(await screen.findByRole('heading', { name: 'Choose your password' })).toBeInTheDocument()
  await waitFor(() => expect(window.location.hash).toBe(''))
  expect(window.location.pathname).toBe('/activate')
  expect(window.history).toHaveLength(entries) // replaced, so going back does not show it
})
