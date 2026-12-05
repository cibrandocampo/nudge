import { globSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Every CSS animation stops under `prefers-reduced-motion: reduce` (#168).
 *
 * jsdom applies no CSS, so a component test cannot see this. The check reads the
 * stylesheets instead: each rule that sets `animation` must have a twin in a
 * `@media (prefers-reduced-motion: reduce)` block of the same file, with the
 * same selector and `animation: none`. A file with a reduced-motion block for
 * its transitions alone (StockRow had one) does not count.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// The spinner shows progress, not decoration: it keeps turning.
const ALLOWED = new Set(['styles/layout.module.css .spinner'])

const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '')
const selectors = (text) =>
  text
    .split(',')
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter(Boolean)

/** Splits a stylesheet into the reduced-motion blocks and everything else. */
function splitReducedMotion(css) {
  const blocks = []
  let rest = ''
  let i = 0
  const marker = /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{/g
  for (let m = marker.exec(css); m; m = marker.exec(css)) {
    rest += css.slice(i, m.index)
    let depth = 1
    let j = m.index + m[0].length
    while (depth > 0 && j < css.length) {
      if (css[j] === '{') depth += 1
      if (css[j] === '}') depth -= 1
      j += 1
    }
    blocks.push(css.slice(m.index + m[0].length, j - 1))
    i = j
    marker.lastIndex = j
  }
  return { blocks, rest: rest + css.slice(i) }
}

/** `selector { body }` pairs at the innermost level (keyframe steps included). */
const rules = (css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sel, body }))

// The shorthand or its long form: `animation-name` starts an animation too.
const animated = (body) => /(^|;|\s)animation(-name)?\s*:\s*(?!none\b)[^;]+/.test(body)
const stopped = (body) => /(^|;|\s)animation(-name)?\s*:\s*none\b/.test(body)

const FILES = globSync('**/*.css', { cwd: SRC }).sort()

describe('reduced motion', () => {
  it('finds the stylesheets', () => {
    expect(FILES.length).toBeGreaterThan(40)
  })

  it.each(FILES)('%s stops every animation under prefers-reduced-motion', (file) => {
    const css = stripComments(readFileSync(resolve(SRC, file), 'utf8'))
    const { blocks, rest } = splitReducedMotion(css)
    const stoppedHere = new Set(
      blocks.flatMap((block) =>
        rules(block)
          .filter(({ body }) => stopped(body))
          .flatMap(({ sel }) => selectors(sel)),
      ),
    )
    const missing = rules(rest)
      .filter(({ body }) => animated(body))
      .flatMap(({ sel }) => selectors(sel))
      .filter((sel) => !stoppedHere.has(sel) && !ALLOWED.has(`${relative(SRC, resolve(SRC, file))} ${sel}`))
    expect(missing).toEqual([])
  })
})
