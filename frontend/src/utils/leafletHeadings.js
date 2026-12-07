// The product page owns h1 (the product) and h2 (its sections); a leaflet
// section opens below the «Patient leaflet» fold (an h2), so its headings start at h3.
const LEAFLET_TOP_LEVEL = 3

/**
 * The leaflet's headings moved under the page's own (WCAG 1.3.1): the levels
 * it uses, in order, become h3, h4… (h6 at most), so its top heading sits at
 * h3 and none is skipped, whatever levels the agency chose.
 *
 * Works on the backend's sanitised HTML: headings carry no attributes and
 * every closing tag has its opening one.
 */
export function leafletHeadings(html) {
  const used = [...new Set([...html.matchAll(/<h([1-6])>/g)].map((m) => m[1]))].sort()
  const level = new Map(used.map((from, i) => [from, Math.min(LEAFLET_TOP_LEVEL + i, 6)]))
  return html.replace(/<(\/?)h([1-6])>/g, (_, close, from) => `<${close}h${level.get(from)}>`)
}
