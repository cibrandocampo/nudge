import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Fuel } from 'lucide-react'
import cx from '../utils/cx'
import { FULL, LEVELS, RESERVE, levelKey } from '../utils/containers'
import { vibrateTick } from '../utils/haptics'
import s from './FuelGauge.module.css'

// The dial's geometry, in SVG units: a half circle from R (left) to F (right).
const CX = 110
const CY = 104
const R = 78
const LABEL_R = 96
const STEP = 180 / FULL // degrees between levels
const SEGMENT_GAP = 3 // degrees left blank between two segments

/**
 * The stop below Reserve: the bottle is finished. Not a level the API stores
 * (those are 0–4); reaching it calls `onEmpty`.
 */
const EMPTY = -1
/** How long the needle rests on Empty before the bottle is finished: a slipped finger can still move it. */
const EMPTY_GRACE_MS = 2000

/** Angle (degrees, 0 = right, 180 = left) of a segment's edge: level `i` starts there. */
const edgeOf = (i) => 180 - i * STEP
/**
 * Angle of the needle on a level. The reserve zone (the dial's first half step)
 * holds two stops: Reserve in its centre and Empty at its very end.
 */
const angleOf = (level) => {
  if (level === EMPTY) return 180
  if (level === RESERVE) return 180 - STEP / 4
  return edgeOf(level)
}
const point = (deg, radius) => {
  const rad = (deg * Math.PI) / 180
  return [CX + radius * Math.cos(rad), CY - radius * Math.sin(rad)]
}
const arc = (from, to, radius) => {
  const [x1, y1] = point(from, radius)
  const [x2, y2] = point(to, radius)
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius} ${radius} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`
}

/** The stop nearest to a pointer on the dial (below the centre: the closer end). */
function levelAt(event, element, stops) {
  const box = element.getBoundingClientRect()
  const x = ((event.clientX - box.left) / box.width) * 220 - CX
  const y = CY - ((event.clientY - box.top) / box.height) * 124
  const deg = y < 0 ? (x < 0 ? 180 : 0) : (Math.atan2(y, x) * 180) / Math.PI
  return stops.reduce((best, stop) => (Math.abs(angleOf(stop) - deg) < Math.abs(angleOf(best) - deg) ? stop : best))
}

function Dial({ level, emptying = false, small = false }) {
  const { t } = useTranslation()
  const empty = level === EMPTY
  return (
    <svg viewBox="0 0 220 124" className={s.svg} aria-hidden="true" focusable="false">
      {/* The reserve zone: always marked, lit when the needle is on it, red on Empty. */}
      <path
        d={arc(180, 180 - STEP / 2, R)}
        className={cx(
          s.reserveZone,
          (level === RESERVE || empty) && s.reserveLit,
          empty && s.emptyLit,
          emptying && s.pulse,
        )}
      />
      {[0, 1, 2, 3].map((i) => (
        <path
          key={i}
          d={arc(edgeOf(i) - SEGMENT_GAP / 2 - (i === 0 ? STEP / 2 : 0), edgeOf(i + 1) + SEGMENT_GAP / 2, R)}
          className={cx(s.track, i < level && s.filled)}
        />
      ))}
      {!small &&
        LEVELS.map((l) => {
          const [x, y] = point(angleOf(l), LABEL_R)
          return (
            <text key={l} x={x} y={y} className={cx(s.label, l === level && s.labelCurrent)}>
              {l === RESERVE ? 'R' : l === FULL ? 'F' : t(levelKey(l))}
            </text>
          )
        })}
      {!small && <Fuel x={CX - 58} y={CY - 26} width={20} height={20} className={s.pump} />}
      <g className={s.needle} style={{ transform: `rotate(${90 - angleOf(level)}deg)` }}>
        <line x1={CX} y1={CY} x2={CX} y2={CY - R + 14} />
      </g>
      <circle cx={CX} cy={CY} r={small ? 9 : 7} className={s.hub} />
    </svg>
  )
}

/**
 * How full an open bottle is, as a car's fuel gauge: a half-circle dial, R
 * (Reserve) on the left, F (Full) on the right, and a needle on the level.
 *
 * With `onChange` the needle moves: drag it (mouse, finger, pen) and it snaps
 * to Reserve, ¼, ½, ¾ or Full with one short vibration per step; the level is
 * reported once, on release. Arrow keys, Home and End move it a step at a time
 * (`role="slider"`, the level's name as its value).
 *
 * With `onEmpty` too, the dial has one more stop, Empty, at the very end of
 * the reserve zone (Reserve sits in its centre). The gauge is the whole
 * control, so finishing a bottle needs no word beside it: the needle on Empty
 * turns the zone red; released there, the zone pulses for `EMPTY_GRACE_MS`
 * and then `onEmpty` is called. Moving the needle in that time (a finger that
 * slipped past Reserve) cancels it and nothing is reported. Home goes to
 * Reserve, never to Empty: no jump key finishes a bottle.
 *
 * Without `onChange` it is a small read-only dial for lists ("Level: ¾").
 *
 * Reserve lights the reserve zone in the warning colours: the moment to open,
 * or buy, another bottle.
 *
 * @param {object} props
 * @param {number} props.value 0–4.
 * @param {(level: number) => void} [props.onChange] makes it interactive.
 * @param {() => void} [props.onEmpty] adds the Empty stop (interactive only).
 * @param {string} [props.legend] its accessible name (interactive only).
 * @param {boolean} [props.disabled]
 */
export default function FuelGauge({ value, onChange, onEmpty, legend, disabled = false }) {
  const { t } = useTranslation()
  // While dragging, the level under the finger; committed on release. The ref
  // holds the latest one for the handlers: a fast release can arrive before
  // React renders the last move, and the render's copy would be one step behind
  // (#223).
  const [dragLevel, setDragLevel] = useState(null)
  const dragLevelRef = useRef(null)
  const dragging = useRef(false)
  // Released on Empty: the grace timer, and whether it runs.
  const [emptying, setEmptying] = useState(false)
  const emptyTimer = useRef(null)
  const onEmptyRef = useRef(onEmpty)
  useEffect(() => {
    onEmptyRef.current = onEmpty
  })
  // Leaving the page (or the bottle leaving the list) finishes nothing.
  useEffect(() => () => clearTimeout(emptyTimer.current), [])
  const level = dragLevel ?? (emptying ? EMPTY : value)

  if (!onChange) {
    return (
      <span
        className={cx(s.gauge, s.sm)}
        role="img"
        aria-label={t('container.levelAria', { level: t(levelKey(value)) })}
        data-testid="fuel-gauge"
        data-level={value}
      >
        <Dial level={value} small />
      </span>
    )
  }

  const lowest = onEmpty ? EMPTY : RESERVE
  const stops = onEmpty ? [EMPTY, ...LEVELS] : LEVELS

  const startEmptying = () => {
    setEmptying(true)
    emptyTimer.current = setTimeout(() => {
      emptyTimer.current = null
      setEmptying(false)
      onEmptyRef.current?.()
    }, EMPTY_GRACE_MS)
  }
  const cancelEmptying = () => {
    clearTimeout(emptyTimer.current)
    emptyTimer.current = null
    setEmptying(false)
  }

  /** Where a release or a key leaves the needle: Empty waits, a level is reported if it changed. */
  const settle = (next) => {
    if (next === EMPTY) startEmptying()
    else if (next !== value) onChange(next)
  }

  const moveTo = (next) => {
    const current = dragLevelRef.current ?? value
    if (next === current) return
    vibrateTick(Math.abs(next - current))
    dragLevelRef.current = next
    setDragLevel(next)
  }

  const onPointerDown = (event) => {
    if (disabled) return
    dragging.current = true
    event.currentTarget.setPointerCapture?.(event.pointerId)
    if (emptying) {
      // A touch during the grace picks the needle up from Empty.
      cancelEmptying()
      dragLevelRef.current = EMPTY
      setDragLevel(EMPTY)
    }
    moveTo(levelAt(event, event.currentTarget, stops))
  }
  const onPointerMove = (event) => {
    if (dragging.current) moveTo(levelAt(event, event.currentTarget, stops))
  }
  const onPointerEnd = (event) => {
    if (!dragging.current) return
    dragging.current = false
    const final = event.type === 'pointercancel' ? value : (dragLevelRef.current ?? value)
    dragLevelRef.current = null
    setDragLevel(null)
    settle(final)
  }

  const KEYS = {
    ArrowRight: 1,
    ArrowUp: 1,
    PageUp: 1,
    ArrowLeft: -1,
    ArrowDown: -1,
    PageDown: -1,
  }
  const onKeyDown = (event) => {
    if (disabled) return
    const current = emptying ? EMPTY : value
    let next
    if (event.key === 'Home') next = RESERVE
    else if (event.key === 'End') next = FULL
    else if (event.key in KEYS) next = Math.min(FULL, Math.max(lowest, current + KEYS[event.key]))
    else return
    event.preventDefault()
    if (next === current) return
    vibrateTick()
    if (emptying) cancelEmptying()
    settle(next)
  }

  return (
    <div
      className={cx(s.gauge, s.md, disabled && s.disabled)}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={legend ?? t('container.levelLegend')}
      aria-valuemin={lowest}
      aria-valuemax={FULL}
      aria-valuenow={level}
      aria-valuetext={t(level === EMPTY ? 'container.level.empty' : levelKey(level))}
      aria-disabled={disabled || undefined}
      data-testid="fuel-gauge"
      data-level={level}
      data-emptying={emptying || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
    >
      <Dial level={level} emptying={emptying} />
    </div>
  )
}
