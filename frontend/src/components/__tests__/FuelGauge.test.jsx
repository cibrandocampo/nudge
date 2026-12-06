import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import FuelGauge from '../FuelGauge'
import { FULL, LEVELS, RESERVE, levelKey } from '../../utils/containers'

describe('FuelGauge', () => {
  it('is a radio group of five levels from Reserve to Full', () => {
    render(<FuelGauge value={3} onChange={() => {}} legend="Eye drops" />)
    const group = screen.getByRole('group', { name: 'Eye drops' })
    const radios = screen.getAllByRole('radio')
    expect(group).toBeInTheDocument()
    expect(radios.map((r) => r.closest('label').textContent)).toEqual(['Reserve', '¼', '½', '¾', 'Full'])
    expect(screen.getByRole('radio', { name: '¾' })).toBeChecked()
  })

  it('moves with the arrow keys like any radio group', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    function Controlled() {
      const [level, setLevel] = useState(2)
      return (
        <FuelGauge
          value={level}
          onChange={(next) => {
            onChange(next)
            setLevel(next)
          }}
        />
      )
    }
    render(<Controlled />)
    await user.click(screen.getByRole('radio', { name: '½' }))
    await user.keyboard('{ArrowRight}')
    expect(onChange).toHaveBeenLastCalledWith(3)
    expect(screen.getByRole('radio', { name: '¾' })).toBeChecked()
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(onChange).toHaveBeenLastCalledWith(1)
    expect(screen.getByRole('radio', { name: '¼' })).toBeChecked()
  })

  it('reports the level chosen', () => {
    const onChange = vi.fn()
    render(<FuelGauge value={4} onChange={onChange} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Reserve' }))
    expect(onChange).toHaveBeenCalledWith(0)
    fireEvent.click(screen.getByRole('radio', { name: '½' }))
    expect(onChange).toHaveBeenLastCalledWith(2)
  })

  it('has a default name and can be disabled', () => {
    render(<FuelGauge value={2} onChange={() => {}} disabled />)
    expect(screen.getByRole('group', { name: 'How much is left' })).toBeDisabled()
  })

  it('fills the segments up to the level', () => {
    render(<FuelGauge value={2} onChange={() => {}} />)
    const filled = screen.getAllByRole('radio').map((r) => r.closest('label').className.includes('filled'))
    expect(filled).toEqual([true, true, true, false, false])
  })

  it('draws Reserve alone as the reserve light', () => {
    render(<FuelGauge value={0} onChange={() => {}} />)
    const labels = screen.getAllByRole('radio').map((r) => r.closest('label').className)
    expect(labels[0]).toMatch(/reserveFilled/)
    expect(labels[1]).not.toMatch(/filled/)
  })

  it('read-only, it is one picture with its level as name and no controls', () => {
    render(<FuelGauge value={1} />)
    expect(screen.getByRole('img', { name: 'Level: ¼' })).toHaveAttribute('data-level', '1')
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })

  it('levels run from Reserve to Full, each named by its translation key', () => {
    expect(LEVELS).toEqual([RESERVE, 1, 2, 3, FULL])
    expect(LEVELS.map(levelKey)).toEqual([0, 1, 2, 3, 4].map((n) => `container.level.${n}`))
  })
})
