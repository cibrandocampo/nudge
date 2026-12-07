import 'fake-indexeddb/auto'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '../../../test/mocks/server'
import { clear } from '../../../offline/queue'
import { useLogRoutine } from '../useLogRoutine'
import { useUndoLogRoutine } from '../useUndoLogRoutine'

const BASE = 'http://localhost/api'

// A routine log writes the product's consumption and its Undo removes it, so
// both refresh the consumptions a product's history reads.
function render(useHook) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  const wrapper = ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useHook(), { wrapper })
  const invalidatedKeys = () => invalidate.mock.calls.map(([arg]) => arg.queryKey)
  return { result, invalidatedKeys }
}

beforeEach(async () => {
  await clear()
})

afterEach(async () => {
  await clear()
})

describe('routine log and its Undo refresh the consumptions', () => {
  it('logging a routine invalidates the consumptions', async () => {
    server.use(http.post(`${BASE}/routines/3/log/`, () => HttpResponse.json({ id: 9 }, { status: 201 })))
    const { result, invalidatedKeys } = render(useLogRoutine)

    await act(async () => {
      await result.current.mutateAsync({ routineId: 3 })
    })

    expect(invalidatedKeys()).toContainEqual(['stock-consumptions'])
  })

  it('undoing a routine log invalidates the consumptions', async () => {
    server.use(http.delete(`${BASE}/entries/9/`, () => new HttpResponse(null, { status: 204 })))
    const { result, invalidatedKeys } = render(useUndoLogRoutine)

    await act(async () => {
      await result.current.mutateAsync({ entryId: 9, routineName: 'Filter' })
    })

    expect(invalidatedKeys()).toContainEqual(['stock-consumptions'])
  })
})
