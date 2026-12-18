import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { __resetForTests, setReachable } from '../../offline/reachability'
import QueryHandler from '../QueryHandler'

describe('QueryHandler', () => {
  it('renders a Spinner when isLoading', () => {
    render(
      <QueryHandler isLoading>
        <div>content</div>
      </QueryHandler>,
    )
    expect(screen.getByTestId('spinner')).toBeInTheDocument()
    expect(screen.queryByText('content')).not.toBeInTheDocument()
  })

  it('renders the notFoundKey message when isError with status 404', () => {
    render(
      <QueryHandler isError error={{ status: 404 }} notFoundKey="stockDetail.notFound" errorKey="common.error">
        <div>content</div>
      </QueryHandler>,
    )
    // The page's only content: its h1 (#169).
    expect(screen.getByRole('heading', { level: 1, name: 'Stock not found.' })).toBeInTheDocument()
    expect(screen.queryByText('content')).not.toBeInTheDocument()
  })

  it('renders the errorKey message when isError without 404', () => {
    render(
      <QueryHandler isError error={{ status: 500 }} notFoundKey="stockDetail.notFound">
        <div>content</div>
      </QueryHandler>,
    )
    expect(
      screen.getByRole('heading', { level: 1, name: 'Could not load data. Try refreshing the page.' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('content')).not.toBeInTheDocument()
  })

  it('renders the notFoundKey message when notFound is true (no error)', () => {
    render(
      <QueryHandler notFound notFoundKey="stockDetail.notFound">
        <div>content</div>
      </QueryHandler>,
    )
    expect(screen.getByRole('heading', { level: 1, name: 'Stock not found.' })).toBeInTheDocument()
    expect(screen.queryByText('content')).not.toBeInTheDocument()
  })

  it('renders children when not loading, not error, and not notFound', () => {
    render(
      <QueryHandler>
        <div>content</div>
      </QueryHandler>,
    )
    expect(screen.getByText('content')).toBeInTheDocument()
    expect(screen.queryByTestId('spinner')).not.toBeInTheDocument()
  })

  it('falls through to errorKey when isError without notFoundKey', () => {
    render(
      <QueryHandler isError error={{ status: 404 }}>
        <div>content</div>
      </QueryHandler>,
    )
    // no notFoundKey provided → 404 falls through to errorKey
    expect(screen.getByText('Could not load data. Try refreshing the page.')).toBeInTheDocument()
  })

  // ── Degraded mode (T155): render persisted data even when isError ────────
  it('renders children when isError but data is present (degraded mode)', () => {
    render(
      <QueryHandler isError error={{ status: 500 }} data={{ id: 1, name: 'foo' }}>
        <div>content</div>
      </QueryHandler>,
    )
    expect(screen.getByText('content')).toBeInTheDocument()
    expect(screen.queryByText('Could not load data. Try refreshing the page.')).not.toBeInTheDocument()
  })

  it('renders the errorKey message when isError and data is undefined', () => {
    render(
      <QueryHandler isError error={{ status: 500 }} data={undefined}>
        <div>content</div>
      </QueryHandler>,
    )
    expect(screen.getByText('Could not load data. Try refreshing the page.')).toBeInTheDocument()
    expect(screen.queryByText('content')).not.toBeInTheDocument()
  })

  it('404 wins over data presence (resource is definitively gone)', () => {
    render(
      <QueryHandler isError error={{ status: 404 }} data={{ id: 1, name: 'foo' }} notFoundKey="stockDetail.notFound">
        <div>content</div>
      </QueryHandler>,
    )
    expect(screen.getByText('Stock not found.')).toBeInTheDocument()
    expect(screen.queryByText('content')).not.toBeInTheDocument()
  })

  it('treats an empty array data as valid (renders children in degraded mode)', () => {
    render(
      <QueryHandler isError error={{ status: 500 }} data={[]}>
        <div>content</div>
      </QueryHandler>,
    )
    expect(screen.getByText('content')).toBeInTheDocument()
  })
})

// The server unreachable and nothing to show (no copy on the device): the offline placeholder, not
// an error or "not found" (T264).
describe('QueryHandler with the server unreachable', () => {
  afterEach(() => __resetForTests())

  const renderOffline = (props) => {
    act(() => setReachable(false))
    return render(
      <MemoryRouter>
        <QueryHandler notFoundKey="stockDetail.notFound" {...props}>
          <div>content</div>
        </QueryHandler>
      </MemoryRouter>,
    )
  }

  it.each([
    ['its load failed', { isError: true, error: {} }],
    ['it ended with no data', { notFound: true }],
  ])('shows the placeholder when %s', (_, props) => {
    renderOffline(props)
    expect(screen.getByTestId('offline-locked-placeholder')).toBeInTheDocument()
    expect(screen.queryByText('content')).not.toBeInTheDocument()
  })

  it('keeps the spinner while it may still get a copy', () => {
    renderOffline({ isLoading: true })
    expect(screen.getByTestId('spinner')).toBeInTheDocument()
  })

  it('shows the data it has', () => {
    renderOffline({ isError: true, error: {}, data: { id: 1 } })
    expect(screen.getByText('content')).toBeInTheDocument()
  })

  it('leaves a page that loads nothing alone (a create form)', () => {
    renderOffline({})
    expect(screen.getByText('content')).toBeInTheDocument()
  })

  it('swaps to the page once the server answers', () => {
    renderOffline({ isError: true, error: {} })
    act(() => setReachable(true))
    expect(screen.queryByTestId('offline-locked-placeholder')).not.toBeInTheDocument()
  })
})
