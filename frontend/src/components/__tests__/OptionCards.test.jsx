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

  it('draws an option icon, decorative, only where one is given', () => {
    const withIcon = [
      { value: 'medical', label: 'Medicine', hint: 'Pharmacy', icon: 'cross' },
      { value: 'other', label: 'Other' },
    ]
    const { container } = render(
      <OptionCards name="category" label="Type" value="medical" options={withIcon} onChange={() => {}} />,
    )
    const uses = container.querySelectorAll('use')
    expect(uses).toHaveLength(1)
    expect(uses[0]).toHaveAttribute('href', '#i-cross')
    expect(uses[0].closest('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('radio', { name: 'Medicine' })).toBeChecked()
  })
})
