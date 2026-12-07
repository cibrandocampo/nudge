import { QueryClient } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { server } from '../../test/mocks/server'
import { renderWithProviders } from '../../test/helpers'
import ContainerSheet from '../ContainerSheet'

const BASE = 'http://localhost/api'
const stock = {
  id: 7,
  name: 'Eye drops',
  kind: 'container',
  quantity: 0,
  quantity_available: 0,
  lots: [],
  open_containers: [{ id: 11, label: 'Home', level: 2, opened_on: '2026-12-01', discard_by: null }],
}

describe('ContainerSheet', () => {
  it('asks how much is left, with the stock’s open bottles', async () => {
    server.use(http.get(`${BASE}/stock/7/`, () => HttpResponse.json(stock)))
    renderWithProviders(<ContainerSheet stockId={7} onClose={() => {}} />)
    expect(await screen.findByRole('dialog', { name: 'How much Eye drops is left?' })).toBeInTheDocument()
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', '½')
  })

  it('shows a spinner until the stock is known, and closes', async () => {
    server.use(http.get(`${BASE}/stock/7/`, () => new Promise(() => {})))
    const onClose = vi.fn()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { user } = renderWithProviders(<ContainerSheet stockId={7} onClose={onClose} />, { queryClient })
    expect(screen.getByTestId('spinner')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })
})
