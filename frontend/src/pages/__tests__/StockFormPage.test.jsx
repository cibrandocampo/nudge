import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '../../test/mocks/server'
import { mockFinePointer, renderWithProviders } from '../../test/helpers'
import StockFormPage from '../StockFormPage'

const reachableRef = { current: true }
vi.mock('../../hooks/useServerReachable', () => ({
  useServerReachable: () => reachableRef.current,
}))

// Off by default (as jsdom would be): create goes straight from step ① to the form.
const scannerRef = { current: false }
vi.mock('../../hooks/useScannerAvailable', () => ({
  useScannerAvailable: () => scannerRef.current,
}))

// The camera is out of reach in jsdom: the stub "reads" whatever the test set.
const scanRef = { current: { text: '', format: '' } }
vi.mock('../../components/BarcodeScannerModal', () => ({
  default: ({ onDecoded, onClose, onManual, notice, mode }) => (
    <div role="dialog" aria-label="Scanner" data-mode={mode}>
      {notice && <p>{notice}</p>}
      <button
        type="button"
        onClick={() => {
          if (onDecoded(scanRef.current.text, scanRef.current.format) !== false) onClose()
        }}
      >
        Fake read
      </button>
      <button type="button" onClick={onManual}>
        Fake manual
      </button>
      <button type="button" onClick={onClose}>
        Fake close
      </button>
    </div>
  ),
}))

const BASE = 'http://localhost/api'

// Create opens on step ① (medical or other); every create test goes through it.
// Medical: the full form, so assertions about the GTIN and CN keep holding.
function chooseCategory(category = 'medical') {
  fireEvent.click(screen.getByTestId(`stock-category-${category}`))
}

function renderCreate(category = 'medical') {
  const rendered = renderWithProviders(
    <Routes>
      <Route path="/inventory/new" element={<StockFormPage />} />
      <Route path="/inventory/:id" element={<div>Detail stub</div>} />
    </Routes>,
    { initialEntries: ['/inventory/new'] },
  )
  chooseCategory(category)
  return rendered
}

function renderEdit() {
  return renderWithProviders(
    <Routes>
      <Route path="/inventory/:id/edit" element={<StockFormPage />} />
      <Route path="/inventory/:id" element={<div>Detail stub</div>} />
    </Routes>,
    { initialEntries: ['/inventory/1/edit'] },
  )
}

const mockGroups = (groups = []) => server.use(http.get(`${BASE}/stock-groups/`, () => HttpResponse.json(groups)))
const mockContacts = (contacts = []) =>
  server.use(http.get(`${BASE}/auth/contacts/`, () => HttpResponse.json(contacts)))
const mockStock = (stock) => server.use(http.get(`${BASE}/stock/${stock.id}/`, () => HttpResponse.json(stock)))

beforeEach(() => {
  reachableRef.current = true
  scannerRef.current = false
})

describe('StockFormPage — create', () => {
  it('focuses the name after submitting it empty', async () => {
    mockGroups([])
    mockContacts()
    const { user } = renderCreate()
    await user.click(await screen.findByRole('button', { name: 'Create' }))

    expect(screen.getByPlaceholderText(/ibuprofen/i)).toHaveFocus()
    expect(screen.getByPlaceholderText(/ibuprofen/i)).toHaveAttribute('aria-invalid', 'true')
  })

  it('does not focus the name by itself on a touch screen', async () => {
    mockGroups([])
    mockContacts()
    renderCreate()
    expect(await screen.findByPlaceholderText(/ibuprofen/i)).not.toHaveFocus()
  })

  it('focuses the name on arrival with a mouse', async () => {
    mockFinePointer()
    mockGroups([])
    mockContacts()
    renderCreate()
    expect(await screen.findByPlaceholderText(/ibuprofen/i)).toHaveFocus()
  })

  it('puts Cancel before the primary action', async () => {
    mockGroups([])
    mockContacts()
    renderCreate()
    const cancel = await screen.findByRole('button', { name: 'Cancel' })
    const create = screen.getByRole('button', { name: 'Create' })

    expect(cancel.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('names the category chips by their visible label', async () => {
    mockGroups([{ id: 5, name: 'Supplements', display_order: 0 }])
    mockContacts()
    renderCreate()
    expect(await screen.findByRole('group', { name: 'Category' })).toBeInTheDocument()
  })

  it('creates a stock with name only (no batches, no share)', async () => {
    let stockBody = null
    let lotCalls = 0
    server.use(
      http.post(`${BASE}/stock/`, async ({ request }) => {
        stockBody = await request.json()
        return HttpResponse.json(
          { id: 42, name: stockBody.name, group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' },
          { status: 201 },
        )
      }),
      http.post(`${BASE}/stock/42/lots/`, () => ((lotCalls += 1), HttpResponse.json({}, { status: 201 }))),
    )
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Paracetamol')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(screen.getByText('Detail stub')).toBeInTheDocument())
    // Product identity travels with every create; blank is the "not known yet"
    // state the serializer expects.
    expect(stockBody).toEqual({
      name: 'Paracetamol',
      category: 'medical',
      my_groups: [],
      gtin: '',
      national_code: '',
      default_lot_quantity: null,
      // Counted in units unless chosen otherwise; no period after opening.
      kind: 'units',
      use_within_days: null,
      use_within_set: false,
    })
    expect(lotCalls).toBe(0)
  })

  it('creates a stock with N batches, firing one POST per batch', async () => {
    const lotBodies = []
    server.use(
      http.post(`${BASE}/stock/`, () =>
        HttpResponse.json(
          { id: 7, name: 'Ibuprofen', group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' },
          { status: 201 },
        ),
      ),
      http.post(`${BASE}/stock/7/lots/`, async ({ request }) => {
        const body = await request.json()
        lotBodies.push(body)
        return HttpResponse.json({ id: 100 + lotBodies.length, ...body }, { status: 201 })
      }),
      http.get(`${BASE}/stock/7/`, () =>
        HttpResponse.json({ id: 7, name: 'Ibuprofen', lots: [], quantity: 0, updated_at: '2026-04-22T10:00:00Z' }),
      ),
    )
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Ibuprofen')
    // Add three batches.
    const addBatchBtn = screen.getByRole('button', { name: 'Add batch' })
    await user.click(addBatchBtn)
    await user.click(addBatchBtn)
    await user.click(addBatchBtn)
    const qtyInputs = screen.getAllByLabelText(/Batch \d+ quantity/)
    expect(qtyInputs).toHaveLength(3)
    await user.type(qtyInputs[0], '10')
    await user.type(qtyInputs[1], '5')
    await user.type(qtyInputs[2], '20')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(screen.getByText('Detail stub')).toBeInTheDocument())
    expect(lotBodies).toHaveLength(3)
    expect(lotBodies.map((b) => b.quantity)).toEqual([10, 5, 20])
  })

  it('allows removing a batch row before submit', async () => {
    const lotBodies = []
    server.use(
      http.post(`${BASE}/stock/`, () =>
        HttpResponse.json(
          { id: 8, name: 'X', group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' },
          { status: 201 },
        ),
      ),
      http.post(`${BASE}/stock/8/lots/`, async ({ request }) => {
        const body = await request.json()
        lotBodies.push(body)
        return HttpResponse.json({ id: 1, ...body }, { status: 201 })
      }),
    )
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'X')
    const addBatchBtn = screen.getByRole('button', { name: 'Add batch' })
    await user.click(addBatchBtn)
    await user.click(addBatchBtn)
    const qtyInputs = screen.getAllByLabelText(/Batch \d+ quantity/)
    await user.type(qtyInputs[0], '3')
    await user.type(qtyInputs[1], '9')
    // Remove the first row.
    await user.click(screen.getByRole('button', { name: /Remove batch 1/ }))
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(lotBodies).toHaveLength(1))
    expect(lotBodies[0].quantity).toBe(9)
  })

  it('blocks create when any batch has an invalid quantity', async () => {
    let stockCalls = 0
    server.use(http.post(`${BASE}/stock/`, () => ((stockCalls += 1), HttpResponse.json({ id: 1 }, { status: 201 }))))
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Bad')
    await user.click(screen.getByRole('button', { name: 'Add batch' }))
    await user.click(screen.getByRole('button', { name: 'Add batch' }))
    const qtyInputs = screen.getAllByLabelText(/Batch \d+ quantity/)
    await user.type(qtyInputs[0], '5')
    // Second batch left empty → invalid.
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/positive quantity/i)).toBeInTheDocument()
    expect(stockCalls).toBe(0)
  })

  it('opens the ShareModal and syncs selected contacts into sharedWith', async () => {
    let sharedBody = null
    server.use(
      http.post(`${BASE}/stock/`, () =>
        HttpResponse.json(
          { id: 9, name: 'Water filters', group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' },
          { status: 201 },
        ),
      ),
      http.patch(`${BASE}/stock/9/`, async ({ request }) => {
        sharedBody = await request.json()
        return HttpResponse.json({ id: 9, name: 'Water filters', group: null, shared_with: sharedBody.shared_with })
      }),
    )
    mockGroups()
    mockContacts([
      { id: 2, username: 'alice', email: 'alice@example.com', first_name: 'Alice' },
      { id: 3, username: 'bob', email: 'bob@example.com', first_name: 'Bob' },
    ])

    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Water filters')
    await user.click(screen.getByRole('button', { name: /Share with/ }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByText('Alice'))
    // Close the modal (click overlay).
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    // Chip for alice appears (editable chip uses displayLabel → first_name).
    expect(screen.getByText('Alice')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(sharedBody).toEqual({ shared_with: [2] }))
  })

  it('removes a selected contact via the chip × button without reopening the modal', async () => {
    mockGroups()
    mockContacts([
      { id: 2, username: 'alice', email: 'alice@example.com', first_name: 'Alice' },
      { id: 3, username: 'bob', email: 'bob@example.com', first_name: 'Bob' },
    ])

    const { user } = renderCreate()
    await user.click(screen.getByRole('button', { name: /Share with/ }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByText('Alice'))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    // Chip visible. Click its × to remove.
    await user.click(screen.getByRole('button', { name: /Unshare with Alice/ }))
    expect(screen.queryByText('alice')).not.toBeInTheDocument()
  })
})

describe('StockFormPage — create error paths', () => {
  it('surfaces a generic error when the stock create responds without an id', async () => {
    server.use(http.post(`${BASE}/stock/`, () => HttpResponse.json({}, { status: 201 })))
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'NoId')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    // Announced, not only shown (#167).
    expect(await screen.findByRole('alert')).toHaveTextContent(/something went wrong/i)
    // Still on the form (no navigation) because we never got a valid id back.
    expect(screen.queryByText('Detail stub')).not.toBeInTheDocument()
  })

  it('shows a partial-failure toast when some batch POSTs reject', async () => {
    let lotCalls = 0
    server.use(
      http.post(`${BASE}/stock/`, () =>
        HttpResponse.json(
          { id: 12, name: 'Partial', group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' },
          { status: 201 },
        ),
      ),
      http.post(`${BASE}/stock/12/lots/`, () => {
        lotCalls += 1
        // The server gone meanwhile: creating a lot is online-only (#258).
        if (lotCalls === 1) return HttpResponse.error()
        return HttpResponse.json({ id: 100 + lotCalls }, { status: 201 })
      }),
      http.get(`${BASE}/stock/12/`, () =>
        HttpResponse.json({ id: 12, name: 'Partial', lots: [], quantity: 0, updated_at: '2026-04-22T10:00:00Z' }),
      ),
    )
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Partial')
    const addBatchBtn = screen.getByRole('button', { name: 'Add batch' })
    await user.click(addBatchBtn)
    await user.click(addBatchBtn)
    const qtyInputs = screen.getAllByLabelText(/Batch \d+ quantity/)
    await user.type(qtyInputs[0], '3')
    await user.type(qtyInputs[1], '7')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    // The toast gives the real reason. Still navigates (stock exists).
    expect(
      await screen.findByText('Product created, but 1 batch(es) could not be added: Action not available offline'),
    ).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Detail stub')).toBeInTheDocument())
  })

  it('says so and still navigates after a failing shared_with PATCH', async () => {
    let patchCalls = 0
    server.use(
      http.post(`${BASE}/stock/`, () =>
        HttpResponse.json(
          { id: 21, name: 'Share', group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' },
          { status: 201 },
        ),
      ),
      http.patch(`${BASE}/stock/21/`, () => {
        patchCalls += 1
        return new HttpResponse(null, { status: 500 })
      }),
    )
    mockGroups()
    mockContacts([{ id: 2, first_name: 'Alice', email: 'alice@example.com' }])

    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Share')
    await user.click(screen.getByRole('button', { name: /Share with/ }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByText('Alice'))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(screen.getByText('Detail stub')).toBeInTheDocument())
    expect(patchCalls).toBe(1)
    expect(screen.getByText(/^Product created, but it could not be shared: /)).toBeInTheDocument()
  })
})

describe('StockFormPage — batch uid fallback', () => {
  // `newBatchUid` falls back to a counter+timestamp when `crypto.randomUUID`
  // is unavailable. Production hits this path on plain-HTTP LAN deploys and
  // on `host.docker.internal` in e2e, where secure-context crypto is off.
  let originalRandomUUID
  beforeEach(() => {
    originalRandomUUID = globalThis.crypto?.randomUUID
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      writable: true,
      value: undefined,
    })
  })
  afterEach(() => {
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      writable: true,
      value: originalRandomUUID,
    })
  })

  it('still generates distinct batch row keys when crypto.randomUUID is unavailable', async () => {
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    const addBatchBtn = screen.getByRole('button', { name: 'Add batch' })
    // Two batches → two invocations of the fallback uid generator. If it
    // returned the same value React would warn about duplicate keys and the
    // second <input> would share state with the first.
    await user.click(addBatchBtn)
    await user.click(addBatchBtn)
    const qtyInputs = screen.getAllByLabelText(/Batch \d+ quantity/)
    expect(qtyInputs).toHaveLength(2)
    await user.type(qtyInputs[0], '1')
    await user.type(qtyInputs[1], '2')
    expect(qtyInputs[0]).toHaveValue(1)
    expect(qtyInputs[1]).toHaveValue(2)
  })
})

describe('StockFormPage — product identity', () => {
  // Real GTIN-14 from a scanned pack. The leading zero is the whole point.
  const GTIN = '05705244020856'

  const mockCreate = (onBody) =>
    server.use(
      http.post(`${BASE}/stock/`, async ({ request }) => {
        onBody(await request.json())
        return HttpResponse.json(
          { id: 42, name: 'X', group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' },
          { status: 201 },
        )
      }),
      http.post(`${BASE}/stock/42/lots/`, () => HttpResponse.json({}, { status: 201 })),
      http.get(`${BASE}/stock/42/`, () =>
        HttpResponse.json({ id: 42, name: 'X', lots: [], quantity: 0, updated_at: '2026-04-22T10:00:00Z' }),
      ),
    )

  const fillName = async (user, name = 'Metformin') => {
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), name)
  }

  it('sends both fields when the user fills them', async () => {
    let body = null
    mockCreate((b) => (body = b))
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await fillName(user)
    await user.type(screen.getByPlaceholderText('14 digits from the barcode'), GTIN)
    await user.type(screen.getByRole('spinbutton', { name: /Default quantity per lot/i }), '5')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(body).not.toBeNull())
    expect(body.gtin).toBe(GTIN)
    expect(body.default_lot_quantity).toBe(5)
  })

  it('keeps the GTIN a string so its leading zero survives', async () => {
    let body = null
    mockCreate((b) => (body = b))
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await fillName(user)
    await user.type(screen.getByPlaceholderText('14 digits from the barcode'), GTIN)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(body).not.toBeNull())
    expect(typeof body.gtin).toBe('string')
    expect(body.gtin).toBe(GTIN)
  })

  it('blocks submit on an invalid check digit', async () => {
    let called = false
    mockCreate(() => (called = true))
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await fillName(user)
    // Last digit altered, so the mod-10 check fails.
    await user.type(screen.getByPlaceholderText('14 digits from the barcode'), '05705244020857')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/not a valid GTIN/i)).toBeInTheDocument()
    expect(called).toBe(false)
  })

  it('blocks submit on a default quantity of 0', async () => {
    let called = false
    mockCreate(() => (called = true))
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await fillName(user)
    await user.type(screen.getByRole('spinbutton', { name: /Default quantity per lot/i }), '0')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/at least 1/i)).toBeInTheDocument()
    expect(called).toBe(false)
  })

  it('adopts the first batch quantity when the default was left blank', async () => {
    let body = null
    mockCreate((b) => (body = b))
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await fillName(user)
    await user.click(screen.getByRole('button', { name: 'Add batch' }))
    await user.type(screen.getByRole('spinbutton', { name: /Batch 1 quantity/i }), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(body).not.toBeNull())
    expect(body.default_lot_quantity).toBe(10)
  })

  it('keeps the typed default and never prompts, even when a batch disagrees', async () => {
    // Product creation is exempt from the confirmation modal: both numbers were
    // typed on this screen seconds apart, so there is no stored value to defend.
    let body = null
    mockCreate((b) => (body = b))
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await fillName(user)
    await user.type(screen.getByRole('spinbutton', { name: /Default quantity per lot/i }), '5')
    await user.click(screen.getByRole('button', { name: 'Add batch' }))
    const batchQty = screen.getByRole('spinbutton', { name: /Batch 1 quantity/i })
    await user.clear(batchQty)
    await user.type(batchQty, '3')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(body).not.toBeNull())
    expect(body.default_lot_quantity).toBe(5)
    expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument()
  })

  it('starts a new batch row at the typed default quantity', async () => {
    mockGroups()
    mockContacts()

    const { user } = renderCreate()
    await user.type(screen.getByRole('spinbutton', { name: /Default quantity per lot/i }), '5')
    await user.click(screen.getByRole('button', { name: 'Add batch' }))

    expect(screen.getByRole('spinbutton', { name: /Batch 1 quantity/i })).toHaveValue(5)
  })

  it('prefills both fields when editing a stock that already has them', async () => {
    mockStock({
      id: 1,
      name: 'Metformin',
      group: null,
      shared_with: [],
      gtin: GTIN,
      default_lot_quantity: 5,
      updated_at: '2026-04-22T10:00:00Z',
    })
    mockGroups()
    mockContacts()

    renderEdit()

    expect(await screen.findByDisplayValue(GTIN)).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: /Default quantity per lot/i })).toHaveValue(5)
  })

  it('hides both fields from a guest, who cannot write them', async () => {
    // The API restricts every stock write to its owner (T029), so offering the
    // inputs would promise something the save cannot deliver.
    mockStock({
      id: 1,
      name: 'Shared item',
      group: null,
      shared_with: [],
      is_owner: false,
      gtin: GTIN,
      default_lot_quantity: 5,
      updated_at: '2026-04-22T10:00:00Z',
    })
    mockGroups()
    mockContacts()

    renderEdit()

    await screen.findByDisplayValue('Shared item')
    expect(screen.queryByPlaceholderText('14 digits from the barcode')).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton', { name: /Default quantity per lot/i })).not.toBeInTheDocument()
  })
})

describe('StockFormPage — edit', () => {
  it('prefills the form and PATCHes on submit without showing the batches section', async () => {
    mockStock({
      id: 1,
      name: 'Vitamin D',
      group: 5,
      shared_with: [],
      updated_at: '2026-04-22T10:00:00Z',
    })
    mockGroups([{ id: 5, name: 'Supplements', display_order: 0 }])
    mockContacts()
    let patchBody = null
    server.use(
      http.patch(`${BASE}/stock/1/`, async ({ request }) => {
        patchBody = await request.json()
        return HttpResponse.json({ id: 1, ...patchBody })
      }),
    )

    const { user } = renderEdit()
    const nameInput = await screen.findByDisplayValue('Vitamin D')
    // Batches section is create-only.
    expect(screen.queryByRole('button', { name: 'Add batch' })).not.toBeInTheDocument()
    await user.clear(nameInput)
    await user.type(nameInput, 'Vitamin D3')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.getByText('Detail stub')).toBeInTheDocument())
    expect(patchBody).toEqual({
      name: 'Vitamin D3',
      shared_with: [],
      // No category in the mock and no code: read as another product.
      category: 'other',
      gtin: '',
      national_code: '',
      default_lot_quantity: null,
      kind: 'units',
    })
  })

  it('says someone else changed the product when the PATCH returns 412, and loads their version', async () => {
    const mine = { id: 1, name: 'Vitamin D', group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' }
    const theirs = { ...mine, name: 'X', updated_at: '2026-04-22T11:00:00Z' }
    let gets = 0
    server.use(
      http.get(`${BASE}/stock/1/`, () => {
        gets += 1
        return HttpResponse.json(gets === 1 ? mine : theirs)
      }),
    )
    mockGroups()
    mockContacts()
    server.use(
      http.patch(`${BASE}/stock/1/`, () => HttpResponse.json({ error: 'conflict', current: theirs }, { status: 412 })),
    )

    const { user } = renderEdit()
    const nameInput = await screen.findByDisplayValue('Vitamin D')
    await user.clear(nameInput)
    await user.type(nameInput, 'Vitamin D3')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(
      await screen.findByText('Someone else changed this meanwhile. The current version is loaded; try again.'),
    ).toBeInTheDocument()
    expect(await screen.findByDisplayValue('X')).toBeInTheDocument()
  })
})

describe('StockFormPage — edit as recipient (shared stock)', () => {
  const sharedStock = {
    id: 1,
    name: 'Brita filter',
    group: null,
    shared_with: [],
    is_owner: false,
    owner_display_name: 'alice',
    updated_at: '2026-04-22T10:00:00Z',
  }

  it('disables the name input, hides share, and exposes the category picker', async () => {
    mockStock(sharedStock)
    mockGroups([{ id: 7, name: 'Household', display_order: 0 }])
    mockContacts()

    renderEdit()
    const nameInput = await screen.findByDisplayValue('Brita filter')
    expect(nameInput).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Household', pressed: false })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /share with/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add batch' })).not.toBeInTheDocument()
  })

  it('saves through my-groups instead of the generic update', async () => {
    mockStock({ ...sharedStock, my_groups: [] })
    mockGroups([{ id: 7, name: 'Household', display_order: 0 }])
    mockContacts()
    let body = null
    let genericPatchCalled = false
    server.use(
      http.put(`${BASE}/stock/1/my-groups/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ ...sharedStock, my_groups: body.groups })
      }),
      http.patch(`${BASE}/stock/1/`, () => {
        genericPatchCalled = true
        return HttpResponse.json({}, { status: 200 })
      }),
    )

    const { user } = renderEdit()
    await user.click(await screen.findByRole('button', { name: 'Household' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.getByText('Detail stub')).toBeInTheDocument())
    expect(body).toEqual({ groups: [7] })
    expect(genericPatchCalled).toBe(false)
  })
})

describe('StockFormPage — several categories', () => {
  const groups = [
    { id: 5, name: 'Supplements', display_order: 0 },
    { id: 6, name: 'Travel', display_order: 1 },
  ]
  const owned = { id: 1, name: 'Vitamin D', my_groups: [5], shared_with: [], updated_at: '2026-04-22T10:00:00Z' }

  const mockSave = () => {
    const calls = []
    server.use(
      http.patch(`${BASE}/stock/1/`, () => HttpResponse.json(owned)),
      http.put(`${BASE}/stock/1/my-groups/`, async ({ request }) => {
        const body = await request.json()
        calls.push(body.groups)
        return HttpResponse.json({ ...owned, my_groups: body.groups })
      }),
    )
    return calls
  }

  it('marks the categories the product already has', async () => {
    mockStock(owned)
    mockGroups(groups)
    mockContacts()
    renderEdit()
    expect(await screen.findByRole('button', { name: 'Supplements', pressed: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Travel', pressed: false })).toBeInTheDocument()
  })

  it('adds a second category', async () => {
    mockStock(owned)
    mockGroups(groups)
    mockContacts()
    const calls = mockSave()
    const { user } = renderEdit()
    await user.click(await screen.findByRole('button', { name: 'Travel' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls).toEqual([[5, 6]]))
  })

  it('removes a category', async () => {
    mockStock(owned)
    mockGroups(groups)
    mockContacts()
    const calls = mockSave()
    const { user } = renderEdit()
    await user.click(await screen.findByRole('button', { name: 'Supplements', pressed: true }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls).toEqual([[]]))
  })

  it('does not call my-groups when they did not change', async () => {
    mockStock(owned)
    mockGroups(groups)
    mockContacts()
    const calls = mockSave()
    const { user } = renderEdit()
    await screen.findByRole('button', { name: 'Supplements', pressed: true })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByText('Detail stub')).toBeInTheDocument())
    expect(calls).toEqual([])
  })

  it('creates a product with the chosen categories', async () => {
    mockGroups(groups)
    mockContacts()
    let body = null
    server.use(
      http.post(`${BASE}/stock/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ ...owned, id: 42 }, { status: 201 })
      }),
    )
    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'New')
    await user.click(await screen.findByRole('button', { name: 'Supplements' }))
    await user.click(screen.getByRole('button', { name: 'Travel' }))
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(body?.my_groups).toEqual([5, 6]))
  })

  it('without categories it points to where they are created', async () => {
    mockGroups([])
    mockContacts()
    renderCreate()
    const link = await screen.findByRole('link', { name: 'Categories' })
    expect(link).toHaveAttribute('href', '/inventory/groups')
  })
})

describe('StockFormPage — guards', () => {
  it('refuses to save a stock with no name', async () => {
    mockGroups()
    mockContacts()
    const { user } = renderCreate()
    await user.click(await screen.findByRole('button', { name: 'Create' }))
    expect(await screen.findByText('Name is required.')).toBeInTheDocument()
  })

  it('blocks creating a stock while the server is unreachable', async () => {
    reachableRef.current = false
    try {
      mockGroups()
      mockContacts()
      renderCreate()
      // Creating needs the server: there is no id to hang an offline queue
      // entry off, so the form says so instead of silently failing later.
      expect(await screen.findByText('Requires connection')).toBeInTheDocument()
      const submit = screen.getByRole('button', { name: 'Create' })
      expect(submit).toBeDisabled()
      expect(submit).toHaveAttribute('title', 'Requires connection')
    } finally {
      reachableRef.current = true
    }
  })

  it('renders a shared stock whose payload omits shared_with entirely', async () => {
    // The recipient serializer does not send the field at all — reading it as
    // an array regardless would put `undefined` into the share list.
    mockStock({
      id: 1,
      name: 'Ownerless payload',
      group: null,
      is_owner: false,
      updated_at: '2026-04-22T10:00:00Z',
    })
    mockGroups()
    mockContacts()
    renderEdit()
    expect(await screen.findByDisplayValue('Ownerless payload')).toBeInTheDocument()
  })
})

// ── Serial per batch row, folded like the detail form (T053) ────────────────
// A product created from scanned boxes used to lose the one identifier that
// makes a box traceable: the rows carried no serial at all.

describe('StockFormPage — batch serials', () => {
  const createdStock = { id: 9, name: 'X', group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' }

  // Captures every lot POST body so a test can assert what reached the API.
  const captureLots = () => {
    const bodies = []
    server.use(
      http.post(`${BASE}/stock/`, () => HttpResponse.json(createdStock, { status: 201 })),
      http.post(`${BASE}/stock/9/lots/`, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ id: bodies.length }, { status: 201 })
      }),
    )
    return bodies
  }

  const addRows = async (user, n) => {
    const btn = screen.getByRole('button', { name: 'Add batch' })
    for (let i = 0; i < n; i += 1) await user.click(btn)
  }

  beforeEach(() => {
    mockGroups()
    mockContacts()
  })

  it('shows quantity and expiry only, until the fields are revealed', async () => {
    const { user } = renderCreate()
    await addRows(user, 1)

    expect(screen.getByLabelText(/Batch 1 quantity/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Batch 1 expiry/)).toBeInTheDocument()
    expect(screen.queryByLabelText(/Batch 1 lot number/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Batch 1 serial/)).not.toBeInTheDocument()
  })

  it('reveals both fields and drops the control', async () => {
    const { user } = renderCreate()
    await addRows(user, 1)

    await user.click(screen.getByTestId('more-fields'))

    expect(screen.getByLabelText(/Batch 1 lot number/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Batch 1 serial/)).toBeInTheDocument()
    expect(screen.queryByTestId('more-fields')).not.toBeInTheDocument()
  })

  // The decision this task had to make: one press opens the field on every row,
  // because registering six scanned boxes should not mean six presses.
  it('reveals the fields on every row at once, not row by row', async () => {
    const { user } = renderCreate()
    await addRows(user, 3)

    await user.click(screen.getByTestId('more-fields'))

    expect(screen.getAllByLabelText(/Batch \d+ serial/)).toHaveLength(3)
  })

  it('keeps the fields revealed for a row added afterwards', async () => {
    const { user } = renderCreate()
    await addRows(user, 1)
    await user.click(screen.getByTestId('more-fields'))

    await addRows(user, 1)

    expect(screen.getAllByLabelText(/Batch \d+ serial/)).toHaveLength(2)
  })

  it('sends each row its own serial', async () => {
    const bodies = captureLots()
    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Ibuprofen')
    await addRows(user, 2)
    await user.click(screen.getByTestId('more-fields'))

    const qty = screen.getAllByLabelText(/Batch \d+ quantity/)
    await user.type(qty[0], '1')
    await user.type(qty[1], '1')
    const serials = screen.getAllByLabelText(/Batch \d+ serial/)
    await user.type(serials[0], 'SN-ONE')
    await user.type(serials[1], 'SN-TWO')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(bodies).toHaveLength(2))
    expect(bodies.map((b) => b.serial_number).sort()).toEqual(['SN-ONE', 'SN-TWO'])
  })

  // The rows go out in parallel, so a shared serial would race into the unique
  // constraint and come back as a partial failure that names no row.
  it('refuses two rows sharing a serial, and creates nothing', async () => {
    const bodies = captureLots()
    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Ibuprofen')
    await addRows(user, 2)
    await user.click(screen.getByTestId('more-fields'))

    const qty = screen.getAllByLabelText(/Batch \d+ quantity/)
    await user.type(qty[0], '1')
    await user.type(qty[1], '1')
    const serials = screen.getAllByLabelText(/Batch \d+ serial/)
    await user.type(serials[0], 'SN-SAME')
    await user.type(serials[1], 'SN-SAME')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/share a serial number/i)).toBeInTheDocument()
    expect(bodies).toHaveLength(0)
  })

  it('lets any number of rows carry no serial at all', async () => {
    const bodies = captureLots()
    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Ibuprofen')
    await addRows(user, 2)
    await user.click(screen.getByTestId('more-fields'))

    const qty = screen.getAllByLabelText(/Batch \d+ quantity/)
    await user.type(qty[0], '1')
    await user.type(qty[1], '1')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(bodies).toHaveLength(2))
    expect(bodies.every((b) => b.serial_number === '')).toBe(true)
  })

  // GS1 AI 21 is case-sensitive, so these are two different boxes — but
  // surrounding whitespace is not part of the code.
  it('ignores surrounding spaces but respects case when comparing', async () => {
    const bodies = captureLots()
    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Ibuprofen')
    await addRows(user, 2)
    await user.click(screen.getByTestId('more-fields'))

    const qty = screen.getAllByLabelText(/Batch \d+ quantity/)
    await user.type(qty[0], '1')
    await user.type(qty[1], '1')
    const serials = screen.getAllByLabelText(/Batch \d+ serial/)
    await user.type(serials[0], 'ab1')
    await user.type(serials[1], 'AB1')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    // Different case, different boxes: both go through.
    await waitFor(() => expect(bodies).toHaveLength(2))
    expect(bodies.map((b) => b.serial_number).sort()).toEqual(['AB1', 'ab1'])
  })

  it('caps a batch serial at twenty characters', async () => {
    const { user } = renderCreate()
    await addRows(user, 1)
    await user.click(screen.getByTestId('more-fields'))

    const serial = screen.getByLabelText(/Batch 1 serial/)
    expect(serial).toHaveAttribute('maxLength', '20')
    await user.type(serial, 'A'.repeat(30))
    expect(serial).toHaveValue('A'.repeat(20))
  })
})

describe('StockFormPage — national code (T112)', () => {
  const NTIN = '08470007285144' // FIASP: CN 728514.4 inside
  const MANUFACTURER_GTIN = '05705244020856'

  const cnInput = () => screen.getByTestId('national-code-input')

  const mockCreate = (onBody, response) =>
    server.use(
      http.post(`${BASE}/stock/`, async ({ request }) => {
        onBody(await request.json())
        return (
          response ??
          HttpResponse.json(
            { id: 42, name: 'X', group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' },
            { status: 201 },
          )
        )
      }),
    )

  const editableStock = (over = {}) => ({
    id: 1,
    name: 'Insulin',
    group: null,
    shared_with: [],
    category: 'medical',
    gtin: '',
    national_code: '',
    default_lot_quantity: null,
    is_owner: true,
    updated_at: '2026-04-22T10:00:00Z',
    ...over,
  })

  const mockPatch = (onBody, response) =>
    server.use(
      http.patch(`${BASE}/stock/1/`, async ({ request }) => {
        onBody(await request.json())
        return response ?? HttpResponse.json(editableStock())
      }),
    )

  beforeEach(() => {
    mockGroups()
    mockContacts()
  })

  it('sends a typed CN on create, as typed (the backend normalises it)', async () => {
    let body = null
    mockCreate((b) => (body = b))
    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Insulin')
    await user.type(cnInput(), '728514.4')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(screen.getByText('Detail stub')).toBeInTheDocument())
    expect(body.national_code).toBe('728514.4')
  })

  it('explains where the CN is printed, until a product code fills it', async () => {
    const { user } = renderCreate()
    const where = screen.getByText('Where is it?')
    const body = screen.getByText(/Six digits, a dot and one more digit/)
    expect(body).not.toBeVisible()

    await user.click(where)
    expect(body).toBeVisible()

    await user.type(screen.getByPlaceholderText('14 digits from the barcode'), NTIN)
    expect(screen.queryByText('Where is it?')).not.toBeInTheDocument()
  })

  it('shows the CN derived from an NTIN, read-only, and does not send it', async () => {
    let body = null
    mockCreate((b) => (body = b))
    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Insulin')
    await user.type(screen.getByPlaceholderText('14 digits from the barcode'), NTIN)

    expect(cnInput()).toHaveValue('728514')
    expect(cnInput()).toHaveAttribute('readonly')
    expect(screen.getByText(/taken from the product code/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.getByText('Detail stub')).toBeInTheDocument())
    expect(body.national_code).toBe('')
    expect(body.gtin).toBe(NTIN)
  })

  it('keeps the CN editable for a manufacturer GTIN', async () => {
    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('14 digits from the barcode'), MANUFACTURER_GTIN)
    expect(cnInput()).not.toHaveAttribute('readonly')
    expect(screen.getByText(/as printed on the box/)).toBeInTheDocument()
  })

  it('does not send a derived CN in an edit', async () => {
    let body = null
    mockStock(editableStock({ gtin: NTIN, national_code: '728514' }))
    mockPatch((b) => (body = b))
    const { user } = renderEdit()
    await screen.findByDisplayValue('Insulin')
    expect(cnInput()).toHaveValue('728514')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.getByText('Detail stub')).toBeInTheDocument())
    expect(body).not.toHaveProperty('national_code')
  })

  it('clearing the NTIN leaves the stored CN editable and keeps it', async () => {
    let body = null
    mockStock(editableStock({ gtin: NTIN, national_code: '728514' }))
    mockPatch((b) => (body = b))
    const { user } = renderEdit()
    await screen.findByDisplayValue('Insulin')
    await user.clear(screen.getByPlaceholderText('14 digits from the barcode'))

    expect(cnInput()).not.toHaveAttribute('readonly')
    expect(cnInput()).toHaveValue('728514')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByText('Detail stub')).toBeInTheDocument())
    expect(body).toMatchObject({ gtin: '', national_code: '728514' })
  })

  it('shows a refused CN under its field, not as a form error', async () => {
    mockStock(editableStock())
    mockPatch(
      () => {},
      HttpResponse.json(
        { national_code: ['Invalid national code: 6 digits, or 7 with a valid check digit.'] },
        { status: 400 },
      ),
    )
    const { user } = renderEdit()
    await screen.findByDisplayValue('Insulin')
    await user.type(cnInput(), '728514.5')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Not a valid national code for this product')).toBeInTheDocument()
    expect(screen.queryByText('Detail stub')).not.toBeInTheDocument()
  })

  it('a guest does not see the field', async () => {
    mockStock(editableStock({ is_owner: false, owner_display_name: 'alice' }))
    renderEdit()
    await screen.findByDisplayValue('Insulin')
    expect(screen.queryByTestId('national-code-input')).not.toBeInTheDocument()
  })
})

describe('StockFormPage — leaving the form and batch details', () => {
  // The form is opened from the inventory, so going back lands there.
  const renderFromInventory = () => {
    const rendered = renderWithProviders(
      <Routes>
        <Route path="/inventory" element={<div>Inventory stub</div>} />
        <Route path="/inventory/new" element={<StockFormPage />} />
        <Route path="/inventory/:id" element={<div>Detail stub</div>} />
      </Routes>,
      { initialEntries: ['/inventory', '/inventory/new'] },
    )
    chooseCategory()
    return rendered
  }

  beforeEach(() => {
    mockGroups()
    mockContacts()
  })

  it('the back link returns to where the form was opened from', async () => {
    const { user } = renderFromInventory()
    await user.click(screen.getByRole('button', { name: 'Back to inventory' }))
    expect(await screen.findByText('Inventory stub')).toBeInTheDocument()
  })

  it('cancel leaves without creating anything', async () => {
    let created = false
    server.use(http.post(`${BASE}/stock/`, () => ((created = true), HttpResponse.json({}, { status: 201 }))))
    const { user } = renderFromInventory()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Half typed')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('Inventory stub')).toBeInTheDocument()
    expect(created).toBe(false)
  })

  it("sends a batch's expiry and lot number as typed", async () => {
    const bodies = []
    server.use(
      http.post(`${BASE}/stock/`, () =>
        HttpResponse.json(
          { id: 9, name: 'X', group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' },
          { status: 201 },
        ),
      ),
      http.post(`${BASE}/stock/9/lots/`, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )
    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Insulin')
    await user.click(screen.getByRole('button', { name: 'Add batch' }))
    await user.click(screen.getByTestId('more-fields'))
    await user.type(screen.getByLabelText(/Batch 1 quantity/), '5')
    await user.type(screen.getByLabelText(/Batch 1 expiry/), '2027-03-31')
    await user.type(screen.getByLabelText(/Batch 1 lot number/), 'FIA-1')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toMatchObject({ quantity: 5, expiry_date: '2027-03-31', lot_number: 'FIA-1' })
  })
})

describe('StockFormPage — partial cached data', () => {
  it('opens the edit form for a cached stock that has no name yet', async () => {
    // The detail cache can be seeded from a partial list entry; the form must
    // still open, with an empty name the owner is asked to fill.
    mockStock({ id: 1, group: null, shared_with: [], is_owner: true, updated_at: '2026-04-22T10:00:00Z' })
    mockGroups()
    mockContacts()
    const { user } = renderEdit()
    const name = await screen.findByPlaceholderText('e.g. Ibuprofen 400mg')
    expect(name).toHaveValue('')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/name is required/i)).toBeInTheDocument()
  })
})

describe('StockFormPage — how it is counted (container stocks)', () => {
  const captureCreate = () => {
    const captured = { body: null }
    server.use(
      http.post(`${BASE}/stock/`, async ({ request }) => {
        captured.body = await request.json()
        return HttpResponse.json({ id: 42, ...captured.body, shared_with: [] }, { status: 201 })
      }),
    )
    return captured
  }

  it('creates a bottle with its period after opening', async () => {
    mockGroups()
    mockContacts()
    const created = captureCreate()
    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Emadine')
    expect(screen.getByRole('radio', { name: 'In units' })).toBeChecked()
    expect(screen.queryByRole('spinbutton', { name: 'Amount' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'By bottle or tube' }))
    await user.type(screen.getByRole('spinbutton', { name: 'Amount' }), '4')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(created.body).not.toBeNull())
    expect(created.body).toMatchObject({ kind: 'container', use_within_days: 28, use_within_set: true })
  })

  it('creates a bottle with no limit after opening', async () => {
    mockGroups()
    mockContacts()
    const created = captureCreate()
    const { user } = renderCreate()
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Primperan')
    await user.click(screen.getByRole('radio', { name: 'By bottle or tube' }))
    await user.click(screen.getByRole('checkbox', { name: 'No limit: until the expiry date' }))
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(created.body).not.toBeNull())
    expect(created.body).toMatchObject({ kind: 'container', use_within_days: null, use_within_set: true })
  })

  it('edits a stored bottle: the period shows as stored and is sent back', async () => {
    mockStock({
      id: 1,
      name: 'Avancort',
      kind: 'container',
      use_within_days: 60,
      use_within_set: true,
      lots: [],
      open_containers: [],
      shared_with: [],
      updated_at: '2026-04-22T10:00:00Z',
    })
    mockGroups()
    mockContacts()
    let patchBody = null
    server.use(
      http.patch(`${BASE}/stock/1/`, async ({ request }) => {
        patchBody = await request.json()
        return HttpResponse.json({ id: 1, ...patchBody })
      }),
    )
    const { user } = renderEdit()
    await screen.findByDisplayValue('Avancort')
    expect(screen.getByRole('spinbutton', { name: 'Amount' })).toHaveValue(2)
    expect(screen.getByRole('combobox', { name: 'Unit' })).toHaveValue('months')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(patchBody).not.toBeNull())
    expect(patchBody).toMatchObject({ kind: 'container', use_within_days: 60, use_within_set: true })
  })

  it('with lots, the kind is locked and not sent', async () => {
    mockStock({
      id: 1,
      name: 'Vitamin D',
      kind: 'units',
      lots: [{ id: 1, quantity: 3 }],
      shared_with: [],
      updated_at: '2026-04-22T10:00:00Z',
    })
    mockGroups()
    mockContacts()
    let patchBody = null
    server.use(
      http.patch(`${BASE}/stock/1/`, async ({ request }) => {
        patchBody = await request.json()
        return HttpResponse.json({ id: 1, ...patchBody })
      }),
    )
    const { user } = renderEdit()
    await screen.findByDisplayValue('Vitamin D')
    expect(screen.getByRole('radio', { name: 'By bottle or tube' })).toBeDisabled()
    expect(screen.getByText(/can no longer change/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(patchBody).not.toBeNull())
    expect(patchBody).not.toHaveProperty('kind')
  })

  it('a kind the server refuses shows why on the field', async () => {
    mockStock({
      id: 1,
      name: 'Vitamin D',
      kind: 'units',
      lots: [],
      shared_with: [],
      updated_at: '2026-04-22T10:00:00Z',
    })
    mockGroups()
    mockContacts()
    server.use(http.patch(`${BASE}/stock/1/`, () => HttpResponse.json({ kind: ['locked'] }, { status: 400 })))
    const { user } = renderEdit()
    await screen.findByDisplayValue('Vitamin D')
    await user.click(screen.getByRole('radio', { name: 'By bottle or tube' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/can no longer change/)).toBeInTheDocument()
  })
})

describe('StockFormPage — step ①, medical or other', () => {
  beforeEach(() => {
    mockGroups()
    mockContacts()
  })

  const renderStep = () =>
    renderWithProviders(
      <Routes>
        <Route path="/inventory/new" element={<StockFormPage />} />
        <Route path="/inventory/:id" element={<div>Detail stub</div>} />
      </Routes>,
      { initialEntries: ['/inventory/new'] },
    )

  it('asks what is being added before showing the form', () => {
    renderStep()
    expect(screen.getByRole('heading', { level: 2, name: 'What are you adding?' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Medicine/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Other product/ })).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('e.g. Ibuprofen 400mg')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument()
  })

  it('is not asked when editing', async () => {
    mockStock({ id: 1, name: 'Vitamin D', group: null, shared_with: [], updated_at: '2026-04-22T10:00:00Z' })
    renderEdit()
    await screen.findByDisplayValue('Vitamin D')
    expect(screen.queryByTestId('stock-category-medical')).not.toBeInTheDocument()
    expect(screen.queryByTestId('stock-category-change')).not.toBeInTheDocument()
  })

  it('medical shows the national code; other hides it and calls the GTIN a barcode', async () => {
    const { user } = renderStep()
    await user.click(screen.getByRole('button', { name: /Medicine/ }))
    expect(screen.getByTestId('national-code-input')).toBeInTheDocument()
    expect(screen.getByText('Product code (GTIN)')).toBeInTheDocument()

    await user.click(screen.getByTestId('stock-category-change'))
    await user.click(screen.getByRole('button', { name: /Other product/ }))
    expect(screen.queryByTestId('national-code-input')).not.toBeInTheDocument()
    expect(screen.getByText('Barcode')).toBeInTheDocument()
  })

  it('"Change" goes back to step ① and keeps what was typed', async () => {
    const { user } = renderStep()
    await user.click(screen.getByRole('button', { name: /Medicine/ }))
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Brita filter')
    await user.click(screen.getByTestId('stock-category-change'))
    expect(screen.getByRole('heading', { level: 2, name: 'What are you adding?' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Other product/ }))
    expect(screen.getByPlaceholderText('e.g. Ibuprofen 400mg')).toHaveValue('Brita filter')
    expect(screen.getByText('Other product')).toBeInTheDocument()
  })

  it('creates an other product with its category and no national code, even from an NTIN', async () => {
    let body
    server.use(
      http.post(`${BASE}/stock/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ id: 9, name: body.name, updated_at: '2026-04-22T10:00:00Z' }, { status: 201 })
      }),
    )
    const { user } = renderStep()
    await user.click(screen.getByRole('button', { name: /Other product/ }))
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Relec')
    // A pharmacy GTIN (NTIN) on a product that is not a medicine.
    await user.type(screen.getByPlaceholderText('14 digits from the barcode'), '08470002121256')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await screen.findByText('Detail stub')
    expect(body).toMatchObject({ name: 'Relec', category: 'other', gtin: '08470002121256', national_code: '' })
  })

  it('creates a medical product with its category', async () => {
    let body
    server.use(
      http.post(`${BASE}/stock/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ id: 9, name: body.name, updated_at: '2026-04-22T10:00:00Z' }, { status: 201 })
      }),
    )
    const { user } = renderStep()
    await user.click(screen.getByRole('button', { name: /Medicine/ }))
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Insulin')
    await user.type(screen.getByTestId('national-code-input'), '728514')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await screen.findByText('Detail stub')
    expect(body).toMatchObject({ name: 'Insulin', category: 'medical', national_code: '728514' })
  })
})

describe('StockFormPage — step ②, scan and lookup', () => {
  const GS = '\x1d'
  const CIMA_HIDROFEROL = {
    source: 'cima',
    found: true,
    unavailable: false,
    national_code: '934554',
    name: 'HIDROFEROL 0,1 mg/ml GOTAS ORALES EN SOLUCION',
    kind: 'container',
    use_within_days: 28,
    use_within_no_limit: false,
  }
  const NOT_FOUND = {
    source: null,
    found: false,
    unavailable: false,
    national_code: '',
    name: '',
    kind: null,
    use_within_days: null,
    use_within_no_limit: false,
  }

  let lookups
  const mockLookup = (answer, { status = 200, delay } = {}) => {
    server.use(
      http.get(`${BASE}/stock/lookup/`, async ({ request }) => {
        lookups.push(Object.fromEntries(new URL(request.url).searchParams))
        if (delay) await delay
        return HttpResponse.json(answer, { status })
      }),
    )
  }

  beforeEach(() => {
    mockGroups()
    mockContacts()
    scannerRef.current = true
    lookups = []
  })

  const renderPack = (category) => {
    const rendered = renderWithProviders(
      <Routes>
        <Route path="/inventory/new" element={<StockFormPage />} />
        <Route path="/inventory/:id" element={<div>Detail stub</div>} />
      </Routes>,
      { initialEntries: ['/inventory/new'] },
    )
    chooseCategory(category)
    return rendered
  }

  const scan = async (user, text, format) => {
    scanRef.current = { text, format }
    await user.click(screen.getByTestId('stock-pack-scan'))
    await user.click(await screen.findByRole('button', { name: 'Fake read' }))
  }

  it('asks for the pack only when the scanner is available; "Fill in by hand" opens the form', async () => {
    const { user } = renderPack('medical')
    expect(screen.getByRole('heading', { level: 2, name: 'Do you have the pack at hand?' })).toBeInTheDocument()
    expect(screen.getByText(/If the box has a 2D code/)).toBeInTheDocument()
    await user.click(screen.getByTestId('stock-pack-manual'))
    expect(screen.getByPlaceholderText('e.g. Ibuprofen 400mg')).toBeInTheDocument()
  })

  it('goes straight to the form when there is no scanner', () => {
    scannerRef.current = false
    renderPack('other')
    expect(screen.queryByTestId('stock-pack-scan')).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('e.g. Ibuprofen 400mg')).toBeInTheDocument()
  })

  it('scans with the mode of the category', async () => {
    const { user } = renderPack('other')
    await user.click(screen.getByTestId('stock-pack-scan'))
    expect(await screen.findByRole('dialog', { name: 'Scanner' })).toHaveAttribute('data-mode', 'linear')
  })

  it('medical EAN-13 found in CIMA prefills name, kind and period; the CN shows locked', async () => {
    mockLookup(CIMA_HIDROFEROL)
    const { user } = renderPack('medical')
    await scan(user, '8470009345549', 'EAN13')

    expect(await screen.findByDisplayValue(CIMA_HIDROFEROL.name)).toBeInTheDocument()
    expect(lookups).toEqual([{ category: 'medical', gtin: '08470009345549' }])
    expect(screen.getByDisplayValue('08470009345549')).toBeInTheDocument()
    expect(screen.getByTestId('national-code-input')).toHaveValue('934554')
    expect(screen.getByTestId('national-code-input')).toHaveAttribute('readonly')
    expect(screen.getByRole('radio', { name: 'By bottle or tube' })).toBeChecked()
    expect(screen.getByTestId('use-within-amount')).toHaveValue(4)
    expect(screen.getByTestId('lookup-note')).toHaveTextContent('Details proposed from CIMA: check them.')
  })

  it('a medical DataMatrix prefills one batch row with lot, expiry and serial', async () => {
    mockLookup(CIMA_HIDROFEROL)
    const { user } = renderPack('medical')
    await scan(user, `01084700093455491727123110LOT123${GS}21SER9`, 'DataMatrix')

    await screen.findByDisplayValue(CIMA_HIDROFEROL.name)
    expect(screen.getByLabelText('Batch 1 quantity')).toHaveValue(1)
    expect(screen.getByLabelText('Batch 1 expiry')).toHaveValue('2027-12-31')
    expect(screen.getByLabelText('Batch 1 lot number')).toHaveValue('LOT123')
    expect(screen.getByLabelText('Batch 1 serial')).toHaveValue('SER9')
  })

  it('a DataMatrix with only an expiry fills it and keeps lot and serial folded', async () => {
    mockLookup(CIMA_HIDROFEROL)
    const { user } = renderPack('medical')
    await scan(user, '010847000934554917271231', 'DataMatrix')

    await screen.findByDisplayValue(CIMA_HIDROFEROL.name)
    expect(screen.getByLabelText('Batch 1 expiry')).toHaveValue('2027-12-31')
    expect(screen.queryByLabelText('Batch 1 lot number')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Batch 1 serial')).not.toBeInTheDocument()
  })

  it('medical not in CIMA but in Open Food Facts: name proposed, code kept', async () => {
    mockLookup({ ...NOT_FOUND, source: 'off', found: true, national_code: '212125', name: 'Relec roll-on' })
    const { user } = renderPack('medical')
    await scan(user, '8470002121256', 'EAN13')

    expect(await screen.findByDisplayValue('Relec roll-on')).toBeInTheDocument()
    expect(screen.getByTestId('national-code-input')).toHaveValue('212125')
    expect(screen.getByTestId('lookup-note')).toHaveTextContent('Name proposed from Open Food Facts: check it.')
  })

  it('other, not found: empty name and a note that goes away when typing', async () => {
    mockLookup(NOT_FOUND)
    const { user } = renderPack('other')
    await scan(user, '4003087444855', 'EAN13')

    const note = await screen.findByTestId('lookup-note')
    expect(note).toHaveTextContent('We could not find this product: type its name.')
    expect(lookups).toEqual([{ category: 'other', gtin: '04003087444855' }])
    expect(screen.getByPlaceholderText('e.g. Ibuprofen 400mg')).toHaveValue('')
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Glue')
    expect(screen.queryByTestId('lookup-note')).not.toBeInTheDocument()
  })

  it('"Enter it by hand" in the scanner opens the form without a lookup', async () => {
    const { user } = renderPack('medical')
    await user.click(screen.getByTestId('stock-pack-scan'))
    await user.click(await screen.findByRole('button', { name: 'Fake manual' }))
    expect(screen.queryByRole('dialog', { name: 'Scanner' })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('e.g. Ibuprofen 400mg')).toBeInTheDocument()
    expect(lookups).toEqual([])
  })

  it('closing the scanner without a read opens the form without a lookup', async () => {
    const { user } = renderPack('other')
    await user.click(screen.getByTestId('stock-pack-scan'))
    await user.click(await screen.findByRole('button', { name: 'Fake close' }))
    expect(screen.queryByRole('dialog', { name: 'Scanner' })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('e.g. Ibuprofen 400mg')).toBeInTheDocument()
    expect(lookups).toEqual([])
  })

  it('an unreadable code keeps the scanner open with a notice', async () => {
    const { user } = renderPack('other')
    await scan(user, 'hello', 'QRCode')
    expect(screen.getByRole('dialog', { name: 'Scanner' })).toHaveTextContent('Code not recognised')
    expect(lookups).toEqual([])
  })

  for (const [label, answer, status] of [
    ['unavailable', { ...NOT_FOUND, unavailable: true }, 200],
    ['a server error', { detail: 'boom' }, 500],
  ]) {
    it(`${label}: the unavailable note, and the stock can still be created`, async () => {
      mockLookup(answer, { status })
      let body
      server.use(
        http.post(`${BASE}/stock/`, async ({ request }) => {
          body = await request.json()
          return HttpResponse.json({ id: 9, name: body.name, updated_at: '2026-04-22T10:00:00Z' }, { status: 201 })
        }),
      )
      const { user } = renderPack('other')
      await scan(user, '5000394176140', 'EAN13')

      expect(await screen.findByTestId('lookup-note')).toHaveTextContent(
        'The product could not be looked up right now: type its name.',
      )
      await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Batteries')
      await user.click(screen.getByRole('button', { name: 'Create' }))
      await screen.findByText('Detail stub')
      expect(body).toMatchObject({ name: 'Batteries', category: 'other', gtin: '05000394176140', national_code: '' })
    })
  }

  it('"Fill in by hand" while looking up shows the form, and a late answer changes nothing', async () => {
    let release
    const gate = new Promise((resolve) => (release = resolve))
    mockLookup(CIMA_HIDROFEROL, { delay: gate })
    const { user } = renderPack('medical')
    await scan(user, '8470009345549', 'EAN13')

    expect(await screen.findByText('Looking the product up…')).toBeInTheDocument()
    // The question is gone: nothing may point at it (QA of T254).
    for (const el of document.querySelectorAll('[aria-labelledby]')) {
      for (const ref of el.getAttribute('aria-labelledby').split(' '))
        expect(document.getElementById(ref)).not.toBeNull()
    }
    await user.click(screen.getByTestId('lookup-fill-by-hand'))
    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Mine')
    release()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.getByPlaceholderText('e.g. Ibuprofen 400mg')).toHaveValue('Mine')
    expect(screen.queryByTestId('lookup-note')).not.toBeInTheDocument()
    // The codes came from the scan itself, not from the answer.
    expect(screen.getByDisplayValue('08470009345549')).toBeInTheDocument()
  })

  it('creates the stock with the prefilled gtin, code, kind and category', async () => {
    mockLookup(CIMA_HIDROFEROL)
    let body
    server.use(
      http.post(`${BASE}/stock/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ id: 9, name: body.name, updated_at: '2026-04-22T10:00:00Z' }, { status: 201 })
      }),
    )
    const { user } = renderPack('medical')
    await scan(user, '8470009345549', 'EAN13')
    await screen.findByDisplayValue(CIMA_HIDROFEROL.name)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await screen.findByText('Detail stub')
    expect(body).toMatchObject({
      name: CIMA_HIDROFEROL.name,
      category: 'medical',
      gtin: '08470009345549',
      kind: 'container',
      use_within_days: 28,
      use_within_set: true,
    })
    // Derived from the NTIN on the server: not sent.
    expect(body.national_code).toBe('')
  })
})

describe('StockFormPage — category in edit, and bottles', () => {
  beforeEach(() => {
    mockGroups()
    mockContacts()
  })

  const stored = (over = {}) => ({
    id: 1,
    name: 'Insulin',
    group: null,
    shared_with: [],
    category: 'medical',
    gtin: '',
    national_code: '728514',
    default_lot_quantity: 10,
    kind: 'units',
    is_owner: true,
    updated_at: '2026-04-22T10:00:00Z',
    ...over,
  })

  let patchBody
  const mockPatch = () =>
    server.use(
      http.patch(`${BASE}/stock/1/`, async ({ request }) => {
        patchBody = await request.json()
        return HttpResponse.json({ ...stored(), ...patchBody })
      }),
    )

  const categoryRadio = (name) =>
    within(screen.getByRole('radiogroup', { name: 'Product type' })).getByRole('radio', { name })

  it('a medical stock opens on medical with its national code', async () => {
    mockStock(stored())
    renderEdit()
    await screen.findByDisplayValue('Insulin')
    expect(categoryRadio('Medicine')).toBeChecked()
    // The same icons as the creation's first step.
    const group = screen.getByRole('radiogroup', { name: 'Product type' })
    expect([...group.querySelectorAll('use')].map((u) => u.getAttribute('href'))).toEqual([
      '#i-cross',
      '#i-shopping-cart',
    ])
    expect(screen.getByTestId('national-code-input')).toHaveValue('728514')
  })

  it('an other stock opens on other, without the national code', async () => {
    mockStock(stored({ name: 'Brita filter', category: 'other', national_code: '' }))
    renderEdit()
    await screen.findByDisplayValue('Brita filter')
    expect(categoryRadio('Other product')).toBeChecked()
    expect(screen.queryByTestId('national-code-input')).not.toBeInTheDocument()
    expect(screen.getByText('Barcode')).toBeInTheDocument()
  })

  it('switching a stock with a code to other warns and saves the category', async () => {
    mockStock(stored())
    mockPatch()
    const { user } = renderEdit()
    await screen.findByDisplayValue('Insulin')
    expect(screen.queryByText(/Saving removes the national code/)).not.toBeInTheDocument()

    await user.click(categoryRadio('Other product'))
    expect(screen.getByText('Saving removes the national code and the CIMA information.')).toBeInTheDocument()
    expect(screen.queryByTestId('national-code-input')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Detail stub')
    expect(patchBody).toMatchObject({ category: 'other', national_code: '' })
  })

  it('a cached stock from before the category reads as medical when it has a code', async () => {
    const { category: _omitted, ...older } = stored()
    mockStock(older)
    renderEdit()
    await screen.findByDisplayValue('Insulin')
    expect(categoryRadio('Medicine')).toBeChecked()
  })

  it('switching a stock without a code warns of nothing', async () => {
    mockStock(stored({ national_code: '' }))
    const { user } = renderEdit()
    await screen.findByDisplayValue('Insulin')
    await user.click(categoryRadio('Other product'))
    expect(screen.queryByText(/Saving removes the national code/)).not.toBeInTheDocument()
  })

  it('a guest sees the category but cannot change it', async () => {
    mockStock(stored({ is_owner: false }))
    renderEdit()
    await screen.findByDisplayValue('Insulin')
    expect(categoryRadio('Medicine')).toBeChecked()
    expect(categoryRadio('Other product')).toBeDisabled()
  })

  it('a bottle on create: no default quantity field, batch rows start at 1, 1 is sent', async () => {
    let body
    server.use(
      http.post(`${BASE}/stock/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ id: 9, name: body.name, updated_at: '2026-04-22T10:00:00Z' }, { status: 201 })
      }),
      http.post(`${BASE}/stock/9/lots/`, () => HttpResponse.json({ id: 1 }, { status: 201 })),
    )
    const { user } = renderCreate()
    await user.type(screen.getByLabelText('Default quantity per lot'), '20')
    await user.click(screen.getByRole('radio', { name: 'By bottle or tube' }))
    expect(screen.queryByLabelText('Default quantity per lot')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add batch' }))
    expect(screen.getByLabelText('Batch 1 quantity')).toHaveValue(1)

    await user.type(screen.getByPlaceholderText('e.g. Ibuprofen 400mg'), 'Eye drops')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await screen.findByText('Detail stub')
    expect(body).toMatchObject({ kind: 'container', default_lot_quantity: 1 })
  })

  it('a bottle on edit: no default quantity field and 1 is sent, whatever was stored', async () => {
    mockStock(stored({ kind: 'container', default_lot_quantity: 10 }))
    mockPatch()
    const { user } = renderEdit()
    await screen.findByDisplayValue('Insulin')
    expect(screen.queryByLabelText('Default quantity per lot')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Detail stub')
    expect(patchBody.default_lot_quantity).toBe(1)
  })

  it('units keep the field and send what was typed', async () => {
    mockStock(stored())
    mockPatch()
    const { user } = renderEdit()
    const field = await screen.findByLabelText('Default quantity per lot')
    expect(field).toHaveValue(10)
    await user.clear(field)
    await user.type(field, '30')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Detail stub')
    expect(patchBody.default_lot_quantity).toBe(30)
  })
})

describe('StockFormPage — scan button by the barcode (T257)', () => {
  const GS = '\x1d'
  const EAN_MEDICINE = '8470009345549' // Hidroferol's barcode: NTIN, so CN 934554
  const EAN_OTHER = '4006381333931'
  const ANSWER = {
    source: 'cima',
    found: true,
    unavailable: false,
    national_code: '934554',
    name: 'HIDROFEROL 0,1 mg/ml GOTAS ORALES EN SOLUCION',
    kind: 'container',
    use_within_days: 28,
    use_within_no_limit: false,
  }

  const stored = (over = {}) => ({
    id: 1,
    name: 'Hidroferol gotas',
    group: null,
    shared_with: [],
    category: 'medical',
    gtin: '',
    national_code: '',
    default_lot_quantity: 10,
    kind: 'units',
    lots: [],
    is_owner: true,
    updated_at: '2026-04-22T10:00:00Z',
    ...over,
  })

  let lookups
  let patchBody
  const mockLookup = (answer, { delay } = {}) =>
    server.use(
      http.get(`${BASE}/stock/lookup/`, async ({ request }) => {
        lookups.push(Object.fromEntries(new URL(request.url).searchParams))
        if (delay) await delay
        return HttpResponse.json(answer)
      }),
    )
  const mockPatch = () =>
    server.use(
      http.patch(`${BASE}/stock/1/`, async ({ request }) => {
        patchBody = await request.json()
        return HttpResponse.json({ ...stored(), ...patchBody })
      }),
    )

  beforeEach(() => {
    mockGroups()
    mockContacts()
    scannerRef.current = true
    lookups = []
    patchBody = undefined
  })

  const scanField = async (user, text, format) => {
    scanRef.current = { text, format }
    await user.click(screen.getByTestId('stock-gtin-scan'))
    await user.click(await screen.findByRole('button', { name: 'Fake read' }))
  }
  const review = () => screen.findByRole('dialog', { name: 'Use the scanned values?' })
  const gtinInput = () => screen.getByPlaceholderText('14 digits from the barcode')

  it('is offered to the owner when there is a scanner, never to a recipient or without one', async () => {
    mockStock(stored())
    const { unmount } = renderEdit()
    await screen.findByDisplayValue('Hidroferol gotas')
    expect(screen.getByRole('button', { name: 'Scan the barcode' })).toBeInTheDocument()
    unmount()

    mockStock(stored({ is_owner: false, owner_display_name: 'alice' }))
    const second = renderEdit()
    await screen.findByDisplayValue('Hidroferol gotas')
    expect(screen.queryByTestId('stock-gtin-scan')).not.toBeInTheDocument()
    second.unmount()

    scannerRef.current = false
    mockStock(stored())
    renderEdit()
    await screen.findByDisplayValue('Hidroferol gotas')
    expect(screen.queryByTestId('stock-gtin-scan')).not.toBeInTheDocument()
  })

  it('on create, fills the form like the pack step', async () => {
    mockLookup({ ...ANSWER, source: 'off', national_code: '', name: 'Stabilo pen', kind: null, use_within_days: null })
    const { user } = renderCreate('other')
    await user.click(screen.getByTestId('stock-pack-manual'))
    await scanField(user, EAN_OTHER, 'EAN13')

    expect(await screen.findByDisplayValue('Stabilo pen')).toBeInTheDocument()
    expect(lookups).toEqual([{ category: 'other', gtin: `0${EAN_OTHER}` }])
    expect(gtinInput()).toHaveValue(`0${EAN_OTHER}`)
    expect(screen.getByTestId('lookup-note')).toHaveTextContent('Name proposed from Open Food Facts: check it.')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('on create, a Bidi fills the first lot row and keeps its quantity', async () => {
    mockLookup(ANSWER)
    const { user } = renderCreate('medical')
    await user.click(screen.getByTestId('stock-pack-manual'))
    await user.click(screen.getByRole('button', { name: 'Add batch' }))
    await user.type(screen.getByLabelText('Batch 1 quantity'), '3')
    await scanField(user, `01084700093455491727123110LOT123${GS}21SER9`, 'DataMatrix')

    await screen.findByDisplayValue(ANSWER.name)
    expect(screen.getAllByLabelText(/Batch \d quantity/)).toHaveLength(1)
    expect(screen.getByLabelText('Batch 1 quantity')).toHaveValue(3)
    expect(screen.getByLabelText('Batch 1 expiry')).toHaveValue('2027-12-31')
    expect(screen.getByLabelText('Batch 1 lot number')).toHaveValue('LOT123')
    expect(screen.getByLabelText('Batch 1 serial')).toHaveValue('SER9')
  })

  it('on edit, lists each proposed change; the unchecked ones are left out, and Save sends the rest', async () => {
    mockStock(stored())
    mockLookup(ANSWER)
    mockPatch()
    const { user } = renderEdit()
    await screen.findByDisplayValue('Hidroferol gotas')
    await scanField(user, EAN_MEDICINE, 'EAN13')

    const dialog = await review()
    expect(lookups).toEqual([{ category: 'medical', gtin: `0${EAN_MEDICINE}` }])
    const rows = within(dialog).getAllByTestId('stock-values-row')
    expect(rows.map((row) => row.textContent)).toEqual([
      `NameHidroferol gotas→${ANSWER.name}`,
      'How is it counted?In units→By bottle or tube · 4 weeks',
    ])
    for (const box of within(dialog).getAllByRole('checkbox')) expect(box).toBeChecked()
    await user.click(within(dialog).getByTestId('stock-values-pick-name'))
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByDisplayValue('Hidroferol gotas')).toBeInTheDocument()
    expect(gtinInput()).toHaveValue(`0${EAN_MEDICINE}`)
    expect(screen.getByTestId('use-within-amount')).toHaveValue(4)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Detail stub')
    expect(patchBody).toMatchObject({
      name: 'Hidroferol gotas',
      gtin: `0${EAN_MEDICINE}`,
      kind: 'container',
      use_within_days: 28,
      use_within_set: true,
    })
  })

  it('on edit, Cancel keeps the form apart from the codes', async () => {
    mockStock(stored({ national_code: '' }))
    mockLookup(ANSWER)
    mockPatch()
    const { user } = renderEdit()
    await screen.findByDisplayValue('Hidroferol gotas')
    await scanField(user, '01084700093455491727123110LOT123', 'DataMatrix')

    const dialog = await review()
    expect(lookups).toEqual([{ category: 'medical', gtin: `0${EAN_MEDICINE}` }])
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(gtinInput()).toHaveValue(`0${EAN_MEDICINE}`)
    // An edit has no lot rows: the Bidi's lot data is not used.
    expect(screen.queryByLabelText('Batch 1 quantity')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Detail stub')
    expect(patchBody).toMatchObject({ name: 'Hidroferol gotas', gtin: `0${EAN_MEDICINE}`, kind: 'units' })
  })

  it('on edit, an answer that matches the form opens no dialog and says so', async () => {
    // Lots lock the kind: a different kind is not even proposed.
    mockStock(stored({ name: ANSWER.name, lots: [{ id: 5, quantity: 2 }] }))
    mockLookup(ANSWER)
    const { user } = renderEdit()
    await screen.findByDisplayValue(ANSWER.name)
    await scanField(user, EAN_MEDICINE, 'EAN13')

    expect(await screen.findByTestId('lookup-note')).toHaveTextContent(
      'Scanned: the code is updated and the rest already matches.',
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(gtinInput()).toHaveValue(`0${EAN_MEDICINE}`)
  })

  it('on edit, an unavailable lookup still sets the code, with its note and no dialog', async () => {
    mockStock(stored())
    mockLookup({ ...ANSWER, found: false, unavailable: true, national_code: '', name: '', kind: null })
    const { user } = renderEdit()
    await screen.findByDisplayValue('Hidroferol gotas')
    await scanField(user, EAN_MEDICINE, 'EAN13')

    expect(await screen.findByTestId('lookup-note')).toHaveTextContent(/could not/i)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(gtinInput()).toHaveValue(`0${EAN_MEDICINE}`)
  })

  it('holds the button and says it is looking while the lookup runs', async () => {
    let release
    mockStock(stored())
    mockLookup(ANSWER, { delay: new Promise((resolve) => (release = resolve)) })
    const { user } = renderEdit()
    await screen.findByDisplayValue('Hidroferol gotas')
    await scanField(user, EAN_MEDICINE, 'EAN13')

    expect(await screen.findByTestId('lookup-busy')).toHaveAttribute('role', 'status')
    expect(screen.getByTestId('stock-gtin-scan')).toBeDisabled()
    release()
    await review()
    expect(screen.queryByTestId('lookup-busy')).not.toBeInTheDocument()
    expect(screen.getByTestId('stock-gtin-scan')).toBeEnabled()
  })

  it('keeps scanning on an unreadable code, with a notice', async () => {
    mockStock(stored())
    const { user } = renderEdit()
    await screen.findByDisplayValue('Hidroferol gotas')
    await scanField(user, 'not a code', 'QRCode')
    expect(screen.getByRole('dialog', { name: 'Scanner' })).toHaveTextContent('Code not recognised. Try again.')
    expect(lookups).toEqual([])
  })

  it('closes by hand without a lookup or a change', async () => {
    mockStock(stored())
    const { user } = renderEdit()
    await screen.findByDisplayValue('Hidroferol gotas')
    await user.click(screen.getByTestId('stock-gtin-scan'))
    await user.click(await screen.findByRole('button', { name: 'Fake close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('stock-gtin-scan'))
    await user.click(await screen.findByRole('button', { name: 'Fake manual' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(lookups).toEqual([])
    expect(gtinInput()).toHaveValue('')
  })

  it('on edit, Apply with every row checked takes them all: the kind brings its period', async () => {
    mockStock(stored())
    mockLookup(ANSWER)
    mockPatch()
    const { user } = renderEdit()
    await screen.findByDisplayValue('Hidroferol gotas')
    await scanField(user, EAN_MEDICINE, 'EAN13')
    await user.click(within(await review()).getByRole('button', { name: 'Apply' }))

    expect(screen.getByDisplayValue(ANSWER.name)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'By bottle or tube' })).toBeChecked()
    expect(screen.getByTestId('use-within-amount')).toHaveValue(4)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Detail stub')
    expect(patchBody).toMatchObject({ name: ANSWER.name, kind: 'container', use_within_days: 28, use_within_set: true })
  })

  it('on edit, leaving the kind out leaves its period out too', async () => {
    mockStock(stored())
    mockLookup(ANSWER)
    mockPatch()
    const { user } = renderEdit()
    await screen.findByDisplayValue('Hidroferol gotas')
    await scanField(user, EAN_MEDICINE, 'EAN13')
    const dialog = await review()
    await user.click(within(dialog).getByTestId('stock-values-pick-kind'))
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))

    expect(screen.getByDisplayValue(ANSWER.name)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'In units' })).toBeChecked()
    // Switching to a bottle by hand shows no period: none was taken.
    await user.click(screen.getByRole('radio', { name: 'By bottle or tube' }))
    expect(screen.getByTestId('use-within-amount')).toHaveValue(null)
  })

  it('on edit, a bottle CIMA counts in units is offered the kind alone', async () => {
    mockStock(stored({ name: ANSWER.name, kind: 'container' }))
    mockLookup({ ...ANSWER, kind: 'units', use_within_days: null })
    const { user } = renderEdit()
    await screen.findByDisplayValue(ANSWER.name)
    await scanField(user, EAN_MEDICINE, 'EAN13')

    const dialog = await review()
    expect(
      within(dialog)
        .getAllByTestId('stock-values-row')
        .map((row) => row.textContent),
    ).toEqual(['How is it counted?By bottle or tube→In units'])
  })

  it("on edit, the national code the lookup answers replaces the form's and is saved", async () => {
    const GTIN = '05000394176140' // not an NTIN: no code is derived from it
    mockStock(stored({ name: ANSWER.name, national_code: '728514' }))
    mockLookup({ ...ANSWER, kind: 'units', use_within_days: null })
    mockPatch()
    const { user } = renderEdit()
    await screen.findByDisplayValue(ANSWER.name)
    await scanField(user, GTIN.slice(1), 'EAN13')

    expect(await screen.findByTestId('lookup-note')).toHaveTextContent('the rest already matches')
    expect(lookups).toEqual([{ category: 'medical', gtin: GTIN }])
    expect(screen.getByTestId('national-code-input')).toHaveValue('934554')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Detail stub')
    expect(patchBody).toMatchObject({ gtin: GTIN, national_code: '934554' })
  })

  it('on edit, a bottle with no period is offered "no limit"; the Bidi national code is looked up', async () => {
    mockStock(stored({ name: ANSWER.name, kind: 'container' }))
    mockLookup({ ...ANSWER, use_within_days: null, use_within_no_limit: true })
    const { user } = renderEdit()
    await screen.findByDisplayValue(ANSWER.name)
    await scanField(user, '01084700093455497129345549', 'DataMatrix')

    const dialog = await review()
    expect(lookups).toEqual([{ category: 'medical', gtin: `0${EAN_MEDICINE}`, cn: '934554' }])
    expect(
      within(dialog)
        .getAllByTestId('stock-values-row')
        .map((row) => row.textContent),
    ).toEqual(['Use within, once opened—→No limit: until the expiry date'])
  })
})
