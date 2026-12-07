import { describe, expect, it } from 'vitest'
import { leafletHeadings } from '../leafletHeadings'

describe('leafletHeadings', () => {
  it('moves h1 and h2 under the page, to h3 and h4', () => {
    expect(leafletHeadings('<h1>Prospecto</h1><p>a</p><h2>1. Qué es</h2><p>b</p><h2>2. Antes</h2>')).toBe(
      '<h3>Prospecto</h3><p>a</p><h4>1. Qué es</h4><p>b</p><h4>2. Antes</h4>',
    )
  })

  it('closes the gaps between the levels the leaflet uses', () => {
    expect(leafletHeadings('<h2>A</h2><h5>B</h5><h3>C</h3>')).toBe('<h3>A</h3><h5>B</h5><h4>C</h4>')
  })

  it('never goes past h6', () => {
    expect(leafletHeadings('<h1>1</h1><h2>2</h2><h3>3</h3><h4>4</h4><h5>5</h5>')).toBe(
      '<h3>1</h3><h4>2</h4><h5>3</h5><h6>4</h6><h6>5</h6>',
    )
  })

  it('leaves HTML without headings as it is', () => {
    expect(leafletHeadings('<p>Lea todo el <strong>prospecto</strong>.</p><table><tr><th>h</th></tr></table>')).toBe(
      '<p>Lea todo el <strong>prospecto</strong>.</p><table><tr><th>h</th></tr></table>',
    )
  })
})
