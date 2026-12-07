import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import Icon from './Icon'
import layout from '../styles/layout.module.css'
import s from './Fold.module.css'

/**
 * A titled block that folds: its heading holds the button, the body follows it.
 *
 * The body stays mounted while folded (its data keeps loading, its state is
 * kept) and is hidden with `hidden="until-found"`, so the browser's find in
 * page still reaches it and opens the fold (`beforematch`). Where that value
 * is not supported (Safari) it is plain `hidden`: the fold still works, its
 * text is only not findable. React does not know the value nor the event, so
 * both go through the element.
 *
 * Props:
 *   title        — the heading's text
 *   open         — whether the body shows
 *   onOpenChange — called with the next state (a tap, or find in page opening it)
 *   testId       — `data-testid` of the block; the button gets `<testId>-toggle`
 */
export default function Fold({ title, open, onOpenChange, testId, children }) {
  const bodyId = useId()
  const bodyRef = useRef(null)
  const onOpenChangeRef = useRef(onOpenChange)

  useLayoutEffect(() => {
    onOpenChangeRef.current = onOpenChange
  })

  useLayoutEffect(() => {
    if (open) bodyRef.current.removeAttribute('hidden')
    else bodyRef.current.setAttribute('hidden', 'until-found')
  }, [open])

  useEffect(() => {
    const body = bodyRef.current
    const onMatch = () => onOpenChangeRef.current(true)
    body.addEventListener('beforematch', onMatch)
    return () => body.removeEventListener('beforematch', onMatch)
  }, [])

  return (
    <div className={s.fold} data-testid={testId}>
      {/* The heading wraps the button: a heading cannot sit inside one (#169). */}
      <h2 className={layout.foldHeading}>
        <button
          type="button"
          className={layout.foldToggle}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => onOpenChange(!open)}
          data-testid={testId && `${testId}-toggle`}
        >
          {/* Before the label, where the eye scans; it turns rather than swaps. */}
          <Icon name="chevron-down" size="sm" className={s.chevron} />
          <span>{title}</span>
        </button>
      </h2>
      <div id={bodyId} ref={bodyRef} className={s.body}>
        {children}
      </div>
    </div>
  )
}
