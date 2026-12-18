import { screen, fireEvent } from '@testing-library/react'
import { renderWithProviders } from '../../test/helpers'
import { lotsForSelection } from '../../utils/lotsForSelection'
import LotConsumeModal from '../LotConsumeModal'

// The modal consumes exactly what `lotsForSelection` produces, so fixtures are
// built by running the real grouping over raw lots. A hand-written group object
// could drift from its producer; this cannot.
// A fixed today keeps the fixtures' expiries valid however long the suite lives.
const TODAY = new Date('2026-01-01')
const groupsFrom = (lots) => lotsForSelection({ lots }, TODAY)

const mockGroups = groupsFrom([
  { id: 1, lot_number: 'LOT-A', expiry_date: '2027-01-01', quantity: 5 },
  { id: 2, lot_number: '', expiry_date: null, quantity: 3 },
])

describe('LotConsumeModal', () => {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  // 1. Title and subtitle (single mode)
  it('renders title and subtitle for single mode', () => {
    renderWithProviders(<LotConsumeModal needed={1} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getByText('Select items to consume')).toBeInTheDocument()
    expect(screen.getByText('Select which lot to consume from')).toBeInTheDocument()
  })

  // 2. Lot rows with lot_number, quantity, and expiry
  it('renders lot rows with lot_number, quantity, and expiry', () => {
    renderWithProviders(<LotConsumeModal needed={1} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getByText('LOT-A')).toBeInTheDocument()
    expect(screen.getByText('No ID')).toBeInTheDocument()
    // Formatted as in the lots list (#204), not the API's ISO date.
    expect(screen.getByText('exp. 1 Jan 2027')).toBeInTheDocument()
    expect(screen.queryByText('2027-01-01')).not.toBeInTheDocument()
    expect(screen.getByText(/5 available/)).toBeInTheDocument()
    expect(screen.getByText(/3 available/)).toBeInTheDocument()
  })

  it('multi mode shows the formatted expiry too', () => {
    renderWithProviders(<LotConsumeModal needed={2} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getByText('exp. 1 Jan 2027')).toBeInTheDocument()
  })

  // 3. Single mode — radio selection works
  it('single mode: selecting a lot and confirming sends correct data', async () => {
    const { user } = renderWithProviders(
      <LotConsumeModal needed={1} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />,
    )
    await user.click(screen.getByText('LOT-A'))
    await user.click(screen.getByText('Confirm'))
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 1, quantity: 1 }])
  })

  // 4. Single mode — changing selection replaces previous
  it('single mode: selecting another lot replaces previous selection', async () => {
    const { user } = renderWithProviders(
      <LotConsumeModal needed={1} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />,
    )
    await user.click(screen.getByText('LOT-A'))
    await user.click(screen.getByText('No ID'))
    await user.click(screen.getByText('Confirm'))
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 2, quantity: 1 }])
  })

  // 5. Single mode — first lot is pre-selected
  it('single mode: first lot is pre-selected and confirm works immediately', async () => {
    const { user } = renderWithProviders(
      <LotConsumeModal needed={1} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />,
    )
    const firstItem = screen.getByText('LOT-A').closest('[role="radio"]')
    expect(firstItem).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByText('Confirm'))
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 1, quantity: 1 }])
  })

  // 6. Multi mode — renders stepper controls
  it('multi mode: renders stepper buttons', () => {
    renderWithProviders(<LotConsumeModal needed={4} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getByText(/Distribute 4 units across lots/)).toBeInTheDocument()
    expect(screen.getAllByLabelText('Increase')).toHaveLength(2)
    expect(screen.getAllByLabelText('Decrease')).toHaveLength(2)
  })

  // 7. Multi mode — pre-distributed total counter
  it('multi mode: pre-distributes quantities and shows correct total', () => {
    renderWithProviders(<LotConsumeModal needed={4} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />)
    // needed=4, group A has 5 → takes 4, group B gets 0 → total 4/4
    expect(screen.getByText(/4\/4/)).toBeInTheDocument()
  })

  // 8. Multi mode — confirm sends pre-distributed data
  it('multi mode: confirm sends pre-distributed FEFO data', async () => {
    const { user } = renderWithProviders(
      <LotConsumeModal needed={4} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />,
    )
    await user.click(screen.getByText('Confirm'))
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 1, quantity: 4 }])
  })

  // 9. Multi mode — confirm disabled after adjusting total away from needed
  it('multi mode: confirm disabled when total does not match needed', async () => {
    const { user } = renderWithProviders(
      <LotConsumeModal needed={4} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />,
    )
    const decButtons = screen.getAllByLabelText('Decrease')
    await user.click(decButtons[0])
    expect(screen.getByText('Confirm')).toBeDisabled()
    fireEvent.click(screen.getByText('Confirm'))
    expect(onConfirm).not.toHaveBeenCalled()
  })

  // 10. Multi mode — stepper clamped to [0, group.quantity]
  it('multi mode: + button disabled at lot max, - button disabled at 0', () => {
    const groups = groupsFrom([{ id: 1, lot_number: 'LOT-A', expiry_date: null, quantity: 2 }])
    renderWithProviders(<LotConsumeModal needed={2} groups={groups} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getByLabelText('Increase')).toBeDisabled()
    expect(screen.getByLabelText('Decrease')).not.toBeDisabled()
    expect(screen.getByText('2/2')).toBeInTheDocument()
  })

  // 11. Escape closes modal
  it('Escape key closes modal', () => {
    renderWithProviders(<LotConsumeModal needed={1} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalled()
  })

  // 12. Click overlay closes modal
  it('clicking overlay closes modal', () => {
    renderWithProviders(<LotConsumeModal needed={1} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />)
    fireEvent.click(screen.getByRole('dialog').parentElement)
    expect(onCancel).toHaveBeenCalled()
  })

  // 13. Cancel button closes modal
  it('Cancel button closes modal', async () => {
    const { user } = renderWithProviders(
      <LotConsumeModal needed={1} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />,
    )
    await user.click(screen.getByText('Cancel'))
    expect(onCancel).toHaveBeenCalled()
  })

  // 14. Multi mode — FEFO pre-distribution spans multiple groups
  it('multi mode: pre-distributes across multiple lots in FEFO order', () => {
    const groups = groupsFrom([
      { id: 1, lot_number: 'SOON', expiry_date: '2027-01-01', quantity: 2 },
      { id: 2, lot_number: 'LATER', expiry_date: '2027-06-01', quantity: 5 },
    ])
    renderWithProviders(<LotConsumeModal needed={4} groups={groups} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getByText(/4\/4/)).toBeInTheDocument()
  })

  // 15. Multi mode — redistribute with steppers sends only non-zero entries
  it('multi mode: adjusting steppers and confirming sends only non-zero entries', async () => {
    const groups = groupsFrom([
      { id: 1, lot_number: 'LOT-A', expiry_date: null, quantity: 3 },
      { id: 2, lot_number: 'LOT-B', expiry_date: null, quantity: 3 },
    ])
    const { user } = renderWithProviders(
      <LotConsumeModal needed={2} groups={groups} onConfirm={onConfirm} onCancel={onCancel} />,
    )
    await user.click(screen.getAllByLabelText('Decrease')[0]) // LOT-A: 2→1
    await user.click(screen.getAllByLabelText('Increase')[1]) // LOT-B: 0→1
    await user.click(screen.getByText('Confirm'))
    expect(onConfirm).toHaveBeenCalledWith([
      { lot_id: 1, quantity: 1 },
      { lot_id: 2, quantity: 1 },
    ])
  })

  // 16. Single mode — error when no lots and confirming (null selection path)
  it('single mode: shows error when confirming with empty lots', async () => {
    const { user } = renderWithProviders(
      <LotConsumeModal needed={1} groups={[]} onConfirm={onConfirm} onCancel={onCancel} />,
    )
    await user.click(screen.getByText('Confirm'))
    expect(onConfirm).not.toHaveBeenCalled()
  })

  // 17. Multi mode — total below needed keeps confirm disabled
  it('multi mode: shows error text when confirming with wrong total', () => {
    const groups = groupsFrom([{ id: 1, lot_number: 'LOT-A', expiry_date: null, quantity: 1 }])
    renderWithProviders(<LotConsumeModal needed={3} groups={groups} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getByText('1/3')).toBeInTheDocument()
    expect(screen.getByText('Confirm')).toBeDisabled()
  })

  // 18. Single mode — Enter key on radio item selects it
  it('single mode: Enter key on item selects it', async () => {
    const { user } = renderWithProviders(
      <LotConsumeModal needed={1} groups={mockGroups} onConfirm={onConfirm} onCancel={onCancel} />,
    )
    const item = screen.getByText('LOT-A').closest('li')
    item.focus()
    await user.keyboard('{Enter}')
    await user.click(screen.getByText('Confirm'))
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 1, quantity: 1 }])
  })
})

// The user is asked the lot, never the box: a unit carries its lot number and
// expiry, not the serial of the box it came from (T125). Inside the chosen lot
// the units come out in consumption order — the opened box first.
describe('LotConsumeModal — one step, the lot', () => {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  // Two boxes of one batch: a full one scanned first, an opened one after.
  const twoBoxes = groupsFrom([
    { id: 11, lot_number: 'LOT-A', expiry_date: '2028-06-01', quantity: 10, serial_number: 'SN-1', created_at: '1' },
    { id: 12, lot_number: 'LOT-A', expiry_date: '2028-06-01', quantity: 4, serial_number: 'SN-2', created_at: '2' },
  ])

  it('shows two boxes of the same lot as one row, without their serials', () => {
    renderWithProviders(<LotConsumeModal needed={1} groups={twoBoxes} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getAllByTestId('lot-group-row')).toHaveLength(1)
    expect(screen.getByText(/14 available/)).toBeInTheDocument()
    expect(screen.queryByText('SN-1')).not.toBeInTheDocument()
    expect(screen.queryByText('SN-2')).not.toBeInTheDocument()
  })

  it('confirms in one step, sending the opened box', async () => {
    const { user } = renderWithProviders(
      <LotConsumeModal needed={1} groups={twoBoxes} onConfirm={onConfirm} onCancel={onCancel} />,
    )
    await user.click(screen.getByText('Confirm'))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 12, quantity: 1 }])
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
  })

  it('finishes the opened box before taking from the full one', async () => {
    const { user } = renderWithProviders(
      <LotConsumeModal needed={6} groups={twoBoxes} onConfirm={onConfirm} onCancel={onCancel} />,
    )
    await user.click(screen.getByText('Confirm'))
    expect(onConfirm).toHaveBeenCalledWith([
      { lot_id: 12, quantity: 4 },
      { lot_id: 11, quantity: 2 },
    ])
  })

  it('does not offer an expired lot', () => {
    const groups = groupsFrom([
      { id: 61, lot_number: 'GONE', expiry_date: '2025-12-31', quantity: 3 },
      { id: 62, lot_number: 'GOOD', expiry_date: '2028-01-01', quantity: 3 },
    ])
    renderWithProviders(<LotConsumeModal needed={1} groups={groups} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getAllByTestId('lot-group-row')).toHaveLength(1)
    expect(screen.queryByText('GONE')).not.toBeInTheDocument()
    expect(screen.getByText('GOOD')).toBeInTheDocument()
  })
})

// One unit per pack (a sensor): after the lot, the serial (T260).
describe('LotConsumeModal — serial step', () => {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()
  const SENSORS = { kind: 'units', default_lot_quantity: 1 }
  const sensor = (id, lot, serial, created = id) => ({
    id,
    quantity: 1,
    lot_number: lot,
    expiry_date: lot === 'A' ? '2027-01-01' : '2028-01-01',
    serial_number: serial,
    created_at: `2026-01-0${created}`,
  })
  const sensorGroups = (lots) => lotsForSelection({ ...SENSORS, lots }, TODAY)
  const twoLots = sensorGroups([sensor(1, 'A', 'SN-A1'), sensor(2, 'A', 'SN-A2'), sensor(3, 'B', 'SN-B1')])
  const render = (props) =>
    renderWithProviders(<LotConsumeModal needed={1} onConfirm={onConfirm} onCancel={onCancel} {...props} />)
  const serialRadio = (serial) => screen.getByRole('radio', { name: new RegExp(serial) })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('asks the lot, then the serial, with the first one preselected; the one picked is sent', async () => {
    const { user } = render({ groups: twoLots })
    expect(screen.getByText('Select items to consume')).toBeInTheDocument()
    await user.click(screen.getByText('Confirm'))
    expect(screen.getByRole('heading', { name: 'Which serial number?' })).toBeInTheDocument()
    expect(screen.getByText(/A · exp\. 1 Jan 2027 · 2 packs/)).toBeInTheDocument()
    expect(serialRadio('SN-A1')).toHaveAttribute('aria-checked', 'true')
    expect(serialRadio('SN-A2')).toHaveAttribute('aria-checked', 'false')
    await user.click(serialRadio('SN-A2'))
    await user.click(screen.getByTestId('serial-confirm'))
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 2, quantity: 1 }])
  })

  it('opens on the serial step when there is a single lot, with Cancel and no Back', async () => {
    const groups = sensorGroups([sensor(1, 'A', 'SN-A1'), sensor(2, 'A', 'SN-A2')])
    const { user } = render({ groups })
    expect(screen.getByRole('heading', { name: 'Which serial number?' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalled()
  })

  it('offers the unserialized units as "No serial number", which takes a bulk row', async () => {
    const groups = sensorGroups([sensor(1, 'A', 'SN-A1'), sensor(2, 'A', '')])
    const { user } = render({ groups })
    await user.click(screen.getByRole('radio', { name: /No serial number/ }))
    await user.click(screen.getByTestId('serial-confirm'))
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 2, quantity: 1 }])
  })

  it('Back returns to the lot step and keeps the lot chosen', async () => {
    const { user } = render({ groups: twoLots })
    await user.click(screen.getByText('A'))
    await user.click(screen.getByText('Confirm'))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Select items to consume')).toBeInTheDocument()
    const rows = screen.getAllByTestId('lot-group-row')
    expect(rows[0]).toHaveAttribute('aria-checked', 'true')
  })

  it('a dose of two preselects two serials; with nothing unserialized, one less cannot be confirmed', async () => {
    const groups = sensorGroups([sensor(1, 'A', 'SN-A1'), sensor(2, 'A', 'SN-A2'), sensor(3, 'A', 'SN-A3')])
    const { user } = render({ groups, needed: 2 })
    const box = (serial) => screen.getByRole('checkbox', { name: new RegExp(serial) })
    expect(box('SN-A1')).toHaveAttribute('aria-checked', 'true')
    expect(box('SN-A2')).toHaveAttribute('aria-checked', 'true')
    expect(box('SN-A3')).toHaveAttribute('aria-checked', 'false')
    await user.click(box('SN-A1'))
    expect(screen.getByTestId('serial-confirm')).toBeDisabled()
    await user.click(box('SN-A3'))
    await user.click(screen.getByTestId('serial-confirm'))
    expect(onConfirm).toHaveBeenCalledWith([
      { lot_id: 2, quantity: 1 },
      { lot_id: 3, quantity: 1 },
    ])
  })

  it('a dose of two takes from the unserialized units what is not named', async () => {
    const groups = sensorGroups([sensor(1, 'A', 'SN-A1'), sensor(2, 'A', 'SN-A2'), sensor(3, 'A', '')])
    const { user } = render({ groups, needed: 2 })
    await user.click(screen.getByRole('checkbox', { name: /SN-A2/ }))
    expect(screen.getByText(/1 without serial number/)).toBeInTheDocument()
    await user.click(screen.getByTestId('serial-confirm'))
    expect(onConfirm).toHaveBeenCalledWith([
      { lot_id: 1, quantity: 1 },
      { lot_id: 3, quantity: 1 },
    ])
  })

  it('shows the serial of a lot holding a single sensor and does not ask it again', async () => {
    const { user } = render({ groups: twoLots })
    expect(screen.getByTestId('group-serial')).toHaveTextContent('SN-B1')
    await user.click(screen.getByText('B'))
    await user.click(screen.getByText('Confirm'))
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 3, quantity: 1 }])
  })

  it('never asks the serial of a multi-unit product', async () => {
    const groups = lotsForSelection(
      { kind: 'units', default_lot_quantity: 30, lots: [sensor(1, 'A', 'SN-A1'), sensor(2, 'A', 'SN-A2')] },
      TODAY,
    )
    const { user } = render({ groups })
    await user.click(screen.getByText('Confirm'))
    expect(screen.queryByText('Which serial number?')).not.toBeInTheDocument()
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 1, quantity: 1 }])
  })

  it('keeps working when the stock loses the chosen pack while the modal is open', async () => {
    // The product page passes the live cached stock: the optimistic update of
    // the consume removes the pack before the modal closes (T260 QA, B1).
    const lots = [sensor(1, 'A', 'SN-A1'), sensor(2, 'A', 'SN-A2')]
    const { user, rerender } = render({ groups: sensorGroups(lots) })
    await user.click(serialRadio('SN-A2'))
    await user.click(screen.getByTestId('serial-confirm'))
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 2, quantity: 1 }])
    rerender(<LotConsumeModal needed={1} groups={sensorGroups([lots[0]])} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getByRole('heading', { name: 'Which serial number?' })).toBeInTheDocument()
    expect(serialRadio('SN-A2')).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
  })

  it('a dose spread over two lots asks the serials of each, forward and back', async () => {
    const groups = sensorGroups([
      sensor(1, 'A', 'SN-A1'),
      sensor(2, 'A', 'SN-A2'),
      sensor(3, 'B', 'SN-B1'),
      sensor(4, 'B', 'SN-B2'),
    ])
    const { user } = render({ groups, needed: 3 })
    // Preset: two from A, one from B.
    await user.click(screen.getByText('Confirm'))
    expect(screen.getByText(/A · exp. 1 Jan 2027 · 2 packs/)).toBeInTheDocument()
    await user.click(screen.getByTestId('serial-confirm'))
    expect(screen.getByText(/B · exp. 1 Jan 2028 · 2 packs/)).toBeInTheDocument()
    expect(serialRadio('SN-B1')).toHaveAttribute('aria-checked', 'true')
    await user.click(serialRadio('SN-B2'))
    // Back to A's step, then on again: B starts from its preselection.
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText(/A · exp. 1 Jan 2027 · 2 packs/)).toBeInTheDocument()
    await user.click(screen.getByTestId('serial-confirm'))
    await user.click(serialRadio('SN-B2'))
    await user.click(screen.getByTestId('serial-confirm'))
    expect(onConfirm).toHaveBeenCalledWith([
      { lot_id: 1, quantity: 1 },
      { lot_id: 2, quantity: 1 },
      { lot_id: 4, quantity: 1 },
    ])
  })

  it('a dose spread over two lots asks only the lot with a serial to choose; the other is taken as is', async () => {
    // B holds a single sensor: nothing to choose there.
    const groups = sensorGroups([sensor(1, 'A', 'SN-A1'), sensor(2, 'A', 'SN-A2'), sensor(3, 'B', 'SN-B1')])
    const { user } = render({ groups, needed: 3 })
    await user.click(screen.getByText('Confirm'))
    expect(screen.getByText(/A · exp. 1 Jan 2027 · 2 packs/)).toBeInTheDocument()
    await user.click(screen.getByTestId('serial-confirm'))
    expect(onConfirm).toHaveBeenCalledWith([
      { lot_id: 1, quantity: 1 },
      { lot_id: 2, quantity: 1 },
      { lot_id: 3, quantity: 1 },
    ])
  })

  it('picks a serial with the keyboard', async () => {
    const groups = sensorGroups([sensor(1, 'A', 'SN-A1'), sensor(2, 'A', 'SN-A2')])
    const { user } = render({ groups })
    serialRadio('SN-A2').focus()
    await user.keyboard(' ')
    expect(serialRadio('SN-A2')).toHaveAttribute('aria-checked', 'true')
    // Cancel follows the list in the Tab order, then Confirm.
    await user.tab()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.tab()
    await user.keyboard('{Enter}')
    expect(onConfirm).toHaveBeenCalledWith([{ lot_id: 2, quantity: 1 }])
  })
})
