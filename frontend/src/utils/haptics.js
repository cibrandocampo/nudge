/**
 * One tick when a swipe reaches its stop. 10 ms was below what a Galaxy S23's
 * motor makes felt; 40 ms is a clear tap, still well apart from the refusal.
 */
export const ARMED_TICK_MS = 40

/**
 * Three short-short-long buzzes: «that could not be done». Unmistakable next to
 * the single tick of a swipe reaching its stop, so someone taking their
 * medication notices the refusal without looking at the screen.
 */
export const REFUSED_PATTERN = [70, 60, 70, 60, 160]

/** Felt where the device supports it (not on iOS); silent with reduced motion. */
export function vibrateRefused() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  navigator.vibrate?.(REFUSED_PATTERN)
}

/** The same, when what the server refused is the stock. */
export function vibrateIfOutOfStock(error) {
  if (error?.body?.code === 'insufficient_stock') vibrateRefused()
}

/** Pause between two ticks, so a fast move across several steps is felt as several. */
export const TICK_GAP_MS = 60

/**
 * One tick per step a dial moves; the same felt tap as a swipe reaching its
 * stop. A move across several steps at once (a flick) plays one tick per step.
 */
export function vibrateTick(steps = 1) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const pattern = Array.from({ length: Math.max(1, steps) * 2 - 1 }, (_, i) => (i % 2 ? TICK_GAP_MS : ARMED_TICK_MS))
  navigator.vibrate?.(pattern.length === 1 ? ARMED_TICK_MS : pattern)
}
