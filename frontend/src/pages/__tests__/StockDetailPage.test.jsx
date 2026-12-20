import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { Route, Routes, useNavigationType } from 'react-router-dom'
import { beforeEach, vi } from 'vitest'
import { clear, list } from '../../offline/queue'
import { mockNetworkError } from '../../test/mocks/handlers'
import { server } from '../../test/mocks/server'
import { renderWithProviders } from '../../test/helpers'
import StockDetailPage from '../StockDetailPage'

const reachableRef = { current: true }
vi.mock('../../hooks/useServerReachable', () => ({
  useServerReachable: () => reachableRef.current,
}))

const scannerAvailableRef = { current: true }
vi.mock('../../hooks/useScannerAvailable', () => ({
  useScannerAvailable: () => scannerAvailableRef.current,
}))

// Stub for the camera modal: jsdom has no camera and no WebAssembly decoder,
// so the payload is injected instead. It honours the real contract — a read
// the page rejects (`false`) leaves the scanner open — so the "stays open"
// test means something.
const payloadRef = { current: '' }
vi.mock('../../components/BarcodeScannerModal', () => ({
  default: ({ onDecoded, onClose, notice }) => (
    <div data-testid="scanner">
      {notice && <span data-testid="scan-notice">{notice}</span>}
      <button
        type="button"
        data-testid="stub-decode"
        onClick={() => {
          if (onDecoded(payloadRef.current) !== false) onClose()
        }}
      >
        decode
      </button>
    </div>
  ),
}))

const BASE = 'http://localhost/api'

// Lot expiry severity is `today`-relative (see utils/stockSeverity.js), so any
// literal future date in the fixtures decays the moment the calendar crosses
// it. Anchor "soon" and "far" fixtures off the current date instead.
function daysFromNow(n) {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

const stock = {
  id: 1,
  name: 'Water filter',
  quantity: 10,
  group: null,
  estimated_depletion_date: null,
  daily_consumption_own: null,
  daily_consumption_shared: null,
  stock_severity: 'ok',
  expiry_severity: 'ok',
  is_owner: true,
  owner_display_name: 'testuser',
  shared_with: [],
  shared_with_details: [],
  updated_at: '2026-04-17T10:00:00Z',
  lots: [
    { id: 100, quantity: 5, expiry_date: daysFromNow(60), lot_number: 'LOT-A', updated_at: '2026-04-17T10:00:00Z' },
    { id: 101, quantity: 5, expiry_date: null, lot_number: '', updated_at: '2026-04-17T10:00:00Z' },
  ],
}

const detailRoutes = () => (
  <Routes>
    <Route path="/inventory/:id" element={<StockDetailPage />} />
    <Route path="/inventory/:id/edit" element={<div>Edit form stub</div>} />
    <Route
      path="/inventory"
      element={
        <>
          <div>Inventory home</div>
          <NavType />
        </>
      }
    />
  </Routes>
)

// How the page was reached: a delete must replace the deleted stock's entry.
function NavType() {
  return <span data-testid="nav-type">{useNavigationType()}</span>
}

function renderDetail() {
  return renderWithProviders(detailRoutes(), { initialEntries: ['/inventory/1'] })
}

// Lot deletes only show in the lots' «Edit» mode (T153).
async function editLots(user) {
  await user.click(await screen.findByRole('button', { name: 'Edit: Lots' }))
}

// The rare actions live in «More» (T152): open it, then take the item.
async function menuItem(user, name) {
  await user.click(await screen.findByRole('button', { name: 'More actions' }))
  return screen.getByRole('menuitem', { name })
}

describe('StockDetailPage', () => {
  beforeEach(() => {
    reachableRef.current = true
    scannerAvailableRef.current = true
    payloadRef.current = ''
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json(stock)),
      http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json({ results: [] })),
      http.get(`${BASE}/stock-groups/`, () => HttpResponse.json({ results: [] })),
    )
  })

  it('shows spinner while loading', () => {
    renderDetail()
    expect(screen.getByTestId('spinner')).toBeInTheDocument()
  })

  it('renders the stock name, quantity and lots', async () => {
    renderDetail()
    // The product name is the page's h1 (#169).
    expect(await screen.findByRole('heading', { level: 1, name: 'Water filter' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Lots' })).toBeInTheDocument()
    expect(screen.getByText(/10 total/)).toBeInTheDocument()
    expect(screen.getByText('LOT-A')).toBeInTheDocument()
  })

  it('shows not-found message when the API returns 404', async () => {
    server.use(http.get(`${BASE}/stock/1/`, () => new HttpResponse(null, { status: 404 })))
    renderDetail()
    await waitFor(() => expect(screen.getByText(/Stock not found/)).toBeInTheDocument())
  })

  it('renders the stock name as static text, not as an editable input', async () => {
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    // Clicking the name must NOT turn it into an input (inline edit retired).
    await user.click(screen.getByText('Water filter'))
    expect(screen.queryByDisplayValue('Water filter')).not.toBeInTheDocument()
  })

  it("navigates to /inventory/:id/edit from the menu's Edit", async () => {
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(await menuItem(user, 'Edit'))
    expect(await screen.findByText('Edit form stub')).toBeInTheDocument()
  })

  it("marks the menu's Edit as aria-disabled when offline", async () => {
    reachableRef.current = false
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    // Not `disabled`: selecting it still surfaces the offline toast instead
    // of silently swallowing the tap.
    expect(await menuItem(user, 'Edit')).toHaveAttribute('aria-disabled', 'true')
  })

  it('offline: clicking Edit / Delete stock / Add lot / Delete lot surfaces the offline toast', async () => {
    // Single integration-style test that exercises the four offline
    // click-handler branches in one render. Keeping them together lets
    // us assert the toast text once per branch without spinning four
    // separate provider trees.
    reachableRef.current = false
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    let priorToastCount = 0
    const expectNewToast = async () => {
      // Toasts stack until auto-dismiss, so each click adds one. Assert
      // the count grew by at least one (`findAllByText` retries) rather
      // than fishing for a single element.
      const toasts = await screen.findAllByText(/not available offline/i)
      expect(toasts.length).toBeGreaterThan(priorToastCount)
      priorToastCount = toasts.length
    }

    await user.click(await menuItem(user, 'Edit'))
    await expectNewToast()

    // A disabled item keeps the menu open: Delete is right there.
    await user.click(screen.getByRole('menuitem', { name: 'Delete stock' }))
    await expectNewToast()

    await user.click(screen.getByTestId('add-lot-manual'))
    await expectNewToast()

    // Lot deletes live behind the lots' «Edit» (T153), which offline
    // refuses to open with the same toast.
    await user.click(screen.getByRole('button', { name: 'Edit: Lots' }))
    await expectNewToast()
    expect(screen.queryByTestId('row-delete')).not.toBeInTheDocument()
  })

  it('gives a recipient only Edit in the menu (their categories), never Delete', async () => {
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ ...stock, is_owner: false, owner_display_name: 'alice' })),
    )
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByRole('button', { name: 'More actions' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Edit'])
  })

  it('ignores add-lot submission with an invalid quantity', async () => {
    const postSpy = vi.fn()
    server.use(
      http.post(`${BASE}/stock/1/lots/`, () => {
        postSpy()
        return new HttpResponse(null, { status: 201 })
      }),
    )
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('add-lot-manual'))
    // Typing only '-' keeps qty as empty string in the number input, which
    // parseInt turns into NaN and the handler short-circuits.
    const qtyInput = screen.getByPlaceholderText('0')
    await user.type(qtyInput, '-')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(postSpy).not.toHaveBeenCalled()
  })

  it('adds a lot via the form when the inputs are valid', async () => {
    let postBody = null
    server.use(
      http.post(`${BASE}/stock/1/lots/`, async ({ request }) => {
        postBody = await request.json()
        return HttpResponse.json({ id: 200, ...postBody }, { status: 201 })
      }),
    )
    const { user, container } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('add-lot-manual'))
    await user.click(screen.getByTestId('more-fields'))
    await user.type(screen.getByPlaceholderText('0'), '7')
    const dateInput = container.querySelector('input[type="date"]')
    await user.type(dateInput, '2027-12-31')
    await user.type(screen.getByPlaceholderText('e.g. L4021A'), 'FILT-Z')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(postBody?.quantity).toBe(7))
    expect(postBody.lot_number).toBe('FILT-Z')
  })

  it('suggests existing lot numbers and fills the input on selection', async () => {
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('add-lot-manual'))
    await user.click(screen.getByTestId('more-fields'))
    const lotInput = screen.getByPlaceholderText('e.g. L4021A')
    await user.click(lotInput)
    // The option now reads "LOT-A · <expiry>" — the date rides along so the
    // autofill is visibly sourced — so match the number rather than the whole
    // accessible name.
    const suggestion = await screen.findByRole('option', { name: /LOT-A/ })
    await user.click(suggestion)
    expect(lotInput).toHaveValue('LOT-A')
    expect(screen.queryByRole('option', { name: /LOT-A/ })).not.toBeInTheDocument()
  })

  it('deletes a lot through the confirm modal', async () => {
    let deleteCalled = false
    server.use(
      http.delete(`${BASE}/stock/1/lots/100/`, () => {
        deleteCalled = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await editLots(user)
    await user.click(screen.getAllByTestId('row-delete')[0])
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteCalled).toBe(true))
  })

  it('deletes the stock and navigates back to /inventory', async () => {
    let deleteCalled = false
    server.use(
      http.delete(`${BASE}/stock/1/`, () => {
        deleteCalled = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(await menuItem(user, 'Delete stock'))
    const dialog = screen.getByRole('dialog')
    // Confirm inside the dialog
    const confirmBtn = dialog.querySelectorAll('button')[1]
    await user.click(confirmBtn)
    await waitFor(() => expect(deleteCalled).toBe(true))
    await waitFor(() => expect(screen.getByText('Inventory home')).toBeInTheDocument())
    expect(screen.getByTestId('nav-type')).toHaveTextContent('REPLACE')
  })

  it('shows error toast when delete stock fails with a server error', async () => {
    server.use(http.delete(`${BASE}/stock/1/`, () => new HttpResponse(null, { status: 500 })))
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(await menuItem(user, 'Delete stock'))
    const dialog = screen.getByRole('dialog')
    const confirmBtn = dialog.querySelectorAll('button')[1]
    await user.click(confirmBtn)
    await waitFor(() => expect(screen.getByText(/Something went wrong/i)).toBeInTheDocument())
  })

  it('does not delete the stock offline: says so, nothing queued (#258)', async () => {
    await clear()
    server.use(mockNetworkError('delete', '/stock/1/'))
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(await menuItem(user, 'Delete stock'))
    const dialog = screen.getByRole('dialog')
    const confirmBtn = dialog.querySelectorAll('button')[1]
    await user.click(confirmBtn)
    expect(await screen.findByText('Action not available offline')).toBeInTheDocument()
    expect(await list()).toHaveLength(0)
    await clear()
  })

  it('renders depletion date and low-stock markup when present', async () => {
    const lowStock = {
      ...stock,
      estimated_depletion_date: '2026-05-06',
      daily_consumption_own: 2.5,
      stock_severity: 'low',
      quantity: 2,
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(lowStock)))
    renderDetail()
    await waitFor(() => expect(screen.getByTestId('depletion-date')).toBeInTheDocument())
    const depletion = screen.getByTestId('depletion-date')
    expect(depletion.className).toMatch(/stockDepletionWarn/)
  })

  it('paints the depletion date red when stock_severity is "critical"', async () => {
    const empty = {
      ...stock,
      quantity: 0,
      quantity_available: 0,
      stock_severity: 'critical',
      estimated_depletion_date: '2026-04-27',
      lots: [],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(empty)))
    renderDetail()
    await waitFor(() => expect(screen.getByTestId('depletion-date')).toBeInTheDocument())
    const depletion = screen.getByTestId('depletion-date')
    expect(depletion.className).toMatch(/stockDepletionDanger/)
  })

  it('shows an owner chip when the stock is shared with the current user', async () => {
    const sharedStock = { ...stock, is_owner: false, owner_display_name: 'alice' }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(sharedStock)))
    renderDetail()
    const section = await screen.findByTestId('owner-info')
    expect(section).toBeInTheDocument()
    expect(section).toHaveTextContent('Owner')
    expect(section).toHaveTextContent('alice')
    // Avatar initial rendered inside the chip
    expect(section).toHaveTextContent('A')
  })

  it('keeps the owner chip in its own section, separate from other recipients', async () => {
    // Owner is singular by definition. The "Propietario" section must
    // contain ONLY the owner; other recipients move to the sibling
    // "Shared with" section. Pre-fix the recipient case mashed both
    // under the same misleading title.
    const sharedStock = {
      ...stock,
      is_owner: false,
      owner_display_name: 'alice',
      shared_with_details: [
        // id=1 matches the viewer; id=4 is bob — only bob should appear in
        // the "Shared with" section.
        { id: 1, first_name: '', last_name: '', email: 'testuser@example.com' },
        { id: 4, first_name: 'Bob', last_name: '', email: 'bob@example.com' },
      ],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(sharedStock)))
    renderDetail()
    const ownerSection = await screen.findByTestId('owner-info')
    expect(ownerSection).toHaveTextContent('alice')
    expect(ownerSection).not.toHaveTextContent('Bob')
    const sharedSection = screen.getByTestId('shared-with-info')
    expect(sharedSection).toHaveTextContent('Bob')
    expect(sharedSection).not.toHaveTextContent('alice')
  })

  it('hides the "Shared with" section when the current user is the sole recipient', async () => {
    // No "other" recipients besides the viewer → the Shared-with section
    // would be empty, so it does not render at all. The owner chip stays.
    const sharedStock = {
      ...stock,
      is_owner: false,
      owner_display_name: 'alice',
      // id matches `defaultAuth.user.id` (= 1) → filtered out as "me".
      shared_with_details: [{ id: 1, first_name: '', last_name: '', email: 'testuser@example.com' }],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(sharedStock)))
    renderDetail()
    const ownerSection = await screen.findByTestId('owner-info')
    expect(ownerSection).toHaveTextContent('alice')
    expect(screen.queryByTestId('shared-with-info')).not.toBeInTheDocument()
  })

  it('renders the danger dot when stock_severity is "critical"', async () => {
    const empty = { ...stock, quantity: 0, quantity_available: 0, stock_severity: 'critical', lots: [] }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(empty)))
    const { container } = renderDetail()
    await screen.findByText('Water filter')
    expect(container.querySelector('[class*="dotDanger"]')).toBeInTheDocument()
  })

  it('shows every category of the viewer, in their order', async () => {
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ ...stock, my_groups: [2, 1] })),
      http.get(`${BASE}/stock-groups/`, () =>
        HttpResponse.json({
          results: [
            { id: 1, name: 'Household', display_order: 0 },
            { id: 2, name: 'Travel', display_order: 1 },
            { id: 3, name: 'Unused', display_order: 2 },
          ],
        }),
      ),
    )
    renderDetail()
    const pills = await screen.findByTestId('stock-categories')
    await waitFor(() => expect(pills.textContent).toBe('HouseholdTravel'))
  })

  it('shows no pill for a category that is not in the cache', async () => {
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ ...stock, my_groups: [9] })))
    renderDetail()
    await screen.findByText('Water filter')
    expect(screen.queryByTestId('stock-categories')).not.toBeInTheDocument()
  })

  it("does not show the owner's category to a recipient", async () => {
    const sharedStock = { ...stock, group: 1, my_groups: [], is_owner: false }
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json(sharedStock)),
      http.get(`${BASE}/stock-groups/`, () =>
        HttpResponse.json({ results: [{ id: 1, name: 'Owner Group', display_order: 0 }] }),
      ),
    )
    renderDetail()
    await screen.findByText('Water filter')
    expect(screen.queryByText('Owner Group')).not.toBeInTheDocument()
  })

  it('shows generic error state when the API fails with a non-404 status', async () => {
    server.use(http.get(`${BASE}/stock/1/`, () => new HttpResponse(null, { status: 500 })))
    renderDetail()
    await waitFor(() => expect(screen.getByText(/Could not load data/)).toBeInTheDocument())
  })

  it('shows error toast when add-lot fails with a server error', async () => {
    server.use(http.post(`${BASE}/stock/1/lots/`, () => new HttpResponse(null, { status: 500 })))
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('add-lot-manual'))
    await user.type(screen.getByPlaceholderText('0'), '3')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByText(/Something went wrong/i)).toBeInTheDocument())
  })

  it('shows error toast when delete lot fails with a server error', async () => {
    server.use(http.delete(`${BASE}/stock/1/lots/100/`, () => new HttpResponse(null, { status: 500 })))
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await editLots(user)
    await user.click(screen.getAllByTestId('row-delete')[0])
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.getByText(/Something went wrong/i)).toBeInTheDocument())
  })

  it('shows no recent consumption and does not ask for it: History covers it', async () => {
    const requests = vi.fn()
    server.use(
      http.get(`${BASE}/stock-consumptions/`, () => {
        requests()
        return HttpResponse.json({ results: [] })
      }),
    )
    renderDetail()
    await screen.findByText('Water filter')
    expect(screen.queryByRole('heading', { name: /Recent consumption/ })).not.toBeInTheDocument()
    expect(requests).not.toHaveBeenCalled()
  })

  // Lot highlight tri-state — derived in-page from each lot.expiry_date
  // via `lotExpirySeverity`. Today's clock is 2026-04-27 in the test
  // environment (matched by the hardcoded fixture dates below).
  it('marks a lot expired in the past as data-expiring="reached"', async () => {
    const past = {
      ...stock,
      lots: [{ id: 200, quantity: 3, expiry_date: '2026-04-20', lot_number: 'OLD' }],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(past)))
    renderDetail()
    const row = await screen.findByTestId('lot-row')
    expect(row).toHaveAttribute('data-expiring', 'reached')
  })

  it('marks a lot expiring within 30 days as data-expiring="soon"', async () => {
    const soon = {
      ...stock,
      lots: [{ id: 200, quantity: 3, expiry_date: daysFromNow(15), lot_number: 'NEXT' }],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(soon)))
    renderDetail()
    const row = await screen.findByTestId('lot-row')
    expect(row).toHaveAttribute('data-expiring', 'soon')
  })

  it('leaves a far-future lot as data-expiring="none"', async () => {
    const far = {
      ...stock,
      lots: [{ id: 200, quantity: 3, expiry_date: daysFromNow(60), lot_number: 'FAR' }],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(far)))
    renderDetail()
    const row = await screen.findByTestId('lot-row')
    expect(row).toHaveAttribute('data-expiring', 'none')
  })

  it('leaves a lot without expiry_date as data-expiring="none"', async () => {
    const unbounded = {
      ...stock,
      lots: [{ id: 200, quantity: 3, expiry_date: null, lot_number: '' }],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(unbounded)))
    renderDetail()
    const row = await screen.findByTestId('lot-row')
    expect(row).toHaveAttribute('data-expiring', 'none')
  })

  it('paints the header dot warning when stock_severity is "low"', async () => {
    const lowStock = { ...stock, stock_severity: 'low' }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(lowStock)))
    const { container } = renderDetail()
    await screen.findByText('Water filter')
    expect(container.querySelector('[class*="dotWarning"]')).toBeInTheDocument()
  })

  it('paints the header dot success when stock_severity is "ok"', async () => {
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(stock)))
    const { container } = renderDetail()
    await screen.findByText('Water filter')
    expect(container.querySelector('[class*="dotSuccess"]')).toBeInTheDocument()
  })

  // T167: header rendering — quantity_available, and the expired count on the
  // reason line below it (2026-11-18: no longer a suffix beside the total).
  it('header shows quantity_available, and the expired count on its own reason line', async () => {
    const withExpired = {
      ...stock,
      quantity: 18,
      quantity_available: 13,
      quantity_expired: 5,
      expiry_severity: 'reached',
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(withExpired)))
    const { container } = renderDetail()
    await screen.findByText('Water filter')
    // The qty span renders quantity_available (13), not the total (18).
    const qty = container.querySelector('[class*="stockQty"]')
    expect(qty.textContent).toMatch(/13/)
    expect(qty.textContent).not.toMatch(/18|expired/)
    const reason = within(screen.getByTestId('stock-reasons')).getByTestId('stock-reason')
    expect(reason).toHaveTextContent('5 expired')
    expect(reason).toHaveAttribute('data-kind', 'expiry')
    expect(reason).toHaveClass('reasonDanger')
  })

  it('header shows no reason line when nothing needs attention', async () => {
    const healthy = {
      ...stock,
      quantity_available: 10,
      quantity_expired: 0,
      stock_severity: 'ok',
      expiry_severity: 'none',
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(healthy)))
    renderDetail()
    await screen.findByText('Water filter')
    expect(screen.queryByTestId('stock-reasons')).not.toBeInTheDocument()
  })

  it("header leaves the agency's verdicts to the medicine section", async () => {
    const withSupplyProblem = {
      ...stock,
      quantity_available: 10,
      regulatory: { fetch_status: 'ok', fetched_at: '2026-11-10T01:00:00Z', supply_severity: 'danger' },
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(withSupplyProblem)))
    renderDetail()
    await screen.findByText('Water filter')
    expect(screen.queryByTestId('stock-reasons')).not.toBeInTheDocument()
  })

  // T167: per-lot expiry date tint + line-through on expired lot qty.
  it('tints the lot expiry date span for a soon-expiring lot', async () => {
    const soonLot = {
      ...stock,
      lots: [{ id: 200, quantity: 3, expiry_date: daysFromNow(15), lot_number: 'NEXT' }],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(soonLot)))
    renderDetail()
    const row = await screen.findByTestId('lot-row')
    const dateSpan = row.querySelector('[class*="cardLotExpiry"]')
    expect(dateSpan).not.toBeNull()
    expect(dateSpan.getAttribute('class')).toContain('iconWarning')
  })

  it('applies line-through to the qty span of an expired (reached) lot', async () => {
    const past = {
      ...stock,
      lots: [{ id: 200, quantity: 3, expiry_date: '2026-04-20', lot_number: 'OLD' }],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(past)))
    renderDetail()
    const row = await screen.findByTestId('lot-row')
    const qtySpan = row.querySelector('[class*="cardLotQty"]')
    expect(qtySpan).not.toBeNull()
    expect(qtySpan.getAttribute('class')).toContain('cardLotQtyExpired')
  })

  // Per-lot icon tint — derived from each lot.expiry_date (mirrors the
  // data-expiring attribute). The package icon is the first <svg> inside
  // the lot row; we walk via its <use href="#i-package"> to be unambiguous.
  it('tints the package icon iconDanger for a lot in the past', async () => {
    const past = {
      ...stock,
      lots: [{ id: 200, quantity: 3, expiry_date: '2026-04-20', lot_number: 'OLD' }],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(past)))
    renderDetail()
    const row = await screen.findByTestId('lot-row')
    const svg = row.querySelector('svg use[href="#i-package"]').parentElement
    expect(svg.getAttribute('class') ?? '').toContain('iconDanger')
  })

  it('tints the package icon iconWarning for a lot expiring within 30 days', async () => {
    const soonLot = {
      ...stock,
      lots: [{ id: 200, quantity: 3, expiry_date: daysFromNow(15), lot_number: 'NEXT' }],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(soonLot)))
    renderDetail()
    const row = await screen.findByTestId('lot-row')
    const svg = row.querySelector('svg use[href="#i-package"]').parentElement
    expect(svg.getAttribute('class') ?? '').toContain('iconWarning')
  })

  it('leaves the package icon untinted for a far-future lot', async () => {
    const far = {
      ...stock,
      lots: [{ id: 200, quantity: 3, expiry_date: daysFromNow(60), lot_number: 'FAR' }],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(far)))
    renderDetail()
    const row = await screen.findByTestId('lot-row')
    const svg = row.querySelector('svg use[href="#i-package"]').parentElement
    const cls = svg.getAttribute('class') ?? ''
    expect(cls).not.toContain('iconDanger')
    expect(cls).not.toContain('iconWarning')
  })

  it('renders the shared-with chips when the owner has shared the stock', async () => {
    const ownedShared = {
      ...stock,
      shared_with_details: [{ id: 20, first_name: 'Bob', last_name: 'Smith', email: 'bob@example.com' }],
    }
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(ownedShared)))
    renderDetail()
    const block = await screen.findByTestId('shared-with-info')
    expect(within(block).getByText('Shared with')).toBeInTheDocument()
    // Post-T197: read-only chips render the display label (fullName).
    expect(within(block).getByText('Bob Smith')).toBeInTheDocument()
  })

  // ── Grouped lot list (T027) ───────────────────────────────────────────────

  const serializedStock = (overrides = {}) => ({
    ...stock,
    lots: [
      {
        id: 200,
        quantity: 1,
        expiry_date: daysFromNow(120),
        lot_number: 'LOT-S',
        serial_number: 'SN-1',
        created_at: '2026-04-17T10:00:00Z',
        updated_at: '2026-04-17T10:00:00Z',
      },
      {
        id: 201,
        quantity: 1,
        expiry_date: daysFromNow(120),
        lot_number: 'LOT-S',
        serial_number: 'SN-2',
        created_at: '2026-04-17T11:00:00Z',
        updated_at: '2026-04-17T11:00:00Z',
      },
    ],
    ...overrides,
  })

  const useStockResponse = (payload) => server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(payload)))

  it('collapses lots sharing lot number and expiry into one row with the summed quantity', async () => {
    useStockResponse(serializedStock())
    renderDetail()
    await screen.findByText('Water filter')

    const rows = screen.getAllByTestId('lot-row')
    expect(rows).toHaveLength(1)
    expect(within(rows[0]).getByText(/2 u/)).toBeInTheDocument()
    // The box count lives on the expander, not as a caption in the lot pill.
    expect(within(within(rows[0]).getByTestId('group-expander')).getByText('2')).toBeInTheDocument()
  })

  it('names the pack expander starting with the count it shows (WCAG 2.5.3)', async () => {
    useStockResponse(serializedStock())
    renderDetail()
    await screen.findByText('Water filter')
    expect(screen.getByTestId('group-expander')).toHaveAccessibleName('2 packs: show them one by one')
  })

  it('expands a group to show each box by its serial', async () => {
    useStockResponse(serializedStock())
    const { user } = renderDetail()
    await screen.findByText('Water filter')

    expect(screen.queryByTestId('pack-row')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('group-expander'))

    const packs = screen.getAllByTestId('pack-row')
    expect(packs).toHaveLength(2)
    // The expanded rows list packs, so the serial stands alone — no prefix.
    expect(screen.getByText('SN-1')).toBeInTheDocument()
    expect(screen.getByText('SN-2')).toBeInTheDocument()
  })

  it('deletes the box the user picked, not the first of the group', async () => {
    let deletedId = null
    useStockResponse(serializedStock())
    server.use(
      http.delete(`${BASE}/stock/1/lots/:lotId/`, ({ params }) => {
        deletedId = params.lotId
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await editLots(user)
    await user.click(screen.getByTestId('group-expander'))

    const secondPack = screen.getAllByTestId('pack-row')[1]
    await user.click(within(secondPack).getByTestId('row-delete'))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(deletedId).toBe('201'))
  })

  it('names the pack in the delete confirmation', async () => {
    useStockResponse(serializedStock())
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await editLots(user)
    await user.click(screen.getByTestId('group-expander'))

    const firstPack = screen.getAllByTestId('pack-row')[0]
    await user.click(within(firstPack).getByTestId('row-delete'))
    // Scoped to the dialog: the pack row on the page also mentions the serial.
    expect(within(screen.getByRole('dialog')).getByText(/serial SN-1/i)).toBeInTheDocument()
  })

  it('keeps lots with the same lot number but different expiry as separate rows', async () => {
    useStockResponse(
      serializedStock({
        lots: [
          { id: 300, quantity: 1, expiry_date: daysFromNow(60), lot_number: 'LOT-X', updated_at: 'x' },
          { id: 301, quantity: 1, expiry_date: daysFromNow(120), lot_number: 'LOT-X', updated_at: 'x' },
        ],
      }),
    )
    renderDetail()
    await screen.findByText('Water filter')

    expect(screen.getAllByTestId('lot-row')).toHaveLength(2)
    expect(screen.queryByTestId('group-expander')).not.toBeInTheDocument()
  })

  it('renders a single unserialized lot exactly as before, with its own delete button in edit mode', async () => {
    const { user } = renderDetail()
    await screen.findByText('Water filter')

    // The default fixture has two distinct lots, neither grouped nor split.
    expect(screen.getAllByTestId('lot-row')).toHaveLength(2)
    expect(screen.queryByTestId('group-expander')).not.toBeInTheDocument()
    expect(screen.queryByTestId('row-delete')).not.toBeInTheDocument()
    await editLots(user)
    expect(screen.getAllByTestId('row-delete')).toHaveLength(2)
  })

  it('the lots toggle reads «Done» while editing and hides the deletes again', async () => {
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await editLots(user)
    const done = screen.getByRole('button', { name: 'Done: Lots' })
    expect(done).toHaveAttribute('aria-controls', 'stock-lots')
    await user.click(done)
    expect(screen.queryByTestId('row-delete')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit: Lots' })).toBeInTheDocument()
  })

  // ── Consume one unit from the header card ────────────────────────────────

  it('offers a consume button on the stock card', async () => {
    renderDetail()
    await screen.findByText('Water filter')

    expect(screen.getByTestId('consume-one')).toBeInTheDocument()
  })

  it('hides the consume button when there is nothing left to consume', async () => {
    // A button that could only fail is worse than no button.
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ ...stock, quantity: 0, quantity_available: 0, lots: [] })),
    )
    renderDetail()
    await screen.findByText('Water filter')

    expect(screen.queryByTestId('consume-one')).not.toBeInTheDocument()
  })

  it('opens the pack picker instead of consuming blindly', async () => {
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('consume-one'))

    // LotPickerModal asks which lot first — the fixture has two. Scope the
    // lookup to the dialog: "LOT-A" also labels a row in the page behind it.
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('LOT-A')).toBeInTheDocument()
  })

  it('still offers the lots offline: a consumption can be queued', async () => {
    reachableRef.current = false
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('consume-one'))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  // ── Scan to prefill (T028) ────────────────────────────────────────────────

  const GS = '\u001d'
  const GTIN = '09506000134376'
  const yymmdd = (iso) => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10)
  const futureIso = daysFromNow(200)
  const pastIso = daysFromNow(-30)
  const fullPayload = `01${GTIN}17${yymmdd(futureIso)}10LOT-SCAN${GS}21SN-NEW`

  const openScanner = async (user) => {
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('add-lot-scan'))
    await user.click(await screen.findByTestId('stub-decode'))
  }

  const captureCreateLot = () => {
    const captured = { body: null, calls: 0 }
    server.use(
      http.post(`${BASE}/stock/1/lots/`, async ({ request }) => {
        captured.calls += 1
        captured.body = await request.json()
        return HttpResponse.json({ id: 900, quantity: 1 }, { status: 201 })
      }),
    )
    return captured
  }

  it('does not offer the camera when the scanner cannot work', async () => {
    scannerAvailableRef.current = false
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    expect(screen.getByTestId('add-lot-manual')).toBeInTheDocument()
    expect(screen.queryByTestId('add-lot-scan')).not.toBeInTheDocument()
  })

  it('fills quantity, expiry, lot number and the serial chip from a scan', async () => {
    payloadRef.current = fullPayload
    const { user } = renderDetail()
    await openScanner(user)

    expect(screen.getByPlaceholderText('0')).toHaveValue(1)
    expect(screen.getByDisplayValue(futureIso)).toBeInTheDocument()
    expect(screen.getByDisplayValue('LOT-SCAN')).toBeInTheDocument()
    expect(screen.getByTestId('serial-input')).toHaveValue('SN-NEW')
    // An accepted read closes the camera.
    expect(screen.queryByTestId('scanner')).not.toBeInTheDocument()
  })

  it('posts the serial and the raw payload when the scan is confirmed', async () => {
    payloadRef.current = fullPayload
    const captured = captureCreateLot()
    const { user } = renderDetail()
    await openScanner(user)
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(captured.body).not.toBeNull())
    expect(captured.body).toMatchObject({
      quantity: 1,
      lot_number: 'LOT-SCAN',
      expiry_date: futureIso,
      serial_number: 'SN-NEW',
      raw_scan: fullPayload,
    })
  })

  it('drops the serial from the submitted body when the chip is cleared', async () => {
    payloadRef.current = fullPayload
    const captured = captureCreateLot()
    const { user } = renderDetail()
    await openScanner(user)
    await user.clear(screen.getByTestId('serial-input'))
    expect(screen.getByTestId('serial-input')).toHaveValue('')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(captured.body).not.toBeNull())
    expect(captured.body.serial_number).toBe('')
    // The payload survives: clearing the chip says "do not track this as one
    // physical pack", not "forget the scan". The GTIN inside is the only
    // record of which product this is.
    expect(captured.body.raw_scan).toBe(fullPayload)
  })

  // ── Product identity reconciliation (T033) ────────────────────────────────

  const noSerialPayload = `01${GTIN}17${yymmdd(futureIso)}10LOT-NOSER`

  const capturePatch = () => {
    const captured = { body: null, calls: 0 }
    server.use(
      http.patch(`${BASE}/stock/1/`, async ({ request }) => {
        captured.calls += 1
        captured.body = await request.json()
        return HttpResponse.json({ ...stock, ...captured.body })
      }),
    )
    return captured
  }

  const stockWith = (extra) => server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ ...stock, ...extra })))

  it('stores the payload of a scanned code that carries no serial', async () => {
    // The regression this fixes: `rawScan` used to be sent only when the code
    // had an AI 21, so a serial-less pack lost its GTIN forever.
    payloadRef.current = noSerialPayload
    const captured = captureCreateLot()
    const { user } = renderDetail()
    await openScanner(user)
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(captured.body).not.toBeNull())
    expect(captured.body.serial_number).toBe('')
    expect(captured.body.raw_scan).toBe(noSerialPayload)
  })

  it('sends an empty payload for a hand-typed lot', async () => {
    const captured = captureCreateLot()
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('add-lot-manual'))
    await user.type(screen.getByPlaceholderText('0'), '3')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(captured.body).not.toBeNull())
    expect(captured.body.raw_scan).toBe('')
  })

  it('prefills the quantity from the product default, and leaves it empty without one', async () => {
    stockWith({ default_lot_quantity: 5 })
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('add-lot-manual'))
    expect(screen.getByPlaceholderText('0')).toHaveValue(5)
  })

  it('does not let a scan overwrite the prefilled quantity', async () => {
    stockWith({ default_lot_quantity: 5 })
    payloadRef.current = fullPayload
    const { user } = renderDetail()
    await openScanner(user)

    // Without a default the scan sets 1; with one, the preference wins.
    expect(screen.getByPlaceholderText('0')).toHaveValue(5)
  })

  it('assigns both values with no prompt when the product knows nothing', async () => {
    payloadRef.current = fullPayload
    const lot = captureCreateLot()
    const patch = capturePatch()
    const { user } = renderDetail()
    await openScanner(user)
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(patch.body).not.toBeNull())
    expect(patch.body).toEqual({ gtin: GTIN, default_lot_quantity: 1 })
    expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument()
    expect(lot.calls).toBe(1)
  })

  it('issues no PATCH at all when everything already matches', async () => {
    stockWith({ gtin: GTIN, default_lot_quantity: 5 })
    payloadRef.current = fullPayload
    const lot = captureCreateLot()
    const patch = capturePatch()
    const { user } = renderDetail()
    await openScanner(user)
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(lot.calls).toBe(1))
    expect(patch.calls).toBe(0)
    expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument()
  })

  it('asks before redefining a differing quantity, and writes it when accepted', async () => {
    stockWith({ gtin: GTIN, default_lot_quantity: 10 })
    payloadRef.current = fullPayload
    const lot = captureCreateLot()
    const patch = capturePatch()
    const { user } = renderDetail()
    await openScanner(user)
    const qty = screen.getByPlaceholderText('0')
    await user.clear(qty)
    await user.type(qty, '6')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByTestId('stock-values-confirm')).toBeInTheDocument()
    expect(lot.calls).toBe(0)
    await user.click(screen.getByTestId('stock-values-update'))

    await waitFor(() => expect(patch.body).not.toBeNull())
    expect(patch.body).toEqual({ default_lot_quantity: 6 })
    expect(lot.calls).toBe(1)
  })

  it('creates the lot and writes nothing when the change is declined', async () => {
    stockWith({ gtin: GTIN, default_lot_quantity: 10 })
    payloadRef.current = fullPayload
    const lot = captureCreateLot()
    const patch = capturePatch()
    const { user } = renderDetail()
    await openScanner(user)
    const qty = screen.getByPlaceholderText('0')
    await user.clear(qty)
    await user.type(qty, '6')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await user.click(await screen.findByTestId('stock-values-keep'))

    await waitFor(() => expect(lot.calls).toBe(1))
    expect(patch.calls).toBe(0)
  })

  it('hands the form back with everything in it when the lot fails after the prompt', async () => {
    // The prompt holds the form's submit promise open until the user answers.
    // If the save then fails, rejecting is what keeps the typed values on
    // screen — resolving would clear a form whose lot was never created.
    stockWith({ gtin: GTIN, default_lot_quantity: 10 })
    payloadRef.current = fullPayload
    server.use(http.post(`${BASE}/stock/1/lots/`, () => new HttpResponse(null, { status: 500 })))
    const { user } = renderDetail()
    await openScanner(user)
    const qty = screen.getByPlaceholderText('0')
    await user.clear(qty)
    await user.type(qty, '6')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await user.click(await screen.findByTestId('stock-values-update'))

    await waitFor(() => expect(screen.getByText(/Something went wrong/i)).toBeInTheDocument())
    expect(screen.getByPlaceholderText('0')).toHaveValue(6)
  })

  it('reconciles a hand-typed lot too, without touching the stored GTIN', async () => {
    stockWith({ gtin: GTIN, default_lot_quantity: 10 })
    const lot = captureCreateLot()
    const patch = capturePatch()
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('add-lot-manual'))
    const qty = screen.getByPlaceholderText('0')
    await user.clear(qty)
    await user.type(qty, '6')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await user.click(await screen.findByTestId('stock-values-update'))
    await waitFor(() => expect(patch.body).not.toBeNull())
    // Only the quantity: a typed lot carries no product code.
    expect(patch.body).toEqual({ default_lot_quantity: 6 })
    expect(lot.calls).toBe(1)
  })

  it('fills a blank field silently while a set one matches', async () => {
    stockWith({ gtin: GTIN, default_lot_quantity: null })
    payloadRef.current = fullPayload
    const patch = capturePatch()
    const { user } = renderDetail()
    await openScanner(user)
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(patch.body).not.toBeNull())
    expect(patch.body).toEqual({ default_lot_quantity: 1 })
    expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument()
  })

  it('creates the lot even when the product update is rejected', async () => {
    payloadRef.current = fullPayload
    const lot = captureCreateLot()
    server.use(http.patch(`${BASE}/stock/1/`, () => HttpResponse.json({ detail: 'nope' }, { status: 500 })))
    const { user } = renderDetail()
    await openScanner(user)
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(lot.calls).toBe(1))
  })

  it('never offers the product update to a guest', async () => {
    stockWith({ is_owner: false, gtin: GTIN, default_lot_quantity: 10 })
    payloadRef.current = fullPayload
    const lot = captureCreateLot()
    const patch = capturePatch()
    const { user } = renderDetail()
    await openScanner(user)
    const qty = screen.getByPlaceholderText('0')
    await user.clear(qty)
    await user.type(qty, '6')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(lot.calls).toBe(1))
    expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument()
    expect(patch.calls).toBe(0)
  })

  it('keeps the camera open and explains an unrecognised code', async () => {
    payloadRef.current = 'this is not a barcode'
    const { user } = renderDetail()
    await openScanner(user)

    expect(screen.getByTestId('scanner')).toBeInTheDocument()
    expect(screen.getByTestId('scan-notice')).toHaveTextContent('Code not recognised')
    // Nothing opens behind the camera: an unreadable code fills no form.
    expect(screen.queryByPlaceholderText('0')).not.toBeInTheDocument()
  })

  it('refuses to add an expired pack', async () => {
    payloadRef.current = `01${GTIN}17${yymmdd(pastIso)}10OLD-LOT${GS}21SN-OLD`
    const captured = captureCreateLot()
    const { user } = renderDetail()
    await openScanner(user)

    expect(screen.getByTestId('scan-blocker')).toHaveTextContent(/expired/i)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(captured.calls).toBe(0)
  })

  it('refuses to add a pack whose serial is already in the stock', async () => {
    useStockResponse(serializedStock())
    payloadRef.current = `01${GTIN}17${yymmdd(futureIso)}10LOT-S${GS}21SN-1`
    const captured = captureCreateLot()
    const { user } = renderDetail()
    await openScanner(user)

    expect(screen.getByTestId('scan-blocker')).toHaveTextContent(/already registered/i)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(captured.calls).toBe(0)
  })

  it('fills only what a partial payload carries, leaving the rest alone', async () => {
    payloadRef.current = `10LOT-ONLY`
    const { user } = renderDetail()
    await openScanner(user)

    expect(screen.getByDisplayValue('LOT-ONLY')).toBeInTheDocument()
    // The code says nothing about the expiry, so the field stays empty.
    expect(document.querySelector('input[type="date"]')).toHaveValue('')
    expect(screen.getByPlaceholderText('0')).toHaveValue(1)
    expect(screen.queryByTestId('serial-input')).not.toBeInTheDocument()
    expect(screen.queryByTestId('scan-blocker')).not.toBeInTheDocument()
  })

  // ── Offline and empty-state guards ───────────────────────────────────────

  it('refuses to open the picker for a stock the server says has no lots', async () => {
    useStockResponse({ ...stock, lots: [] })
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('consume-one'))

    expect(await screen.findByText('Not enough stock (1 needed, 0 available).')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('refuses to add a lot when the network drops with the form already open', async () => {
    const captured = captureCreateLot()
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    // Opening the form has its own guard, so the only way to reach the one
    // inside the submit handler is to lose the network while it is open.
    await user.click(screen.getByTestId('add-lot-manual'))
    reachableRef.current = false
    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '2' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findAllByText(/not available offline/i)).not.toHaveLength(0)
    expect(captured.calls).toBe(0)
  })

  it('marks the pack delete button unavailable when the connection drops while editing, and refuses the click', async () => {
    useStockResponse(serializedStock())
    const { user, rerender } = renderDetail()
    await screen.findByText('Water filter')
    await editLots(user)
    // Offline the lots cannot enter edit mode; the deletes can still be on
    // screen if the connection goes while editing. The page re-renders when
    // reachability changes (`useServerReachable`); the rerender stands in.
    reachableRef.current = false
    rerender(detailRoutes())
    await user.click(screen.getByTestId('group-expander'))

    const del = within(screen.getAllByTestId('pack-row')[0]).getByRole('button')
    expect(del).toHaveAttribute('aria-disabled', 'true')
    expect(del).toHaveAttribute('title', 'This section is not available offline.')
    await user.click(del)

    expect(await screen.findAllByText(/not available offline/i)).not.toHaveLength(0)
    // No confirmation either: the action never got far enough to ask.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('collapses an expanded group when the expander is pressed again', async () => {
    useStockResponse(serializedStock())
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('group-expander'))
    expect(screen.getAllByTestId('pack-row')).toHaveLength(2)

    await user.click(screen.getByTestId('group-expander'))
    expect(screen.queryAllByTestId('pack-row')).toHaveLength(0)
  })

  it('labels a box with no serial inside an expanded group', async () => {
    useStockResponse({
      ...stock,
      lots: [
        {
          id: 300,
          quantity: 1,
          expiry_date: daysFromNow(90),
          lot_number: 'LOT-X',
          serial_number: 'SN-X',
          updated_at: '2026-04-17T10:00:00Z',
        },
        {
          id: 301,
          quantity: 3,
          expiry_date: daysFromNow(90),
          lot_number: 'LOT-X',
          serial_number: '',
          updated_at: '2026-04-17T10:00:00Z',
        },
      ],
    })
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('group-expander'))

    const rows = screen.getAllByTestId('pack-row')
    expect(within(rows[0]).getByText('SN-X')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Unidentified units')).toBeInTheDocument()
  })

  it('keeps an expiry blocker when the serial chip is cleared', async () => {
    payloadRef.current = `01${GTIN}17${yymmdd(pastIso)}10OLD-LOT${GS}21SN-OLD`
    const { user } = renderDetail()
    await openScanner(user)
    expect(screen.getByTestId('scan-blocker')).toHaveTextContent(/expired/i)

    // Clearing the serial only answers the duplicate-serial objection. The
    // pack is still out of date, so the blocker must survive.
    await user.clear(screen.getByTestId('serial-input'))
    expect(screen.getByTestId('serial-input')).toHaveValue('')
    expect(screen.getByTestId('scan-blocker')).toHaveTextContent(/expired/i)
  })

  it('reads zero when the payload carries neither quantity field', async () => {
    useStockResponse({ ...stock, quantity: undefined, quantity_available: undefined })
    renderDetail()
    await screen.findByText('Water filter')

    expect(screen.getByText(/0 total/)).toBeInTheDocument()
    expect(screen.queryByTestId('consume-one')).not.toBeInTheDocument()
  })

  it('marks the depletion date as an estimate when the server says so', async () => {
    useStockResponse({
      ...stock,
      estimated_depletion_date: daysFromNow(45),
      depletion_is_estimated: true,
    })
    renderDetail()
    await screen.findByText('Water filter')

    const span = screen.getByTestId('depletion-date')
    expect(span).toHaveAttribute('title', 'Estimated from past usage')
    expect(span.querySelector('svg use[href="#i-equal-approximately"]')).not.toBeNull()
  })

  it('cancel in the add-lot form closes it and clears the qty input', async () => {
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('add-lot-manual'))
    const qty = screen.getByPlaceholderText('0')
    await user.type(qty, '7')
    expect(qty).toHaveValue(7)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    // Form is gone and re-opening it shows an empty qty (state was reset).
    expect(screen.queryByPlaceholderText('0')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('add-lot-manual'))
    expect(screen.getByPlaceholderText('0')).toHaveValue(null)
  })

  // ── National code from a scanned AI 712 (T112) ────────────────────────────
  // A pack coded with the manufacturer's own GTIN carries its Spanish CN in
  // AI 712 (7 digits with the check digit); the reconcile treats it like the GTIN.

  const cnPayload = (cn7) => `01${GTIN}17${yymmdd(futureIso)}10LOT-CN${GS}712${cn7}`

  it('fills a blank national code from AI 712 without asking', async () => {
    stockWith({ gtin: GTIN, default_lot_quantity: 1, national_code: '' })
    payloadRef.current = cnPayload('6614266')
    captureCreateLot()
    const patch = capturePatch()
    const { user } = renderDetail()
    await openScanner(user)
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(patch.body).not.toBeNull())
    expect(patch.body).toEqual({ national_code: '661426' })
    expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument()
  })

  it('asks before replacing a different national code, and sends it when accepted', async () => {
    stockWith({ gtin: GTIN, default_lot_quantity: 1, national_code: '728514' })
    payloadRef.current = cnPayload('6614266')
    const lot = captureCreateLot()
    const patch = capturePatch()
    const { user } = renderDetail()
    await openScanner(user)
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const row = await screen.findByTestId('stock-values-row')
    expect(row).toHaveTextContent('National code (CN)')
    expect(within(row).getByTestId('stock-values-current')).toHaveTextContent('728514')
    expect(within(row).getByTestId('stock-values-next')).toHaveTextContent('661426')
    await user.click(screen.getByTestId('stock-values-update'))

    await waitFor(() => expect(patch.body).not.toBeNull())
    expect(patch.body).toEqual({ national_code: '661426' })
    expect(lot.calls).toBe(1)
  })
})

describe('StockDetailPage — pin control', () => {
  beforeEach(() => {
    reachableRef.current = true
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json(stock)),
      http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json({ results: [] })),
      http.get(`${BASE}/stock-groups/`, () => HttpResponse.json({ results: [] })),
      http.get(`${BASE}/stock/`, () => HttpResponse.json({ results: [stock] })),
    )
  })

  /** Seed the list endpoint with `count` pinned stocks other than this one. */
  const mockOtherPinned = (count) =>
    server.use(
      http.get(`${BASE}/stock/`, () =>
        HttpResponse.json({
          results: [
            stock,
            ...Array.from({ length: count }, (_, i) => ({ ...stock, id: 100 + i, name: `P${i}`, is_pinned: true })),
          ],
        }),
      ),
    )

  it('offers the pin control, unpinned by default', async () => {
    renderDetail()
    const pin = await screen.findByTestId('pin-toggle')
    expect(pin).toHaveAttribute('data-pinned', 'false')
    expect(pin).toHaveAttribute('aria-pressed', 'false')
  })

  it('reflects a stock that is already pinned', async () => {
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ ...stock, is_pinned: true })))
    renderDetail()
    const pin = await screen.findByTestId('pin-toggle')
    expect(pin).toHaveAttribute('data-pinned', 'true')
    expect(pin).toHaveAttribute('aria-pressed', 'true')
  })

  it('pins the stock and flips the control', async () => {
    // The mock has to remember the pin: the mutation invalidates the stock
    // queries, so a handler that always answered `is_pinned: false` would
    // refetch the flag straight back off and the assertion would race.
    let posted = false
    let pinned = false
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ ...stock, is_pinned: pinned })),
      http.post(`${BASE}/stock/1/pin/`, () => {
        posted = true
        pinned = true
        return HttpResponse.json({ ...stock, is_pinned: true })
      }),
    )
    const { user } = renderDetail()
    await user.click(await screen.findByTestId('pin-toggle'))

    await waitFor(() => expect(posted).toBe(true))
    await waitFor(() => expect(screen.getByTestId('pin-toggle')).toHaveAttribute('data-pinned', 'true'))
  })

  it('unpins a pinned stock', async () => {
    let deleted = false
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ ...stock, is_pinned: true })),
      http.delete(`${BASE}/stock/1/pin/`, () => {
        deleted = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByTestId('pin-toggle')).toHaveAttribute('data-pinned', 'true'))
    await user.click(screen.getByTestId('pin-toggle'))
    await waitFor(() => expect(deleted).toBe(true))
  })

  it('has no limit: a fifth product can be pinned', async () => {
    mockOtherPinned(4)
    let posted = false
    server.use(
      http.post(`${BASE}/stock/1/pin/`, () => {
        posted = true
        return HttpResponse.json({ ...stock, is_pinned: true })
      }),
    )
    const { user } = renderDetail()
    const pin = await screen.findByTestId('pin-toggle')
    expect(pin).toHaveAttribute('aria-disabled', 'false')
    await user.click(pin)
    await waitFor(() => expect(posted).toBe(true))
  })

  it('reports an unexpected server failure with the generic error toast', async () => {
    // Not offline: a 500 must still tell the user something
    // rather than failing silently.
    server.use(http.post(`${BASE}/stock/1/pin/`, () => new HttpResponse(null, { status: 500 })))
    const { user } = renderDetail()
    await user.click(await screen.findByTestId('pin-toggle'))
    expect(await screen.findByText(/something went wrong|could not|error/i)).toBeInTheDocument()
    expect(screen.getByTestId('pin-toggle')).toHaveAttribute('data-pinned', 'false')
  })

  it('refuses offline without firing the request', async () => {
    reachableRef.current = false
    let posted = false
    server.use(
      http.post(`${BASE}/stock/1/pin/`, () => {
        posted = true
        return HttpResponse.json({ ...stock, is_pinned: true })
      }),
    )
    const { user } = renderDetail()
    const pin = await screen.findByTestId('pin-toggle')
    expect(pin).toHaveAttribute('aria-disabled', 'true')

    await user.click(pin)
    expect(await screen.findByText(/not available offline/i)).toBeInTheDocument()
    expect(posted).toBe(false)
  })

  it('reports a connection lost between render and click', async () => {
    // `reachable` is still true, so the guard lets the click through and the
    // request itself fails — the branch that makes the OfflineError catch
    // live code rather than decoration.
    server.use(mockNetworkError('post', '/stock/1/pin/'))
    const { user } = renderDetail()
    await user.click(await screen.findByTestId('pin-toggle'))
    expect(await screen.findByText(/not available offline/i)).toBeInTheDocument()
  })
})

describe('StockDetailPage — official-name offer (T112)', () => {
  const OFFICIAL = 'FIASP 100 UNIDADES/ML PUMPCART SOLUCION INYECTABLE EN CARTUCHO'

  const summary = (over = {}) => ({
    source: 'aemps',
    code: '728514',
    display_name: 'AEMPS (CIMA)',
    attribution: 'Agencia Española de Medicamentos y Productos Sanitarios (AEMPS) — CIMA',
    language: 'es',
    official_name: OFFICIAL,
    fetch_status: 'ok',
    fetched_at: '2026-11-10T01:00:00Z',
    marketed: true,
    status: 'authorised',
    supply_severity: 'danger',
    name_offer_pending: true,
    ...over,
  })

  /**
   * A server that remembers the answer: the POST flips the flag (and the name,
   * when accepted) and every later GET returns that state. A static handler
   * would let the post-mutation refetch bring the offer back.
   */
  const serve = (over = {}, regulatoryOver = {}) => {
    const state = { stock: { ...stock, ...over, regulatory: summary(regulatoryOver) }, answers: [] }
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json(state.stock)),
      http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json({ results: [] })),
      http.get(`${BASE}/stock-groups/`, () => HttpResponse.json({ results: [] })),
      http.get(`${BASE}/stock/`, () => HttpResponse.json({ results: [state.stock] })),
      http.post(`${BASE}/stock/1/regulatory/name-offer/`, async ({ request }) => {
        const { accept } = await request.json()
        state.answers.push(accept)
        state.stock = {
          ...state.stock,
          name: accept ? OFFICIAL : state.stock.name,
          regulatory: { ...state.stock.regulatory, name_offer_pending: false },
        }
        return HttpResponse.json(state.stock)
      }),
    )
    return state
  }

  beforeEach(() => {
    reachableRef.current = true
  })

  it('asks with the current and the official name', async () => {
    serve()
    renderDetail()
    expect(await screen.findByText('Use the official name?')).toBeInTheDocument()
    expect(screen.getByText(/according to AEMPS \(CIMA\)/)).toBeInTheDocument()
    const row = screen.getByTestId('stock-values-row')
    expect(row).toHaveTextContent('Name')
    expect(within(row).getByTestId('stock-values-current')).toHaveTextContent('Water filter')
    expect(within(row).getByTestId('stock-values-next')).toHaveTextContent(OFFICIAL)
  })

  it('accepting renames the stock and the offer does not come back', async () => {
    const state = serve()
    const { user } = renderDetail()
    await user.click(await screen.findByTestId('stock-values-update'))

    await waitFor(() => expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument())
    expect(state.answers).toEqual([true])
    // Twice once renamed: the header now carries it, next to the medicine
    // information section that always shows the official name.
    await waitFor(() => expect(screen.getAllByText(OFFICIAL)).toHaveLength(2))
    expect(screen.queryByText('Water filter')).not.toBeInTheDocument()
  })

  it('keeping the name answers no and the offer does not come back', async () => {
    const state = serve()
    const { user } = renderDetail()
    await user.click(await screen.findByTestId('stock-values-keep'))

    await waitFor(() => expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument())
    expect(state.answers).toEqual([false])
    expect(screen.getByText('Water filter')).toBeInTheDocument()
  })

  it.each(['pending', 'error', 'not_found'])('does not ask while the fetch is %s', async (fetchStatus) => {
    serve({}, { fetch_status: fetchStatus })
    renderDetail()
    await screen.findByText('Water filter')
    expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument()
  })

  it('never asks a guest', async () => {
    serve({ is_owner: false })
    renderDetail()
    await screen.findByText('Water filter')
    expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument()
  })

  it('waits offline, since the answer is not queueable', async () => {
    reachableRef.current = false
    serve()
    renderDetail()
    await screen.findByText('Water filter')
    expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument()
  })

  it('answers no by itself when the names already match', async () => {
    const state = serve({ name: OFFICIAL })
    renderDetail()
    await waitFor(() => expect(state.answers).toEqual([false]))
    expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument()
  })

  it('closing with Escape answers nothing and hides the offer for this visit', async () => {
    const state = serve()
    renderDetail()
    await screen.findByTestId('stock-values-confirm')
    fireEvent.keyDown(document, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument())
    expect(state.answers).toEqual([])
  })

  it('a dropped connection on answer hides the offer without an error toast', async () => {
    serve()
    server.use(mockNetworkError('post', '/stock/1/regulatory/name-offer/'))
    const { user } = renderDetail()
    await user.click(await screen.findByTestId('stock-values-update'))

    await waitFor(() => expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a refused answer is reported and the offer hidden', async () => {
    serve()
    server.use(
      http.post(`${BASE}/stock/1/regulatory/name-offer/`, () =>
        HttpResponse.json({ detail: 'Nope.' }, { status: 400 }),
      ),
    )
    const { user } = renderDetail()
    await user.click(await screen.findByTestId('stock-values-update'))

    expect(await screen.findByText('Nope.')).toBeInTheDocument()
    expect(screen.queryByTestId('stock-values-confirm')).not.toBeInTheDocument()
  })

  it('waits for an open lot question and asks afterwards', async () => {
    // The stock first has no offer; the scan opens the lot question; the offer
    // then becomes pending while that question is still on screen.
    const GS = '\u001d'
    const yymmdd = (iso) => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10)
    const state = serve({ gtin: '09506000134376', default_lot_quantity: 10 }, { name_offer_pending: false })
    server.use(http.post(`${BASE}/stock/1/lots/`, () => HttpResponse.json({ id: 900, quantity: 6 }, { status: 201 })))
    server.use(http.patch(`${BASE}/stock/1/`, () => HttpResponse.json({ ...stock, regulatory: summary() })))
    payloadRef.current = `0109506000134376${'17'}${yymmdd(daysFromNow(200))}10LOT-X${GS}21SN-1`
    const { user, queryClient } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('add-lot-scan'))
    await user.click(await screen.findByTestId('stub-decode'))
    const qty = screen.getByPlaceholderText('0')
    await user.clear(qty)
    await user.type(qty, '6')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Update the product?')).toBeInTheDocument()

    // The server raises the offer (as a fetch finishing would) and the cache
    // learns it — the later refetch after the lot save must agree.
    state.stock = { ...state.stock, regulatory: summary() }
    act(() => {
      queryClient.setQueryData(['stock', 1], (prev) => ({ ...prev, regulatory: summary() }))
    })
    expect(screen.getAllByTestId('stock-values-confirm')).toHaveLength(1)
    expect(screen.queryByText('Use the official name?')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('stock-values-keep'))
    expect(await screen.findByText('Use the official name?')).toBeInTheDocument()
  })
})

describe('StockDetailPage — dialogs dismissed and connection lost while open', () => {
  const tree = () => (
    <Routes>
      <Route path="/inventory/:id" element={<StockDetailPage />} />
      <Route path="/inventory" element={<div>Inventory home</div>} />
    </Routes>
  )
  const render = () => renderWithProviders(tree(), { initialEntries: ['/inventory/1'] })

  const trackDeletes = () => {
    const calls = { stock: 0, lot: 0 }
    server.use(
      http.delete(`${BASE}/stock/1/`, () => ((calls.stock += 1), new HttpResponse(null, { status: 204 }))),
      http.delete(`${BASE}/stock/1/lots/:lotId/`, () => ((calls.lot += 1), new HttpResponse(null, { status: 204 }))),
    )
    return calls
  }

  // The last lot's delete, behind the lots' «Edit» (T153).
  const lastDeleteButton = async (user) => {
    await user.click(screen.getByRole('button', { name: 'Edit: Lots' }))
    const buttons = screen.getAllByTestId('row-delete')
    return buttons[buttons.length - 1]
  }

  beforeEach(() => {
    reachableRef.current = true
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(stock)))
  })

  it('cancelling the delete-stock confirmation deletes nothing', async () => {
    const calls = trackDeletes()
    const { user } = render()
    await screen.findByText('Water filter')
    await user.click(await menuItem(user, 'Delete stock'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(calls.stock).toBe(0)
  })

  it('losing the connection before confirming the stock delete refuses it', async () => {
    const calls = trackDeletes()
    const { user, rerender } = render()
    await screen.findByText('Water filter')
    await user.click(await menuItem(user, 'Delete stock'))
    reachableRef.current = false
    rerender(tree())
    await user.click(within(screen.getByRole('dialog')).getAllByRole('button')[1])

    expect(await screen.findAllByText(/not available offline/i)).not.toHaveLength(0)
    expect(calls.stock).toBe(0)
  })

  it('cancelling the delete-batch confirmation deletes nothing', async () => {
    const calls = trackDeletes()
    const { user } = render()
    await screen.findByText('Water filter')
    await user.click(await lastDeleteButton(user))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(calls.lot).toBe(0)
  })

  it('losing the connection before confirming the batch delete refuses it', async () => {
    const calls = trackDeletes()
    const { user, rerender } = render()
    await screen.findByText('Water filter')
    await user.click(await lastDeleteButton(user))
    reachableRef.current = false
    rerender(tree())
    await user.click(within(screen.getByRole('dialog')).getAllByRole('button')[1])

    expect(await screen.findAllByText(/not available offline/i)).not.toHaveLength(0)
    expect(calls.lot).toBe(0)
  })

  it('closing the batch picker consumes nothing', async () => {
    let consumed = false
    server.use(http.post(`${BASE}/stock/1/consume/`, () => ((consumed = true), HttpResponse.json(stock))))
    const { user } = render()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('consume-one'))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(consumed).toBe(false)
  })

  it('consuming from the batch picker closes it', async () => {
    let body = null
    server.use(
      http.post(`${BASE}/stock/1/consume/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json(stock)
      }),
    )
    const { user } = render()
    await screen.findByText('Water filter')
    await user.click(screen.getByTestId('consume-one'))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Consume 1' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(body).toMatchObject({ quantity: 1 })
  })
})

describe('StockDetailPage — partial cached data', () => {
  it('renders a stock whose cached entry carries no lots array', async () => {
    const { lots: _omitted, ...withoutLots } = stock
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(withoutLots)))
    renderDetail()
    expect(await screen.findByText('Water filter')).toBeInTheDocument()
    expect(screen.queryByText('LOT-A')).not.toBeInTheDocument()
  })
})

describe('StockDetailPage — medicine information section (T113)', () => {
  const OFFICIAL = 'FIASP 100 UNIDADES/ML PUMPCART SOLUCION INYECTABLE EN CARTUCHO'
  const summary = (over = {}) => ({
    source: 'aemps',
    code: '728514',
    display_name: 'AEMPS (CIMA)',
    attribution: 'AEMPS — CIMA',
    language: 'es',
    official_name: OFFICIAL,
    fetch_status: 'ok',
    fetched_at: '2026-11-10T01:00:00Z',
    marketed: true,
    status: 'authorised',
    supply_severity: null,
    name_offer_pending: false,
    ...over,
  })
  const detailOf = (regulatory) => ({
    ...regulatory,
    agency_url: 'https://cima.aemps.es/x',
    presentation_name: OFFICIAL,
    supply_problems: [],
    safety_notices: [],
  })

  /**
   * A server whose stock moves through states: each GET returns the next one
   * (the last repeats). Counts detail GETs too, to see when the page refetches.
   */
  const serveSequence = (regulatoryStates, { onRefresh, name = OFFICIAL } = {}) => {
    const state = { gets: 0, detailGets: 0, current: { ...stock, name, regulatory: regulatoryStates[0] } }
    server.use(
      http.get(`${BASE}/stock/1/`, () => {
        state.current = {
          ...state.current,
          regulatory: regulatoryStates[Math.min(state.gets, regulatoryStates.length - 1)],
        }
        state.gets += 1
        return HttpResponse.json(state.current)
      }),
      http.get(`${BASE}/stock/1/regulatory/`, () => {
        state.detailGets += 1
        return HttpResponse.json(detailOf(state.current.regulatory))
      }),
      http.post(`${BASE}/stock/1/regulatory/refresh/`, () => {
        state.current = { ...state.current, regulatory: onRefresh(state.current.regulatory) }
        return HttpResponse.json(state.current, { status: 202 })
      }),
    )
    return state
  }

  beforeEach(() => {
    reachableRef.current = true
  })

  it('is absent for a stock with no national code', async () => {
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(stock)))
    renderDetail()
    await screen.findByText('Water filter')
    expect(screen.queryByTestId('regulatory-section')).not.toBeInTheDocument()
  })

  it('adds no number input above the lot form (E2E `addLot` contract)', async () => {
    serveSequence([summary()])
    renderDetail()
    const section = await screen.findByTestId('regulatory-section')
    expect(section.querySelectorAll('input[type="number"]')).toHaveLength(0)
  })

  it('polls while the first fetch is pending and shows the data once it is in', async () => {
    const state = serveSequence([
      summary({ fetch_status: 'pending', fetched_at: null, official_name: null }),
      summary(),
    ])
    renderDetail()
    expect(await screen.findByTestId('regulatory-pending')).toBeInTheDocument()
    expect(await screen.findByTestId('regulatory-official-name', {}, { timeout: 6000 })).toHaveTextContent(OFFICIAL)
    expect(screen.queryByTestId('regulatory-pending')).not.toBeInTheDocument()
    // Polling stops once the fetch is over: no further GET over the next interval.
    const gets = state.gets
    await new Promise((resolve) => setTimeout(resolve, 3500))
    expect(state.gets).toBe(gets)
  }, 15000)

  it('shows the medicine identity under the header, before the lots, with no toggle', async () => {
    serveSequence([summary()])
    renderDetail()
    const identity = await screen.findByTestId('regulatory-official-name')
    expect(identity).toBeVisible()
    expect(screen.getByTestId('regulatory-chips')).toBeVisible()
    const lots = screen.getAllByTestId('lot-row')[0]
    expect(identity.compareDocumentPosition(lots) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The old «Medicine information» fold and the alerts under the header are gone.
    expect(screen.queryByTestId('medicine-toggle')).not.toBeInTheDocument()
    expect(screen.queryByTestId('regulatory-alerts')).not.toBeInTheDocument()
  })

  it('the leaflet is a fold of its own, folded, reachable by heading (#169)', async () => {
    serveSequence([summary()])
    renderDetail()
    const toggle = await screen.findByTestId('leaflet-fold-toggle')
    expect(toggle.closest('h2')).toBe(screen.getByRole('heading', { level: 2, name: 'Patient leaflet' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens the fold of an active supply problem: a warning is never folded away', async () => {
    const state = serveSequence([summary({ supply_severity: 'danger' })])
    server.use(
      http.get(`${BASE}/stock/1/regulatory/`, () => {
        state.detailGets += 1
        return HttpResponse.json({
          ...detailOf(state.current.regulatory),
          supply_problems: [
            { native_type: '1', severity: 'danger', note: '', active: true, first_seen_at: '2026-11-01' },
          ],
        })
      }),
    )
    renderDetail()
    expect(await screen.findByTestId('regulatory-active-problem')).toBeVisible()
    expect(screen.getByTestId('supply-fold-toggle')).toHaveAttribute('aria-expanded', 'true')
  })

  it('opens the safety notices fold', async () => {
    const state = serveSequence([summary()])
    server.use(
      http.get(`${BASE}/stock/1/regulatory/`, () => {
        state.detailGets += 1
        return HttpResponse.json({
          ...detailOf(state.current.regulatory),
          safety_notices: [
            { reference: 'a', title: 'One', url: 'https://x.test/a' },
            { reference: 'b', title: 'Two', url: 'https://x.test/b' },
          ],
        })
      }),
    )
    renderDetail()
    expect(await screen.findByText('Two')).toBeVisible()
    expect(screen.getByTestId('notices-fold-toggle')).toHaveAttribute('aria-expanded', 'true')
  })

  it('the name offer appears next to the medicine identity', async () => {
    serveSequence([summary({ name_offer_pending: true })], { name: 'Water filter' })
    renderDetail()
    expect(await screen.findByText('Use the official name?')).toBeInTheDocument()
    expect(screen.getByTestId('regulatory-official-name')).toBeVisible()
  })

  it('a refresh polls until the new data lands, refetches the detail and asks about the name again', async () => {
    const fresh = summary({ fetched_at: '2026-11-11T09:00:00Z', name_offer_pending: true })
    // The user keeps their own name, so the renewed offer has something to ask.
    const state = serveSequence([summary(), fresh], {
      name: 'Water filter',
      onRefresh: (current) => ({ ...current, fetch_status: 'pending', name_offer_pending: true }),
    })
    const { user } = renderDetail()
    await screen.findByTestId('regulatory-official-name')
    await waitFor(() => expect(state.detailGets).toBe(1))
    // The page has fetched once; the next GET answers with the fresh state.
    expect(state.gets).toBe(1)

    await user.click(screen.getByTestId('regulatory-refresh'))
    expect(await screen.findByTestId('regulatory-pending')).toBeInTheDocument()

    // No offer while the fetch is in flight: there is no new official data yet.
    expect(screen.queryByText('Use the official name?')).not.toBeInTheDocument()

    // The fetch lands: polling stops, the detail is refetched for the new
    // `fetched_at`, and the offer — a new fetch is a new offer — is asked.
    expect(await screen.findByText('Use the official name?', {}, { timeout: 6000 })).toBeInTheDocument()
    expect(screen.queryByTestId('regulatory-pending')).not.toBeInTheDocument()
    await waitFor(() => expect(state.detailGets).toBe(2))
  }, 15000)
})

describe('StockDetailPage — container stocks', () => {
  const bottles = [
    {
      id: 11,
      label: 'Home',
      level: 3,
      opened_on: '2026-12-01',
      discard_by: null,
      lot_number: '',
      expiry_date: null,
      updated_at: '2026-12-01T10:00:00Z',
    },
  ]
  const container = (over = {}) => ({
    ...stock,
    kind: 'container',
    quantity_available: 10,
    open_containers: bottles,
    ...over,
  })

  const offerSummary = (offer) => ({
    source: 'aemps',
    code: '753608',
    display_name: 'AEMPS (CIMA)',
    attribution: 'AEMPS — CIMA',
    language: 'es',
    official_name: 'Water filter',
    fetch_status: 'ok',
    fetched_at: '2026-11-10T01:00:00Z',
    marketed: true,
    status: 'authorised',
    supply_severity: null,
    name_offer_pending: false,
    container_offer: offer,
  })

  const serve = (over) => {
    const state = { stock: over, answers: [] }
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json(state.stock)),
      http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json({ results: [] })),
      http.get(`${BASE}/stock-groups/`, () => HttpResponse.json({ results: [] })),
      http.get(`${BASE}/stock/1/regulatory/`, () => HttpResponse.json({})),
      http.post(`${BASE}/stock/1/container-offer/`, async ({ request }) => {
        const answer = await request.json()
        state.answers.push(answer)
        state.stock = { ...state.stock, regulatory: { ...state.stock.regulatory, container_offer: null } }
        return HttpResponse.json(state.stock)
      }),
    )
    return state
  }

  beforeEach(() => {
    reachableRef.current = true
  })

  it('shows the open bottles and no «Consume 1»', async () => {
    serve(container())
    renderDetail()
    expect(await screen.findByRole('heading', { level: 2, name: 'Open bottles' })).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: 'How much is left in Home' })).toBeInTheDocument()
    expect(screen.queryByTestId('consume-one')).not.toBeInTheDocument()
  })

  it('the header counts sealed bottles, from `quantity` when that is all it has', async () => {
    serve(container({ quantity_available: undefined, quantity: 3 }))
    renderDetail()
    expect(await screen.findByText('3 sealed')).toBeInTheDocument()
  })

  it('the header shows none sealed when the stock knows no count', async () => {
    serve(container({ quantity_available: undefined, quantity: undefined }))
    renderDetail()
    expect(await screen.findByText('0 sealed')).toBeInTheDocument()
  })

  it('a units stock has no bottles section', async () => {
    serve(stock)
    renderDetail()
    expect(await screen.findByTestId('consume-one')).toBeInTheDocument()
    expect(screen.queryByTestId('open-containers')).not.toBeInTheDocument()
  })

  const offer = {
    suggested_kind: 'container',
    form: 'COLIRIO EN SOLUCIÓN',
    use_within_days: 28,
    no_limit: false,
    text: 'No utilizar durante más de 4 semanas después de la primera apertura.',
  }

  it('asks the agency’s suggestion and sends the confirmed values', async () => {
    const state = serve({ ...stock, lots: [], regulatory: offerSummary(offer) })
    const { user } = renderDetail()
    expect(await screen.findByRole('dialog', { name: 'Information from AEMPS (CIMA)' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(state.answers).toEqual([{ accept: true, kind: 'container', use_within_days: 28 }]))
    await waitFor(() => expect(screen.queryByTestId('container-offer')).not.toBeInTheDocument())
  })

  it('a stock that already has lots and is counted in units is not asked: the offer is cleared', async () => {
    // Created with a batch right after linking: the kind is locked, and a
    // units stock has no period to set, so the question would be empty.
    const state = serve({ ...stock, regulatory: offerSummary(offer) })
    renderDetail()
    await waitFor(() => expect(state.answers).toEqual([{ accept: false }]))
    expect(screen.queryByTestId('container-offer')).not.toBeInTheDocument()
  })

  it('clearing an empty offer that fails is harmless', async () => {
    serve({ ...stock, regulatory: offerSummary(offer) })
    server.use(http.post(`${BASE}/stock/1/container-offer/`, () => HttpResponse.json({}, { status: 500 })))
    renderDetail()
    await screen.findByRole('heading', { level: 1, name: 'Water filter' })
    expect(screen.queryByTestId('container-offer')).not.toBeInTheDocument()
    expect(screen.queryByTestId('toast-error')).not.toBeInTheDocument()
  })

  it('a bottle with lots is still asked its period', async () => {
    serve(container({ regulatory: offerSummary(offer) }))
    renderDetail()
    expect(await screen.findByTestId('container-offer')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /says it is a/ })).not.toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'Amount' })).toHaveValue(4)
  })

  it('"Keep as it is" declines', async () => {
    const state = serve({ ...stock, lots: [], regulatory: offerSummary(offer) })
    const { user } = renderDetail()
    await user.click(await screen.findByRole('button', { name: 'Keep as it is' }))
    await waitFor(() => expect(state.answers).toEqual([{ accept: false }]))
  })

  it('closing postpones it for this visit', async () => {
    serve({ ...stock, lots: [], regulatory: offerSummary(offer) })
    const { user } = renderDetail()
    await screen.findByTestId('container-offer')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByTestId('container-offer')).not.toBeInTheDocument())
  })

  it('is not asked while offline', async () => {
    reachableRef.current = false
    serve({ ...stock, lots: [], regulatory: offerSummary(offer) })
    renderDetail()
    await screen.findByRole('heading', { level: 1, name: 'Water filter' })
    expect(screen.queryByTestId('container-offer')).not.toBeInTheDocument()
  })

  it('a refused answer postpones it and says why', async () => {
    serve({ ...stock, lots: [], regulatory: offerSummary(offer) })
    server.use(http.post(`${BASE}/stock/1/container-offer/`, () => HttpResponse.json({}, { status: 500 })))
    const { user } = renderDetail()
    await user.click(await screen.findByRole('button', { name: 'Confirm' }))
    expect(await screen.findByTestId('toast-error')).toBeInTheDocument()
    expect(screen.queryByTestId('container-offer')).not.toBeInTheDocument()
  })

  it('a dropped connection postpones it silently', async () => {
    serve({ ...stock, lots: [], regulatory: offerSummary(offer) })
    server.use(mockNetworkError('post', '/stock/1/container-offer/'))
    const { user } = renderDetail()
    await user.click(await screen.findByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(screen.queryByTestId('container-offer')).not.toBeInTheDocument())
    expect(screen.queryByTestId('toast-error')).not.toBeInTheDocument()
  })

  it('a guest is never asked', async () => {
    serve({ ...stock, is_owner: false, lots: [], regulatory: offerSummary(offer) })
    renderDetail()
    await screen.findByRole('heading', { level: 1, name: 'Water filter' })
    expect(screen.queryByTestId('container-offer')).not.toBeInTheDocument()
  })
})

describe('StockDetailPage — layout (T246)', () => {
  beforeEach(() => {
    reachableRef.current = true
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json(stock)),
      http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json({ results: [] })),
      http.get(`${BASE}/stock-groups/`, () => HttpResponse.json({ results: [] })),
    )
  })

  it('the owner finds Edit and Delete in the menu', async () => {
    const { user } = renderDetail()
    await screen.findByText('Water filter')
    await user.click(screen.getByRole('button', { name: 'More actions' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Edit', 'Delete stock'])
    // The card has no Edit of its own any more.
    expect(screen.queryByTestId('edit-stock')).not.toBeInTheDocument()
  })

  it("History opens the product's consumptions", async () => {
    renderDetail()
    const history = await screen.findByTestId('stock-history')
    expect(history).toHaveAccessibleName('History')
    expect(history).toHaveAttribute('href', '/history?type=consumptions&stock=1')
  })

  it("a recipient sees the owner inside the product's card", async () => {
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ ...stock, is_owner: false, owner_display_name: 'alice' })),
    )
    renderDetail()
    const owner = await screen.findByTestId('owner-info')
    expect(owner).toHaveTextContent('alice')
    const card = screen.getByRole('heading', { level: 1 }).closest('[class*="headerCard"]')
    expect(card).toContainElement(owner)
  })

  it("the owner sees whom it is shared with inside the product's card", async () => {
    server.use(
      http.get(`${BASE}/stock/1/`, () =>
        HttpResponse.json({
          ...stock,
          shared_with_details: [{ id: 5, first_name: 'Maria', last_name: '', email: 'm@x.test' }],
        }),
      ),
    )
    renderDetail()
    const shared = await screen.findByTestId('shared-with-info')
    expect(shared).toHaveTextContent('Maria')
    const card = screen.getByRole('heading', { level: 1 }).closest('[class*="headerCard"]')
    expect(card).toContainElement(shared)
  })

  it('a bottle product lists its open bottles before the lots and has no «Consume 1»', async () => {
    server.use(
      http.get(`${BASE}/stock/1/`, () =>
        HttpResponse.json({
          ...stock,
          kind: 'container',
          quantity_available: 3,
          open_containers: [
            {
              id: 9,
              label: '',
              level: 'half',
              opened_on: '2026-12-01',
              discard_by: null,
              lot_number: '',
              expiry_date: null,
              updated_at: '2026-12-01T10:00:00Z',
            },
          ],
        }),
      ),
    )
    renderDetail()
    const bottles = await screen.findByTestId('open-containers')
    const lots = screen.getAllByTestId('lot-row')[0]
    expect(bottles.compareDocumentPosition(lots) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByTestId('consume-one')).not.toBeInTheDocument()
  })
})

describe('StockDetailPage — History offline (T246)', () => {
  beforeEach(() => {
    reachableRef.current = false
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json(stock)),
      http.get(`${BASE}/stock-groups/`, () => HttpResponse.json({ results: [] })),
    )
  })

  it('is locked offline like the bottom bar, and says why when tapped', async () => {
    const { user } = renderDetail()
    const history = await screen.findByTestId('stock-history')
    expect(history).not.toHaveAttribute('href')
    expect(history).toHaveAttribute('aria-disabled', 'true')
    await user.click(history)
    expect(await screen.findByText(/not available offline/i)).toBeInTheDocument()
  })
})
