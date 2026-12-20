import 'fake-indexeddb/auto'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OfflineError } from '../../api/errors'
import { mockNetworkError } from '../../test/mocks/handlers'
import { server } from '../../test/mocks/server'
import { clear } from '../../offline/queue'
import { useDashboard } from '../useDashboard'
import { useRoutine, useRoutineEntries, useRoutines } from '../useRoutines'
import { useContacts } from '../useContacts'
import { useDeleteRoutine } from '../mutations/useDeleteRoutine'
import { useLogRoutine } from '../mutations/useLogRoutine'
import { useUpdateRoutine } from '../mutations/useUpdateRoutine'

const BASE = 'http://localhost/api'

function renderWithQuery(hookFn) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  return renderHook(hookFn, { wrapper })
}

beforeEach(() => {
  localStorage.setItem('access_token', 'test-token')
})

describe('routine query hooks', () => {
  it('useDashboard returns the JSON payload', async () => {
    server.use(http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [], upcoming: [{ id: 1 }] })))
    const { result } = renderWithQuery(() => useDashboard())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data.upcoming).toEqual([{ id: 1 }])
  })

  it('useDashboard surfaces errors with status', async () => {
    server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 500 })))
    const { result } = renderWithQuery(() => useDashboard())
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error.status).toBe(500)
  })

  it('useRoutines unwraps paginated results', async () => {
    server.use(http.get(`${BASE}/routines/`, () => HttpResponse.json({ results: [{ id: 7, name: 'x' }] })))
    const { result } = renderWithQuery(() => useRoutines())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual([{ id: 7, name: 'x' }])
  })

  it('useRoutines accepts a bare array too', async () => {
    server.use(http.get(`${BASE}/routines/`, () => HttpResponse.json([{ id: 1 }])))
    const { result } = renderWithQuery(() => useRoutines())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual([{ id: 1 }])
  })

  it('useRoutine is disabled when id is null', () => {
    const { result } = renderWithQuery(() => useRoutine(null))
    expect(result.current.fetchStatus).toBe('idle')
  })

  it('useRoutine fetches a single routine', async () => {
    server.use(http.get(`${BASE}/routines/3/`, () => HttpResponse.json({ id: 3, name: 'Yoga' })))
    const { result } = renderWithQuery(() => useRoutine(3))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data.name).toBe('Yoga')
  })

  it('useRoutine surfaces 404 with a status', async () => {
    server.use(http.get(`${BASE}/routines/999/`, () => new HttpResponse(null, { status: 404 })))
    const { result } = renderWithQuery(() => useRoutine(999))
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error.status).toBe(404)
  })

  it('useRoutineEntries trims to the requested limit', async () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({ id: i, notes: '' }))
    server.use(http.get(`${BASE}/routines/1/entries/`, () => HttpResponse.json(rows)))
    const { result } = renderWithQuery(() => useRoutineEntries(1, 3))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toHaveLength(3)
  })

  it('useContacts returns the list', async () => {
    server.use(http.get(`${BASE}/auth/contacts/`, () => HttpResponse.json([{ id: 50, username: 'bob' }])))
    const { result } = renderWithQuery(() => useContacts())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual([{ id: 50, username: 'bob' }])
  })
})

// ── Routine mutation hooks — optimistic updates (T062) ─────────────────────

function makeMutClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
}

function renderMut(hookFn, qc = makeMutClient()) {
  const wrapper = ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  const { result } = renderHook(hookFn, { wrapper })
  return { result, qc }
}

describe('routine mutation hooks — optimistic updates (T062)', () => {
  beforeEach(async () => {
    await clear()
  })

  afterEach(async () => {
    await clear()
  })

  it('useLogRoutine moves the routine from dashboard.due to dashboard.upcoming optimistically', async () => {
    // T112: the optimistic now MOVES the routine instead of just dropping
    // it from `due`, so the user doesn't see it vanish offline. The
    // backend invalidate after onSuccess overwrites the local
    // approximation when online.
    server.use(http.post(`${BASE}/routines/5/log/`, () => HttpResponse.json({ id: 42 }, { status: 201 })))
    const { result, qc } = renderMut(() => useLogRoutine())
    qc.setQueryData(['dashboard'], {
      due: [{ id: 5, name: 'Pills', interval_hours: 24 }],
      upcoming: [{ id: 6, name: 'Yoga', next_due_at: '2099-01-01T00:00:00Z' }],
    })

    await act(async () => {
      await result.current.mutateAsync({ routineId: 5 })
    })
    const dash = qc.getQueryData(['dashboard'])
    expect(dash.due).toEqual([])
    // Pills sits BEFORE Yoga because Yoga's next_due_at is far future.
    expect(dash.upcoming).toHaveLength(2)
    expect(dash.upcoming.map((r) => r.id)).toEqual([5, 6])
    const moved = dash.upcoming[0]
    expect(moved.id).toBe(5)
    expect(moved.is_due).toBe(false)
    expect(moved.is_overdue).toBe(false)
    expect(moved.next_due_at).toBeTruthy()
  })

  it('useLogRoutine rolls back the dashboard when the server rejects', async () => {
    server.use(http.post(`${BASE}/routines/5/log/`, () => new HttpResponse(null, { status: 400 })))
    const { result, qc } = renderMut(() => useLogRoutine())
    const original = { due: [{ id: 5, name: 'Pills' }], upcoming: [] }
    qc.setQueryData(['dashboard'], original)

    await act(async () => {
      try {
        await result.current.mutateAsync({ routineId: 5 })
      } catch {
        // expected
      }
    })
    expect(qc.getQueryData(['dashboard'])).toEqual(original)
  })

  it('useLogRoutine rolls back and surfaces the body of a 422 insufficient_stock from consume_lots', async () => {
    // Since T057 the 422 can also come from `consume_lots` after the view's
    // pre-check passed (the chosen lot emptied meanwhile): same rollback, and
    // the body reaches the caller for errorToastMessage.
    const body = { detail: 'Insufficient stock.', code: 'insufficient_stock', required: 2, available: 1 }
    server.use(http.post(`${BASE}/routines/5/log/`, () => HttpResponse.json(body, { status: 422 })))
    const { result, qc } = renderMut(() => useLogRoutine())
    const original = { due: [{ id: 5, name: 'Pills', interval_hours: 24 }], upcoming: [] }
    qc.setQueryData(['dashboard'], original)
    qc.setQueryData(['routine', 5], { id: 5, is_due: true })

    let caught
    await act(async () => {
      await result.current.mutateAsync({ routineId: 5, lotSelections: [{ lot_id: 9, quantity: 2 }] }).catch((err) => {
        caught = err
      })
    })
    expect(caught.status).toBe(422)
    expect(caught.body).toEqual(body)
    expect(qc.getQueryData(['dashboard'])).toEqual(original)
    expect(qc.getQueryData(['routine', 5])).toEqual({ id: 5, is_due: true })
  })

  it('useLogRoutine re-dates an upcoming routine in place without duplicating it or touching due', async () => {
    server.use(http.post(`${BASE}/routines/6/log/`, () => HttpResponse.json({ id: 43 }, { status: 201 })))
    const { result, qc } = renderMut(() => useLogRoutine())
    const due = [{ id: 5, name: 'Pills', interval_hours: 24, is_due: true }]
    qc.setQueryData(['dashboard'], {
      due,
      upcoming: [{ id: 6, name: 'Yoga', interval_hours: 48, next_due_at: '2000-01-01T00:00:00.000Z' }],
    })
    const before = Date.now()

    await act(async () => {
      await result.current.mutateAsync({ routineId: 6 })
    })
    const dash = qc.getQueryData(['dashboard'])
    expect(dash.due).toEqual(due)
    expect(dash.upcoming.map((r) => r.id)).toEqual([6])
    const moved = dash.upcoming[0]
    const lastEntry = new Date(moved.last_entry_at).getTime()
    expect(lastEntry).toBeGreaterThanOrEqual(before)
    expect(new Date(moved.next_due_at).getTime()).toBe(lastEntry + 48 * 3600 * 1000)
    expect(moved.hours_until_due).toBe(48)
  })

  it('useLogRoutine patches the routine detail cache when completing an upcoming routine', async () => {
    server.use(http.post(`${BASE}/routines/6/log/`, () => HttpResponse.json({ id: 43 }, { status: 201 })))
    const { result, qc } = renderMut(() => useLogRoutine())
    qc.setQueryData(['dashboard'], {
      due: [],
      upcoming: [{ id: 6, name: 'Yoga', interval_hours: 48, next_due_at: '2099-01-01T00:00:00.000Z' }],
    })
    qc.setQueryData(['routine', 6], {
      id: 6,
      name: 'Yoga',
      interval_hours: 48,
      is_due: false,
      is_overdue: false,
      last_entry_at: null,
    })

    await act(async () => {
      await result.current.mutateAsync({ routineId: 6, clientCreatedAt: '2026-11-04T08:00:00.000Z' })
    })
    expect(qc.getQueryData(['routine', 6])).toEqual({
      id: 6,
      name: 'Yoga',
      interval_hours: 48,
      is_due: false,
      is_overdue: false,
      last_entry_at: '2026-11-04T08:00:00.000Z',
      // The detail page reads its status from the due date (routineStatus).
      next_due_at: '2026-11-06T08:00:00.000Z',
      hours_until_due: 48,
    })
  })

  it('useLogRoutine re-sorts upcoming after completing an upcoming routine', async () => {
    server.use(http.post(`${BASE}/routines/6/log/`, () => HttpResponse.json({ id: 43 }, { status: 201 })))
    const { result, qc } = renderMut(() => useLogRoutine())
    // Yoga is first now; with a week-long interval its new next-due lands
    // after Water's, which is due in one day.
    qc.setQueryData(['dashboard'], {
      due: [],
      upcoming: [
        { id: 6, name: 'Yoga', interval_hours: 168, next_due_at: new Date(Date.now() + 3600e3).toISOString() },
        { id: 7, name: 'Water', interval_hours: 24, next_due_at: new Date(Date.now() + 24 * 3600e3).toISOString() },
      ],
    })

    await act(async () => {
      await result.current.mutateAsync({ routineId: 6 })
    })
    expect(qc.getQueryData(['dashboard']).upcoming.map((r) => r.id)).toEqual([7, 6])
  })

  it('useLogRoutine bases an upcoming routine on an explicit clientCreatedAt', async () => {
    server.use(http.post(`${BASE}/routines/6/log/`, () => HttpResponse.json({ id: 43 }, { status: 201 })))
    const { result, qc } = renderMut(() => useLogRoutine())
    qc.setQueryData(['dashboard'], {
      due: [],
      upcoming: [{ id: 6, name: 'Yoga', interval_hours: 12, next_due_at: '2099-01-01T00:00:00.000Z' }],
    })

    await act(async () => {
      await result.current.mutateAsync({ routineId: 6, clientCreatedAt: '2026-11-04T08:00:00.000Z' })
    })
    const moved = qc.getQueryData(['dashboard']).upcoming[0]
    expect(moved.last_entry_at).toBe('2026-11-04T08:00:00.000Z')
    expect(moved.next_due_at).toBe('2026-11-04T20:00:00.000Z')
  })

  it('useLogRoutine leaves the dashboard untouched when the routine is in neither list', async () => {
    server.use(http.post(`${BASE}/routines/8/log/`, () => HttpResponse.json({ id: 44 }, { status: 201 })))
    const { result, qc } = renderMut(() => useLogRoutine())
    const original = { due: [{ id: 5, name: 'Pills' }], upcoming: [{ id: 6, name: 'Yoga' }] }
    qc.setQueryData(['dashboard'], original)

    await act(async () => {
      await result.current.mutateAsync({ routineId: 8 })
    })
    expect(qc.getQueryData(['dashboard'])).toBe(original)
  })

  it('useLogRoutine restores upcoming when the server rejects an upcoming completion', async () => {
    server.use(http.post(`${BASE}/routines/6/log/`, () => new HttpResponse(null, { status: 400 })))
    const { result, qc } = renderMut(() => useLogRoutine())
    const original = {
      due: [],
      upcoming: [{ id: 6, name: 'Yoga', interval_hours: 48, next_due_at: '2099-01-01T00:00:00.000Z' }],
    }
    qc.setQueryData(['dashboard'], original)

    await act(async () => {
      try {
        await result.current.mutateAsync({ routineId: 6 })
      } catch {
        // expected
      }
    })
    expect(qc.getQueryData(['dashboard'])).toEqual(original)
  })

  it('useUpdateRoutine is online-only: offline it rejects and rolls the caches back (#258)', async () => {
    server.use(mockNetworkError('patch', '/routines/5/'))
    const { result, qc } = renderMut(() => useUpdateRoutine())
    qc.setQueryData(['routine', 5], { id: 5, name: 'Pills' })
    qc.setQueryData(['routines'], [{ id: 5, name: 'Pills' }])

    let error
    await act(async () => {
      error = await result.current.mutateAsync({ routineId: 5, patch: { name: 'Vitamins' } }).catch((err) => err)
    })
    expect(error).toBeInstanceOf(OfflineError)
    expect(qc.getQueryData(['routine', 5])).toEqual({ id: 5, name: 'Pills' })
    expect(qc.getQueryData(['routines'])).toEqual([{ id: 5, name: 'Pills' }])
  })

  it('useUpdateRoutine rolls back on non-offline error', async () => {
    server.use(http.patch(`${BASE}/routines/5/`, () => new HttpResponse(null, { status: 400 })))
    const { result, qc } = renderMut(() => useUpdateRoutine())
    qc.setQueryData(['routine', 5], { id: 5, name: 'Pills' })

    await act(async () => {
      try {
        await result.current.mutateAsync({ routineId: 5, patch: { name: 'Vitamins' } })
      } catch {
        // expected
      }
    })
    expect(qc.getQueryData(['routine', 5])).toEqual({ id: 5, name: 'Pills' })
  })

  it('useDeleteRoutine drops the routine optimistically and rolls back on 4xx', async () => {
    server.use(http.delete(`${BASE}/routines/5/`, () => new HttpResponse(null, { status: 403 })))
    const { result, qc } = renderMut(() => useDeleteRoutine())
    qc.setQueryData(['routines'], [{ id: 5, name: 'Pills' }])
    qc.setQueryData(['dashboard'], { due: [{ id: 5 }], upcoming: [] })

    await act(async () => {
      try {
        await result.current.mutateAsync({ routineId: 5 })
      } catch {
        // expected
      }
    })
    expect(qc.getQueryData(['routines'])).toEqual([{ id: 5, name: 'Pills' }])
    expect(qc.getQueryData(['dashboard']).due).toEqual([{ id: 5 }])
  })
})

// Direct registry exercises for rollback edge cases. Hits the early-
// return branches inside `useLogRoutine` / `useDeleteRoutine` /
// `useConsumeStock` rollbacks that the happy-path tests above don't
// reach (empty caches, routine already moved, list rebuild fallback).
describe('rollback edge cases', () => {
  beforeEach(async () => {
    // Pre-import all hooks so the registry is dense.
    await import('../mutations/useLogRoutine')
    await import('../mutations/useDeleteRoutine')
    await import('../mutations/useConsumeStock')
  })

  function makeQc(seed = {}) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    for (const [key, value] of Object.entries(seed)) {
      qc.setQueryData(JSON.parse(key), value)
    }
    return qc
  }

  it('logRoutine rollback no-ops when the dashboard cache is empty', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc()
    expect(applyRollback(qc, 'logRoutine', { routineId: 5 })).toBe(true)
    expect(qc.getQueryData(['dashboard'])).toBeUndefined()
  })

  it('logRoutine rollback no-ops when the routine is not in upcoming', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['dashboard'])]: { due: [{ id: 5 }], upcoming: [{ id: 9 }] },
    })
    applyRollback(qc, 'logRoutine', { routineId: 5 })
    // Untouched: upcoming still has only id 9, due still has id 5.
    const dash = qc.getQueryData(['dashboard'])
    expect(dash.upcoming.map((r) => r.id)).toEqual([9])
    expect(dash.due.map((r) => r.id)).toEqual([5])
  })

  it('logRoutine rollback rebuilds dashboard when due/upcoming arrays are missing', async () => {
    // Hits the `prev.upcoming ?? []` and `prev.due ?? []` fallbacks.
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['dashboard'])]: {
        // Both arrays missing — the rollback must default to []. Routine
        // not present in upcoming so the rollback no-ops, but the
        // ?? [] branches still execute on the way to the find().
      },
    })
    applyRollback(qc, 'logRoutine', { routineId: 5 })
    expect(qc.getQueryData(['dashboard'])).toEqual({})
  })

  it('logRoutine rollback restores the routine to due when found in upcoming', async () => {
    // Hits the `restored` build + the `qc.setQueryData(['routine', id])`
    // branch where prev is truthy.
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['dashboard'])]: {
        due: [{ id: 9 }],
        upcoming: [{ id: 5, name: 'Pills', is_due: false, is_overdue: false }],
      },
      [JSON.stringify(['routine', 5])]: { id: 5, name: 'Pills', is_due: false, is_overdue: false },
    })
    applyRollback(qc, 'logRoutine', { routineId: 5 })
    const dash = qc.getQueryData(['dashboard'])
    expect(dash.upcoming.map((r) => r.id)).toEqual([])
    expect(dash.due.map((r) => r.id).sort()).toEqual([5, 9])
    const moved = dash.due.find((r) => r.id === 5)
    expect(moved.is_due).toBe(true)
    expect(moved.is_overdue).toBe(true)
    // ['routine', id] branch where prev is truthy.
    expect(qc.getQueryData(['routine', 5])).toMatchObject({ is_due: true, is_overdue: true })
  })

  it('logRoutine rollback leaves ["routine", id] alone when its cache is null', async () => {
    // Hits the `prev ? {...} : prev` else-branch on the ['routine', id]
    // setter (cache exists but holds null).
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['routine', 5])]: null,
    })
    applyRollback(qc, 'logRoutine', { routineId: 5 })
    expect(qc.getQueryData(['routine', 5])).toBeNull()
  })

  it('logRoutine rollback from upcoming restores the previous dates and leaves due alone', async () => {
    // T102: a discarded offline completion of an upcoming routine must not
    // move it into due as overdue — it never was.
    const { applyRollback } = await import('../../offline/rollbacks')
    const previous = { next_due_at: '2099-02-01T00:00:00.000Z', last_entry_at: null, hours_until_due: 50 }
    const qc = makeQc({
      [JSON.stringify(['dashboard'])]: {
        due: [{ id: 9 }],
        upcoming: [
          { id: 5, name: 'Pills', next_due_at: '2099-03-01T00:00:00.000Z', last_entry_at: '2026-11-04T10:00:00.000Z' },
          { id: 7, name: 'Yoga', next_due_at: '2099-02-15T00:00:00.000Z' },
        ],
      },
      [JSON.stringify(['routine', 5])]: { id: 5, next_due_at: '2099-03-01T00:00:00.000Z', last_entry_at: 'x' },
    })
    applyRollback(qc, 'logRoutine', { routineId: 5, from: 'upcoming', previous })
    const dash = qc.getQueryData(['dashboard'])
    expect(dash.due).toEqual([{ id: 9 }])
    expect(dash.upcoming.map((r) => r.id)).toEqual([5, 7])
    expect(dash.upcoming[0]).toMatchObject(previous)
    expect(qc.getQueryData(['routine', 5])).toMatchObject(previous)
  })

  it('logRoutine rollback from due puts the previous dates back, so the clock places it in Today again', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const previous = {
      next_due_at: '2026-01-01T00:00:00.000Z',
      last_entry_at: '2025-12-31T00:00:00.000Z',
      hours_until_due: -3,
    }
    const optimistic = { id: 5, name: 'Pills', next_due_at: '2099-03-01T00:00:00.000Z', is_due: false }
    const qc = makeQc({
      [JSON.stringify(['dashboard'])]: { due: [], upcoming: [optimistic] },
      [JSON.stringify(['routine', 5])]: optimistic,
    })
    applyRollback(qc, 'logRoutine', { routineId: 5, from: 'due', previous })
    const dash = qc.getQueryData(['dashboard'])
    expect(dash.upcoming).toEqual([])
    expect(dash.due).toEqual([{ ...optimistic, ...previous, is_due: true, is_overdue: true }])
    expect(qc.getQueryData(['routine', 5])).toMatchObject({ ...previous, is_due: true })
  })

  it('logRoutine rollback from upcoming no-ops when the routine is no longer listed', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const original = { due: [], upcoming: [{ id: 7 }] }
    const qc = makeQc({ [JSON.stringify(['dashboard'])]: original })
    applyRollback(qc, 'logRoutine', { routineId: 5, from: 'upcoming', previous: { next_due_at: null } })
    expect(qc.getQueryData(['dashboard'])).toBe(original)
    expect(qc.getQueryData(['routine', 5])).toBeUndefined()
  })

  it('logRoutine queues from and previous in the rollback args when offline', async () => {
    server.use(mockNetworkError('post', '/routines/5/log/'))
    const { result, qc } = renderMut(() => useLogRoutine())
    qc.setQueryData(['dashboard'], { due: [], upcoming: [{ id: 5, name: 'Pills', interval_hours: 24 }] })
    const previous = { next_due_at: '2099-01-01T00:00:00.000Z', last_entry_at: null, hours_until_due: 5 }
    await act(async () => {
      await result.current.mutateAsync({ routineId: 5, from: 'upcoming', previous })
    })
    const { list } = await import('../../offline/queue')
    const [entry] = await list()
    expect(entry.rollbackArgs).toEqual({ routineId: 5, from: 'upcoming', previous })
  })

  it('logRoutine optimistic returns prev unchanged when dashboard is missing', async () => {
    server.use(mockNetworkError('post', '/routines/5/log/'))
    const { result, qc } = renderMut(() => useLogRoutine())
    // No dashboard cache pre-seeded — optimistic must early-return prev.
    await act(async () => {
      try {
        await result.current.mutateAsync({ routineId: 5 })
      } catch {
        // expected — network error
      }
    })
    expect(qc.getQueryData(['dashboard'])).toBeUndefined()
  })

  it('logRoutine optimistic sorts entries without next_due_at first', async () => {
    server.use(mockNetworkError('post', '/routines/5/log/'))
    const { result, qc } = renderMut(() => useLogRoutine())
    // Two entries without next_due_at, so the comparator meets a missing
    // date on either side.
    qc.setQueryData(['dashboard'], {
      due: [{ id: 5, name: 'Pills', interval_hours: 12 }],
      upcoming: [
        { id: 7, name: 'Yoga' },
        { id: 8, name: 'Water' },
      ],
    })
    await act(async () => {
      try {
        await result.current.mutateAsync({ routineId: 5 })
      } catch {
        // queued offline
      }
    })
    const dash = qc.getQueryData(['dashboard'])
    expect(dash.upcoming.map((r) => r.id)).toEqual([7, 8, 5])
  })

  it('logRoutine optimistic leaves a dashboard without lists unchanged', async () => {
    server.use(mockNetworkError('post', '/routines/5/log/'))
    const { result, qc } = renderMut(() => useLogRoutine())
    const empty = {}
    qc.setQueryData(['dashboard'], empty)
    await act(async () => {
      await result.current.mutateAsync({ routineId: 5 })
    })
    expect(qc.getQueryData(['dashboard'])).toBe(empty)
  })

  it('logRoutine rollback from upcoming no-ops when the dashboard cache is empty', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc()
    applyRollback(qc, 'logRoutine', { routineId: 5, from: 'upcoming', previous: { next_due_at: null } })
    expect(qc.getQueryData(['dashboard'])).toBeUndefined()
  })

  it('deleteRoutine rollback falls back to invalidate when detail cache is missing', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['routines'])]: [],
      [JSON.stringify(['dashboard'])]: { due: [], upcoming: [] },
    })
    applyRollback(qc, 'deleteRoutine', { routineId: 5 })
    expect(qc.getQueryState(['routines']).isInvalidated).toBe(true)
    expect(qc.getQueryState(['dashboard']).isInvalidated).toBe(true)
  })

  it('deleteRoutine rollback re-inserts into routines + dashboard from detail', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['routine', 5])]: { id: 5, name: 'Pills', is_due: true },
      [JSON.stringify(['routines'])]: [],
      [JSON.stringify(['dashboard'])]: { due: [], upcoming: [] },
    })
    applyRollback(qc, 'deleteRoutine', { routineId: 5 })
    expect(qc.getQueryData(['routines']).map((r) => r.id)).toEqual([5])
    expect(qc.getQueryData(['dashboard']).due.map((r) => r.id)).toEqual([5])
  })

  it('deleteRoutine rollback no-ops when caches are non-array / missing', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    // Detail present so we don't hit the invalidate fallback.
    const qc = makeQc({
      [JSON.stringify(['routine', 5])]: { id: 5, name: 'Pills', is_due: false },
    })
    applyRollback(qc, 'deleteRoutine', { routineId: 5 })
    // Routines + dashboard untouched (not arrays / not seeded).
    expect(qc.getQueryData(['routines'])).toBeUndefined()
    expect(qc.getQueryData(['dashboard'])).toBeUndefined()
  })

  it('deleteRoutine rollback skips re-insert when routine already present', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['routine', 5])]: { id: 5, name: 'Pills', is_due: true },
      [JSON.stringify(['routines'])]: [{ id: 5, name: 'Pills' }],
      [JSON.stringify(['dashboard'])]: { due: [{ id: 5 }], upcoming: [] },
    })
    applyRollback(qc, 'deleteRoutine', { routineId: 5 })
    expect(qc.getQueryData(['routines'])).toHaveLength(1)
    expect(qc.getQueryData(['dashboard']).due).toHaveLength(1)
  })

  it('consumeStock rollback no-ops when the stock cache is missing', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc()
    applyRollback(qc, 'consumeStock', { stockId: 5, quantity: 1, lotSelections: [] })
    expect(qc.getQueryData(['stock', 5])).toBeUndefined()
  })

  it('consumeStock rollback re-inserts a deleted lot stub', async () => {
    // Lot 100 was filtered out by the optimistic when its quantity hit 0.
    // The rollback must put it back as a minimal stub so the UI shows it
    // again until the next refetch repaints the canonical fields.
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['stock', 5])]: {
        id: 5,
        quantity: 0,
        lots: [], // lot 100 was filtered out by the optimistic
      },
    })
    applyRollback(qc, 'consumeStock', {
      stockId: 5,
      quantity: 3,
      lotSelections: [{ lot_id: 100, quantity: 3 }],
    })
    const stock = qc.getQueryData(['stock', 5])
    expect(stock.quantity).toBe(3)
    expect(stock.lots).toEqual([{ id: 100, quantity: 3 }])
  })

  it('consumeStock rollback in FEFO mode (no lotSelections) only restores total quantity', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['stock', 5])]: {
        id: 5,
        quantity: 7,
        lots: [{ id: 1, quantity: 4 }],
      },
    })
    // FEFO mode: lotSelections empty → rollback bumps total quantity but
    // can't pinpoint which lots to credit. Lots stay as-is.
    applyRollback(qc, 'consumeStock', { stockId: 5, quantity: 3, lotSelections: [] })
    const stock = qc.getQueryData(['stock', 5])
    expect(stock.quantity).toBe(10)
    expect(stock.lots).toEqual([{ id: 1, quantity: 4 }])
  })

  it('consumeStock rollback skips lots whose selection has zero quantity', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['stock', 5])]: {
        id: 5,
        quantity: 2,
        lots: [{ id: 1, quantity: 2 }],
      },
    })
    // Selection with qty 0 must NOT alter lot 1 (early return inside the
    // map callback). Total quantity bumps by 0 too.
    applyRollback(qc, 'consumeStock', {
      stockId: 5,
      quantity: 0,
      lotSelections: [{ lot_id: 1, quantity: 0 }],
    })
    const stock = qc.getQueryData(['stock', 5])
    expect(stock.lots).toEqual([{ id: 1, quantity: 2 }])
    expect(stock.quantity).toBe(2)
  })

  it('consumeStock rollback credits only the selected lot and leaves the others alone', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['stock', 5])]: {
        id: 5,
        quantity: 4,
        lots: [
          { id: 1, quantity: 1 },
          { id: 2, quantity: 3 },
        ],
      },
    })
    applyRollback(qc, 'consumeStock', { stockId: 5, quantity: 2, lotSelections: [{ lot_id: 1, quantity: 2 }] })
    expect(qc.getQueryData(['stock', 5]).lots).toEqual([
      { id: 1, quantity: 3 },
      { id: 2, quantity: 3 },
    ])
  })

  it('consumeStock rollback copes with a cached stock that has no lots nor quantity', async () => {
    // A list row from an older payload: no `lots` array, no `quantity`.
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({ [JSON.stringify(['stock', 5])]: { id: 5, name: 'Bare' } })
    applyRollback(qc, 'consumeStock', { stockId: 5, quantity: 2, lotSelections: [{ lot_id: 1, quantity: 2 }] })
    expect(qc.getQueryData(['stock', 5])).toEqual({ id: 5, name: 'Bare', quantity: 2, lots: undefined })
  })

  it('consumeStock rollback also patches the list cache (["stock"])', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['stock'])]: [
        { id: 5, quantity: 0, lots: [] },
        { id: 9, quantity: 5, lots: [] }, // unrelated, must stay untouched
      ],
    })
    applyRollback(qc, 'consumeStock', {
      stockId: 5,
      quantity: 1,
      lotSelections: [{ lot_id: 1, quantity: 1 }],
    })
    const list = qc.getQueryData(['stock'])
    expect(list[0]).toMatchObject({ id: 5, quantity: 1 })
    expect(list[1]).toEqual({ id: 9, quantity: 5, lots: [] })
  })

  it('consumeStock rollback no-ops on the list when prev is not an array', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = makeQc({
      [JSON.stringify(['stock'])]: { not: 'an array' },
    })
    applyRollback(qc, 'consumeStock', {
      stockId: 5,
      quantity: 1,
      lotSelections: [],
    })
    expect(qc.getQueryData(['stock'])).toEqual({ not: 'an array' })
  })
})

// ── useRoutine: seeded from list caches (T179) ───────────────────────────────

function renderWithSeededQuery(hookFn, seedFn) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (typeof seedFn === 'function') seedFn(qc)
  const wrapper = ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  const view = renderHook(hookFn, { wrapper })
  return { ...view, qc }
}

describe('useRoutine — initialData from list caches', () => {
  it('renders immediately with data when the routine is in the dashboard cache', async () => {
    server.use(http.get(`${BASE}/routines/7/`, () => HttpResponse.json({ id: 7, name: 'Take vitamins (fresh)' })))
    const { result } = renderWithSeededQuery(
      () => useRoutine(7),
      (qc) =>
        qc.setQueryData(['dashboard'], {
          due: [{ id: 7, name: 'Take vitamins', interval_hours: 24 }],
          upcoming: [],
        }),
    )
    // Frame 1: seed visible, no loading state.
    expect(result.current.data?.name).toBe('Take vitamins')
    expect(result.current.isLoading).toBe(false)
    // Background refetch eventually replaces with the fresh server value.
    await waitFor(() => expect(result.current.data?.name).toBe('Take vitamins (fresh)'))
  })

  it("falls back to the ['routines'] list cache when dashboard does not have the id", async () => {
    server.use(http.get(`${BASE}/routines/9/`, () => HttpResponse.json({ id: 9, name: 'From list' })))
    const { result } = renderWithSeededQuery(
      () => useRoutine(9),
      (qc) => qc.setQueryData(['routines'], [{ id: 9, name: 'From list', interval_hours: 12 }]),
    )
    expect(result.current.data?.name).toBe('From list')
  })

  it('starts pending and loads from the network when no list cache contains the id', async () => {
    server.use(http.get(`${BASE}/routines/99/`, () => HttpResponse.json({ id: 99, name: 'Cold' })))
    const { result } = renderWithSeededQuery(() => useRoutine(99))
    expect(result.current.data).toBeUndefined()
    expect(result.current.isLoading).toBe(true)
    await waitFor(() => expect(result.current.data).toEqual({ id: 99, name: 'Cold' }))
  })

  it('keeps the seed when the network request fails (offline simulation)', async () => {
    // Network failure mimics offline: the queryFn rejects, but TanStack
    // Query keeps the data field at the seed value because initialData
    // already populated it before the fetch started.
    server.use(http.get(`${BASE}/routines/11/`, () => HttpResponse.error()))
    const { result } = renderWithSeededQuery(
      () => useRoutine(11),
      (qc) =>
        qc.setQueryData(['dashboard'], {
          due: [{ id: 11, name: 'Cached' }],
          upcoming: [],
        }),
    )
    expect(result.current.data?.name).toBe('Cached')
    await waitFor(() => expect(result.current.isFetching).toBe(false))
    expect(result.current.data?.name).toBe('Cached')
  })
})

// #241 and #242: a log queued offline reaches the routine list (the Routines tab badge reads it) and
// predicts the interval of the routine's phase.
describe('useLogRoutine offline: the routine list and the phases', () => {
  const PHASES = [{ count: 2, interval_hours: 100 }, { interval_hours: 300 }]
  const hoursAhead = (iso) => Math.round((new Date(iso).getTime() - Date.now()) / 3600_000)

  beforeEach(async () => {
    await clear()
    server.use(mockNetworkError('post', '/routines/5/log/'))
  })

  afterEach(async () => {
    await clear()
  })

  it('patches the routine in the routine list, with one more entry', async () => {
    const { result, qc } = renderMut(() => useLogRoutine())
    qc.setQueryData(
      ['routines'],
      [
        { id: 5, name: 'Pills', interval_hours: 24, next_due_at: null, is_due: true, entry_count: 0 },
        { id: 6, name: 'Yoga', interval_hours: 24, next_due_at: '2099-01-01T00:00:00Z', entry_count: 4 },
      ],
    )

    await act(async () => {
      await result.current.mutateAsync({ routineId: 5, routineName: 'Pills' })
    })

    const [pills, yoga] = qc.getQueryData(['routines'])
    expect(pills).toMatchObject({ is_due: false, entry_count: 1 })
    expect(hoursAhead(pills.next_due_at)).toBe(24)
    expect(yoga).toEqual({
      id: 6,
      name: 'Yoga',
      interval_hours: 24,
      next_due_at: '2099-01-01T00:00:00Z',
      entry_count: 4,
    })
  })

  it('two logs in a row cross into the next phase', async () => {
    const { result, qc } = renderMut(() => useLogRoutine())
    const routine = { id: 5, name: 'Sensor', interval_hours: 24, interval_phases: PHASES, entry_count: 0 }
    qc.setQueryData(['dashboard'], { due: [routine], upcoming: [] })
    qc.setQueryData(['routine', 5], routine)
    qc.setQueryData(['routines'], [routine])

    await act(async () => {
      await result.current.mutateAsync({ routineId: 5, routineName: 'Sensor' })
    })
    // The first entry falls in the first phase (100 h)...
    expect(hoursAhead(qc.getQueryData(['dashboard']).upcoming[0].next_due_at)).toBe(100)
    await act(async () => {
      await result.current.mutateAsync({ routineId: 5, routineName: 'Sensor' })
    })
    // ...the second ends it: the next interval is the last phase's, in every cache.
    expect(hoursAhead(qc.getQueryData(['dashboard']).upcoming[0].next_due_at)).toBe(300)
    expect(qc.getQueryData(['routine', 5])).toMatchObject({ entry_count: 2, hours_until_due: 300 })
    expect(qc.getQueryData(['routines'])[0]).toMatchObject({ entry_count: 2, hours_until_due: 300 })
  })
})

describe('logRoutine rollback: the routine list', () => {
  beforeEach(async () => {
    await import('../mutations/useLogRoutine')
  })

  const previous = {
    next_due_at: '2026-01-01T00:00:00.000Z',
    last_entry_at: '2025-12-31T00:00:00.000Z',
    hours_until_due: -3,
    entry_count: 3,
  }
  const optimistic = { id: 5, name: 'Pills', next_due_at: '2099-03-01T00:00:00.000Z', is_due: false, entry_count: 4 }
  const other = { id: 6, name: 'Yoga' }

  it.each([
    ['due', { ...optimistic, ...previous, is_due: true, is_overdue: true }],
    ['upcoming', { ...optimistic, ...previous }],
  ])('a discarded log from %s restores it', async (from, restored) => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = new QueryClient()
    qc.setQueryData(['dashboard'], { due: [], upcoming: [optimistic] })
    qc.setQueryData(['routines'], [optimistic, other])

    applyRollback(qc, 'logRoutine', { routineId: 5, from, previous })

    expect(qc.getQueryData(['routines'])).toEqual([restored, other])
  })

  it('leaves a missing routine list alone', async () => {
    const { applyRollback } = await import('../../offline/rollbacks')
    const qc = new QueryClient()
    applyRollback(qc, 'logRoutine', { routineId: 5, from: 'due', previous })
    expect(qc.getQueryData(['routines'])).toBeUndefined()
  })
})
