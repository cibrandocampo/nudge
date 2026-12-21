import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FuelGauge from '../FuelGauge'
import { FULL, LEVELS, RESERVE, levelKey } from '../../utils/containers'

// The dial is drawn in a 220 × 124 box; give jsdom a real one so pointer
// positions map to levels: centre (110, 104), R on the left, F on the right.
const BOX = { left: 0, top: 0, width: 220, height: 124, right: 220, bottom: 124, x: 0, y: 0 }
const AT = {
  0: { clientX: 20, clientY: 104 }, // left: Reserve
  1: { clientX: 50, clientY: 44 },
  2: { clientX: 110, clientY: 20 }, // top: ½
  3: { clientX: 170, clientY: 44 },
  4: { clientX: 200, clientY: 104 }, // right: Full
}

let vibrate
beforeEach(() => {
  vibrate = vi.fn()
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} })
})
afterEach(() => {
  delete navigator.vibrate
})

function renderDial(props = {}) {
  const onChange = vi.fn()
  render(<FuelGauge value={2} onChange={onChange} legend="Eye drops" {...props} />)
  const slider = screen.getByRole('slider', { name: 'Eye drops' })
  slider.getBoundingClientRect = () => BOX
  return { slider, onChange }
}

describe('FuelGauge — dial', () => {
  it('is a slider from Reserve to Full, its value read as the level’s name', () => {
    const { slider } = renderDial({ value: 3 })
    expect(slider).toHaveAttribute('aria-valuemin', '0')
    expect(slider).toHaveAttribute('aria-valuemax', '4')
    expect(slider).toHaveAttribute('aria-valuenow', '3')
    expect(slider).toHaveAttribute('aria-valuetext', '¾')
    expect(slider).toHaveAttribute('tabindex', '0')
  })

  it('has a default name', () => {
    render(<FuelGauge value={2} onChange={() => {}} />)
    expect(screen.getByRole('slider', { name: 'How much is left' })).toBeInTheDocument()
  })

  it('dragging the needle snaps to each level, ticks once per step and commits on release', () => {
    const { slider, onChange } = renderDial({ value: 2 })
    fireEvent.pointerDown(slider, { pointerId: 1, ...AT[2] })
    expect(vibrate).not.toHaveBeenCalled()
    fireEvent.pointerMove(slider, { pointerId: 1, ...AT[3] })
    fireEvent.pointerMove(slider, { pointerId: 1, ...AT[4] })
    expect(slider).toHaveAttribute('aria-valuetext', 'Full')
    expect(vibrate).toHaveBeenCalledTimes(2)
    expect(vibrate).toHaveBeenCalledWith(40)
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.pointerUp(slider, { pointerId: 1, ...AT[4] })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(4)
  })

  it('a release right after the last move commits that move, even before a re-render (#223)', () => {
    // A fast drag under load: the release can arrive before React has rendered
    // the last move. It must commit where the finger was, not the level the
    // previous render knew (here ¾, the stored value, which would save nothing).
    const { slider, onChange } = renderDial({ value: 3 })
    fireEvent.pointerDown(slider, { pointerId: 1, ...AT[2] })
    fireEvent.pointerMove(slider, { pointerId: 1, ...AT[3] })
    act(() => {
      fireEvent.pointerMove(slider, { pointerId: 1, ...AT[4] })
      fireEvent.pointerUp(slider, { pointerId: 1, ...AT[4] })
    })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(4)
  })

  it('a tap jumps to a level, with one tick per level crossed', () => {
    const { slider, onChange } = renderDial({ value: 2 })
    fireEvent.pointerDown(slider, { pointerId: 1, ...AT[0] })
    fireEvent.pointerUp(slider, { pointerId: 1, ...AT[0] })
    expect(onChange).toHaveBeenCalledWith(0)
    expect(vibrate).toHaveBeenCalledWith([40, 60, 40])
  })

  it('below the centre the closer end wins', () => {
    const { slider, onChange } = renderDial({ value: 2 })
    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 200, clientY: 124 })
    fireEvent.pointerUp(slider, { pointerId: 1 })
    expect(onChange).toHaveBeenCalledWith(4)
  })

  it('below the centre on the left is Reserve', () => {
    const { slider, onChange } = renderDial({ value: 2 })
    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 10, clientY: 124 })
    fireEvent.pointerUp(slider, { pointerId: 1 })
    expect(onChange).toHaveBeenCalledWith(0)
  })

  it('a tap on the current level changes nothing and does not tick', () => {
    const { slider, onChange } = renderDial({ value: 2 })
    fireEvent.pointerDown(slider, { pointerId: 1, ...AT[2] })
    fireEvent.pointerUp(slider, { pointerId: 1, ...AT[2] })
    expect(onChange).not.toHaveBeenCalled()
    expect(vibrate).not.toHaveBeenCalled()
  })

  it('a drag back to where it started changes nothing', () => {
    const { slider, onChange } = renderDial({ value: 2 })
    fireEvent.pointerDown(slider, { pointerId: 1, ...AT[3] })
    fireEvent.pointerMove(slider, { pointerId: 1, ...AT[2] })
    fireEvent.pointerUp(slider, { pointerId: 1 })
    expect(onChange).not.toHaveBeenCalled()
    expect(vibrate).toHaveBeenCalledTimes(2)
  })

  it('a cancelled drag (the browser took the gesture) commits nothing', () => {
    const { slider, onChange } = renderDial({ value: 2 })
    fireEvent.pointerDown(slider, { pointerId: 1, ...AT[4] })
    fireEvent.pointerCancel(slider, { pointerId: 1 })
    expect(onChange).not.toHaveBeenCalled()
    expect(slider).toHaveAttribute('aria-valuenow', '2')
  })

  it('moves and releases without a press are ignored', () => {
    const { slider, onChange } = renderDial({ value: 2 })
    fireEvent.pointerMove(slider, { pointerId: 1, ...AT[4] })
    fireEvent.pointerUp(slider, { pointerId: 1 })
    expect(onChange).not.toHaveBeenCalled()
    expect(vibrate).not.toHaveBeenCalled()
  })

  it('moves with the keyboard, one step and one tick per key, within its bounds', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    function Controlled() {
      const [level, setLevel] = useState(3)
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
    screen.getByRole('slider').focus()
    await user.keyboard('{ArrowRight}')
    expect(onChange).toHaveBeenLastCalledWith(4)
    await user.keyboard('{ArrowUp}{PageUp}')
    expect(onChange).toHaveBeenCalledTimes(1)
    await user.keyboard('{Home}')
    expect(onChange).toHaveBeenLastCalledWith(0)
    await user.keyboard('{ArrowLeft}{ArrowDown}{PageDown}')
    expect(onChange).toHaveBeenCalledTimes(2)
    await user.keyboard('{End}')
    expect(onChange).toHaveBeenLastCalledWith(4)
    await user.keyboard('{a}')
    expect(onChange).toHaveBeenCalledTimes(3)
    expect(vibrate).toHaveBeenCalledTimes(3)
  })

  it('no tick under reduced motion', () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true })
    const { slider, onChange } = renderDial({ value: 2 })
    fireEvent.pointerDown(slider, { pointerId: 1, ...AT[4] })
    fireEvent.pointerUp(slider, { pointerId: 1 })
    expect(onChange).toHaveBeenCalledWith(4)
    expect(vibrate).not.toHaveBeenCalled()
  })

  it('disabled, it ignores pointer and keys and leaves the tab order', () => {
    const { slider, onChange } = renderDial({ value: 2, disabled: true })
    expect(slider).toHaveAttribute('aria-disabled', 'true')
    expect(slider).toHaveAttribute('tabindex', '-1')
    fireEvent.pointerDown(slider, { pointerId: 1, ...AT[4] })
    fireEvent.pointerUp(slider, { pointerId: 1 })
    fireEvent.keyDown(slider, { key: 'End' })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('lights the reserve zone and labels the level the needle is on', () => {
    const { container } = render(<FuelGauge value={0} onChange={() => {}} />)
    expect(container.querySelector('[class*="reserveLit"]')).not.toBeNull()
    expect(container.querySelectorAll('[class*="filled"]')).toHaveLength(0)
    expect(container.querySelector('[class*="labelCurrent"]').textContent).toBe('R')
  })

  it('fills the segments up to the level', () => {
    const { container } = render(<FuelGauge value={3} onChange={() => {}} />)
    expect(container.querySelectorAll('[class*="filled"]')).toHaveLength(3)
    expect(container.querySelector('[class*="reserveLit"]')).toBeNull()
  })

  it('read-only, it is one picture with its level as name and no control', () => {
    render(<FuelGauge value={1} />)
    expect(screen.getByRole('img', { name: 'Level: ¼' })).toHaveAttribute('data-level', '1')
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
  })

  it('levels run from Reserve to Full, each named by its translation key', () => {
    expect(LEVELS).toEqual([RESERVE, 1, 2, 3, FULL])
    expect(LEVELS.map(levelKey)).toEqual([0, 1, 2, 3, 4].map((n) => `container.level.${n}`))
  })
})

// With `onEmpty` the reserve zone holds two stops: Reserve in its centre and
// Empty at the dial's very end.
const EMPTY_AT = { clientX: 20, clientY: 104 }
const RESERVE_AT = { clientX: 34, clientY: 89 }

describe('FuelGauge — the Empty stop', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function renderEmptiable(props = {}) {
    const onEmpty = vi.fn()
    const result = renderDial({ value: 0, onEmpty, ...props })
    return { ...result, onEmpty }
  }
  const redZone = () => document.querySelector('[class*="emptyLit"]')

  it('released on Empty, the zone turns red and the bottle is finished two seconds later', () => {
    const { slider, onChange, onEmpty } = renderEmptiable({ value: 2 })
    fireEvent.pointerDown(slider, { pointerId: 1, ...AT[2] })
    fireEvent.pointerMove(slider, { pointerId: 1, ...EMPTY_AT })
    expect(redZone()).not.toBeNull()
    expect(slider).toHaveAttribute('aria-valuetext', 'Empty')
    expect(slider).not.toHaveAttribute('data-emptying')
    fireEvent.pointerUp(slider, { pointerId: 1, ...EMPTY_AT })
    expect(slider).toHaveAttribute('data-emptying', 'true')
    expect(document.querySelector('[class*="pulse"]')).not.toBeNull()
    act(() => vi.advanceTimersByTime(1999))
    expect(onEmpty).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    expect(onEmpty).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('the step onto Empty is felt like any other', () => {
    const { slider } = renderEmptiable()
    fireEvent.pointerDown(slider, { pointerId: 1, ...RESERVE_AT })
    expect(vibrate).not.toHaveBeenCalled()
    fireEvent.pointerMove(slider, { pointerId: 1, ...EMPTY_AT })
    expect(vibrate).toHaveBeenCalledTimes(1)
    expect(vibrate).toHaveBeenCalledWith(40)
  })

  it('without onEmpty the dial’s end is Reserve', () => {
    const { slider, onChange } = renderDial({ value: 2 })
    fireEvent.pointerDown(slider, { pointerId: 1, ...EMPTY_AT })
    fireEvent.pointerUp(slider, { pointerId: 1 })
    expect(onChange).toHaveBeenCalledWith(0)
    expect(redZone()).toBeNull()
  })

  it('Reserve sits in the centre of the reserve zone', () => {
    const { slider, onChange, onEmpty } = renderEmptiable({ value: 2 })
    fireEvent.pointerDown(slider, { pointerId: 1, ...RESERVE_AT })
    fireEvent.pointerUp(slider, { pointerId: 1 })
    expect(onChange).toHaveBeenCalledWith(0)
    act(() => vi.advanceTimersByTime(2000))
    expect(onEmpty).not.toHaveBeenCalled()
  })

  it('moving the needle within the two seconds cancels: the new level is reported, nothing is finished', () => {
    const { slider, onChange, onEmpty } = renderEmptiable({ value: 1 })
    fireEvent.pointerDown(slider, { pointerId: 1, ...EMPTY_AT })
    fireEvent.pointerUp(slider, { pointerId: 1 })
    act(() => vi.advanceTimersByTime(1500))
    fireEvent.pointerDown(slider, { pointerId: 2, ...EMPTY_AT })
    expect(slider).not.toHaveAttribute('data-emptying')
    fireEvent.pointerMove(slider, { pointerId: 2, ...AT[2] })
    fireEvent.pointerUp(slider, { pointerId: 2 })
    act(() => vi.advanceTimersByTime(5000))
    expect(onEmpty).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledWith(2)
  })

  it('leaving the page within the two seconds finishes nothing', () => {
    const { slider, onEmpty } = renderEmptiable()
    fireEvent.pointerDown(slider, { pointerId: 1, ...EMPTY_AT })
    fireEvent.pointerUp(slider, { pointerId: 1 })
    cleanup()
    act(() => vi.advanceTimersByTime(5000))
    expect(onEmpty).not.toHaveBeenCalled()
  })

  it('from the keyboard: one step below Reserve is Empty, one step back cancels, Home never empties', () => {
    const { slider, onChange, onEmpty } = renderEmptiable()
    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    expect(slider).toHaveAttribute('aria-valuetext', 'Empty')
    expect(slider).toHaveAttribute('aria-valuenow', '-1')
    fireEvent.keyDown(slider, { key: 'ArrowDown' })
    act(() => vi.advanceTimersByTime(1000))
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(slider).toHaveAttribute('aria-valuetext', 'Reserve')
    act(() => vi.advanceTimersByTime(5000))
    expect(onEmpty).not.toHaveBeenCalled()
    // Back on Reserve, where it already was: nothing to report.
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.keyDown(slider, { key: 'Home' })
    act(() => vi.advanceTimersByTime(5000))
    expect(onEmpty).not.toHaveBeenCalled()
    fireEvent.keyDown(slider, { key: 'PageDown' })
    act(() => vi.advanceTimersByTime(2000))
    expect(onEmpty).toHaveBeenCalledTimes(1)
  })

  it('Home from a level goes to Reserve', () => {
    const { slider, onChange } = renderEmptiable({ value: 2 })
    fireEvent.keyDown(slider, { key: 'Home' })
    expect(onChange).toHaveBeenCalledWith(0)
  })

  it('its range starts at Empty only with onEmpty', () => {
    const { slider } = renderEmptiable()
    expect(slider).toHaveAttribute('aria-valuemin', '-1')
    cleanup()
    expect(renderDial().slider).toHaveAttribute('aria-valuemin', '0')
  })
})
