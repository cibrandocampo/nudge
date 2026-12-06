import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import OptionCards from '../OptionCards'

const options = [
  { value: 'units', label: 'In units', hint: 'Tablets' },
  { value: 'container', label: 'By bottle' },
]

describe('OptionCards', () => {
  it('is a radio group named by its label, each radio by its title only', () => {
    render(<OptionCards name="kind" label="How is it counted?" value="units" options={options} onChange={() => {}} />)
    expect(screen.getByRole('radiogroup', { name: 'How is it counted?' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'In units' })).toBeChecked()
    expect(screen.getByText('Tablets')).toBeInTheDocument()
  })

  it('reports the chosen option', async () => {
    const onChange = vi.fn()
    render(<OptionCards name="kind" label="Kind" value="units" options={options} onChange={onChange} />)
    await userEvent.click(screen.getByRole('radio', { name: 'By bottle' }))
    expect(onChange).toHaveBeenCalledWith('container')
  })

  it('can be disabled', () => {
    render(<OptionCards name="kind" label="Kind" value="units" options={options} onChange={() => {}} disabled />)
    expect(screen.getByRole('radio', { name: 'By bottle' })).toBeDisabled()
    expect(screen.getByRole('radiogroup')).toHaveAttribute('aria-disabled', 'true')
  })
})
