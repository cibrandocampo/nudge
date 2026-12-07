import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import UseWithinField from '../UseWithinField'

function Controlled({ initial, onValue }) {
  const [value, setValue] = useState(initial)
  return (
    <UseWithinField
      value={value}
      onChange={(next) => {
        onValue(next)
        setValue(next)
      }}
    />
  )
}

describe('UseWithinField', () => {
  it('shows a stored period in its largest unit', () => {
    render(<UseWithinField value={{ days: 60, noLimit: false }} onChange={() => {}} />)
    expect(screen.getByRole('spinbutton', { name: 'Amount' })).toHaveValue(2)
    expect(screen.getByRole('combobox', { name: 'Unit' })).toHaveValue('months')
  })

  it('reports the period in days as it is typed', async () => {
    const user = userEvent.setup()
    const onValue = vi.fn()
    render(<Controlled initial={{ days: null, noLimit: false }} onValue={onValue} />)
    await user.type(screen.getByRole('spinbutton', { name: 'Amount' }), '4')
    expect(onValue).toHaveBeenLastCalledWith({ days: 28, noLimit: false })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Unit' }), 'days')
    expect(onValue).toHaveBeenLastCalledWith({ days: 4, noLimit: false })
  })

  it('"No limit" clears the period and locks it, and unticking brings it back', async () => {
    const user = userEvent.setup()
    const onValue = vi.fn()
    render(<Controlled initial={{ days: 28, noLimit: false }} onValue={onValue} />)
    await user.click(screen.getByRole('checkbox', { name: 'No limit: until the expiry date' }))
    expect(onValue).toHaveBeenLastCalledWith({ days: null, noLimit: true })
    expect(screen.getByRole('spinbutton', { name: 'Amount' })).toBeDisabled()
    expect(screen.getByRole('spinbutton', { name: 'Amount' })).toHaveValue(null)
    await user.click(screen.getByRole('checkbox'))
    expect(onValue).toHaveBeenLastCalledWith({ days: 28, noLimit: false })
  })

  it('an empty amount is no period', async () => {
    const user = userEvent.setup()
    const onValue = vi.fn()
    render(<Controlled initial={{ days: 14, noLimit: false }} onValue={onValue} />)
    await user.clear(screen.getByRole('spinbutton', { name: 'Amount' }))
    expect(onValue).toHaveBeenLastCalledWith({ days: null, noLimit: false })
  })
})
