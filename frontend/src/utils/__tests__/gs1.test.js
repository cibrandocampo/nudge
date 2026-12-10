import { describe, it, expect } from 'vitest'
import { parseGs1, parseGs1Date, isValidGtin, spanishCnFromGtin, spanishCnFromNhrn, gtinFromLinear } from '../gs1'

// FNC1 as it surfaces in decoded text.
const GS = '\u001d'
// Canonical GS1 example GTIN — its mod-10 check digit is valid.
const GTIN = '09506000134376'
// Fixed "today" so the century window is deterministic regardless of when the
// suite runs.
const TODAY = new Date('2026-08-06T12:00:00Z')

const parse = (raw) => parseGs1(raw, TODAY)

describe('parseGs1 — standard pharma payload', () => {
  it('extracts gtin, expiry, lot and serial from a GS-separated payload', () => {
    const result = parse(`01${GTIN}17280430102G3F41A${GS}21987654321098`)
    expect(result).toMatchObject({
      gtin: GTIN,
      expiryDate: '2028-04-30',
      lotNumber: '2G3F41A',
      serialNumber: '987654321098',
    })
  })

  it('reads the same fields when the serial comes before the lot', () => {
    const result = parse(`01${GTIN}1728043021123456${GS}102G3F41A`)
    expect(result).toMatchObject({
      gtin: GTIN,
      expiryDate: '2028-04-30',
      serialNumber: '123456',
      lotNumber: '2G3F41A',
    })
  })

  it('parses a payload with no GTIN', () => {
    const result = parse(`17280430102G3F41A`)
    expect(result).toMatchObject({ gtin: null, expiryDate: '2028-04-30', lotNumber: '2G3F41A' })
  })
})

describe('parseGs1 — date rules', () => {
  it('resolves day 00 to the last day of the month in a leap year', () => {
    expect(parse(`01${GTIN}17280200`).expiryDate).toBe('2028-02-29')
  })

  it('resolves day 00 to the last day of a non-leap February', () => {
    expect(parse(`01${GTIN}17270200`).expiryDate).toBe('2027-02-28')
  })

  it('places a far two-digit year in the past century', () => {
    expect(parse(`01${GTIN}17990101`).expiryDate).toBe('1999-01-01')
  })

  it('places a far two-digit year in the next century', () => {
    // Late in a century the window pushes forward instead of back: from 2080,
    // "29" is 2129, not 2029.
    expect(parseGs1Date('290101', new Date('2080-06-01T12:00:00Z'))).toBe('2129-01-01')
  })

  it('rejects an impossible month or day', () => {
    expect(parseGs1Date('281301', TODAY)).toBeNull()
    expect(parseGs1Date('280231', TODAY)).toBeNull()
  })

  it('rejects a malformed date string', () => {
    expect(parseGs1Date('28043', TODAY)).toBeNull()
    expect(parseGs1Date('2804XX', TODAY)).toBeNull()
  })

  it('reads production date and best-before when present', () => {
    const result = parse(`01${GTIN}1126010115281231`)
    expect(result.productionDate).toBe('2026-01-01')
    expect(result.bestBefore).toBe('2028-12-31')
  })
})

describe('parseGs1 — input forms', () => {
  const plain = `01${GTIN}17280430102G3F41A${GS}2112345`

  it('ignores a symbology identifier prefix', () => {
    expect(parse(`]d2${plain}`)).toEqual(parse(plain))
  })

  it('ignores a leading FNC1 character', () => {
    expect(parse(`${GS}${plain}`)).toEqual(parse(plain))
  })

  it('parses the human-readable parenthesised form', () => {
    const result = parse(`(01)${GTIN}(17)280430(10)2G3F41A(21)12345`)
    expect(result).toMatchObject({
      gtin: GTIN,
      expiryDate: '2028-04-30',
      lotNumber: '2G3F41A',
      serialNumber: '12345',
    })
  })

  it('parses a GS1 Digital Link URI', () => {
    const result = parse(`https://id.gs1.org/01/${GTIN}/10/2G3F41A?17=280430&21=12345`)
    expect(result).toMatchObject({
      gtin: GTIN,
      expiryDate: '2028-04-30',
      lotNumber: '2G3F41A',
      serialNumber: '12345',
    })
  })

  it('ignores a path prefix before the first AI segment in a Digital Link', () => {
    const result = parse(`https://example.com/shop/01/${GTIN}/10/LOT-9`)
    expect(result).toMatchObject({ gtin: GTIN, lotNumber: 'LOT-9' })
  })

  it('returns null for a malformed URI', () => {
    expect(parse('https://')).toBeNull()
  })

  it('returns null for a URL with no AI segment', () => {
    expect(parse('https://example.com/about/us')).toBeNull()
  })

  it('stops at the first non-AI path segment', () => {
    const result = parse(`https://id.gs1.org/01/${GTIN}/promo/summer`)
    expect(result.gtin).toBe(GTIN)
    expect(result.lotNumber).toBeNull()
  })

  it('ignores non-AI query parameters', () => {
    const result = parse(`https://id.gs1.org/01/${GTIN}?17=280430&utm_source=mail`)
    expect(result).toMatchObject({ gtin: GTIN, expiryDate: '2028-04-30' })
    expect(result.extras).toEqual({})
  })
})

describe('parseGs1 — refusing to guess', () => {
  it('returns null when the GTIN check digit is wrong', () => {
    expect(parse(`01095060001343771728043010LOT`)).toBeNull()
  })

  it('lets a variable field run to the end when the GS is missing', () => {
    // A malformed code with no separator: AI 10 legitimately swallows the rest.
    // Documented limitation, not something to heuristically "fix".
    const result = parse(`01${GTIN}17280430102G3F41A21123456`)
    expect(result.lotNumber).toBe('2G3F41A21123456')
    expect(result.serialNumber).toBeNull()
  })

  it('stops at an unknown AI and keeps the remainder', () => {
    const result = parse(`01${GTIN}1728043099XYZ`)
    expect(result).toMatchObject({ gtin: GTIN, expiryDate: '2028-04-30' })
    expect(result.unparsed).toBe('99XYZ')
  })

  it('stops when a fixed-length field is truncated', () => {
    const result = parse(`01${GTIN}172804`)
    expect(result.gtin).toBe(GTIN)
    expect(result.expiryDate).toBeNull()
    expect(result.unparsed).toBe('172804')
  })

  it('returns null for empty or non-barcode input', () => {
    expect(parse('')).toBeNull()
    expect(parse('   ')).toBeNull()
    expect(parse('not a barcode')).toBeNull()
    expect(parseGs1(null)).toBeNull()
    expect(parseGs1(undefined)).toBeNull()
    expect(parseGs1(42)).toBeNull()
  })
})

describe('parseGs1 — secondary identifiers', () => {
  it('reads the Spanish national code from AI 712', () => {
    const result = parse(`01${GTIN}17280430712123456${GS}102G3F41A`)
    expect(result.nhrn).toEqual({ ai: '712', value: '123456' })
    expect(result.lotNumber).toBe('2G3F41A')
  })

  it('reads other NHRN identifiers', () => {
    expect(parse(`01${GTIN}710987654`).nhrn).toEqual({ ai: '710', value: '987654' })
  })

  it('collects recognised but unmapped AIs in extras', () => {
    const result = parse(`01${GTIN}${GS}3012${GS}102G3F41A`)
    expect(result.extras).toEqual({ 30: '12' })
    expect(result.lotNumber).toBe('2G3F41A')
  })

  it('keeps the first value when an AI repeats', () => {
    const result = parse(`10FIRST${GS}10SECOND`)
    expect(result.lotNumber).toBe('FIRST')
  })
})

describe('isValidGtin', () => {
  it('accepts a correct check digit', () => {
    expect(isValidGtin(GTIN)).toBe(true)
  })

  it('rejects a wrong check digit', () => {
    expect(isValidGtin('09506000134377')).toBe(false)
  })

  it('rejects anything that is not 14 digits', () => {
    expect(isValidGtin('123')).toBe(false)
    expect(isValidGtin('0950600013437X')).toBe(false)
  })
})

// Real CNs with their printed check digit (BotPlus, all present in CIMA) and
// the FIASP pack the user owns — the set T109 verified the algorithm on.
const REAL_CNS = ['7285144', '6614266', '6057216', '6310519', '6501405', '7548461']

describe('spanishCnFromGtin', () => {
  it('extracts the CN from an NTIN', () => {
    expect(spanishCnFromGtin('08470007285144')).toBe('728514')
  })

  it('returns null for a manufacturer GTIN, whose CN travels in AI 712', () => {
    expect(spanishCnFromGtin('05705244020856')).toBeNull()
  })

  it('returns null when the check digit fails', () => {
    expect(spanishCnFromGtin('08470007285145')).toBeNull()
  })

  it('returns null for empty or non-string input', () => {
    expect(spanishCnFromGtin('')).toBeNull()
    expect(spanishCnFromGtin(undefined)).toBeNull()
  })
})

describe('spanishCnFromNhrn', () => {
  it.each(REAL_CNS)('returns the 6 canonical digits of %s', (value) => {
    expect(spanishCnFromNhrn({ ai: '712', value })).toBe(value.slice(0, 6))
  })

  it('rejects a wrong check digit instead of linking another medicine', () => {
    expect(spanishCnFromNhrn({ ai: '712', value: '7285145' })).toBeNull()
  })

  it("rejects the AEMPS FAQ's illustrative 8722513, which is not a real CN", () => {
    expect(spanishCnFromNhrn({ ai: '712', value: '8722513' })).toBeNull()
  })

  it('rejects 6 digits: AEMPS requires the check digit in AI 712', () => {
    expect(spanishCnFromNhrn({ ai: '712', value: '728514' })).toBeNull()
  })

  it('ignores another country NHRN', () => {
    expect(spanishCnFromNhrn({ ai: '710', value: '7285144' })).toBeNull()
  })

  it('returns null without an NHRN', () => {
    expect(spanishCnFromNhrn(null)).toBeNull()
    expect(spanishCnFromNhrn(undefined)).toBeNull()
    expect(spanishCnFromNhrn({ ai: '712', value: 7285144 })).toBeNull()
  })
})

describe('gtinFromLinear', () => {
  it('pads an EAN-13 to the GTIN-14 the backend stores', () => {
    // Relec roll-on: a pharmacy EAN-13, whose padded form is an NTIN.
    expect(gtinFromLinear('8470002121256')).toBe('08470002121256')
    expect(spanishCnFromGtin(gtinFromLinear('8470002121256'))).toBe('212125')
    // Duracell AA batteries.
    expect(gtinFromLinear('5000394176140')).toBe('05000394176140')
  })

  it('pads a UPC-A and an EAN-8', () => {
    expect(gtinFromLinear('036000291452')).toBe('00036000291452')
    expect(gtinFromLinear('96385074')).toBe('00000096385074')
  })

  it('refuses a misread check digit', () => {
    expect(gtinFromLinear('8470002121257')).toBeNull()
  })

  it('refuses anything that is not 8, 12 or 13 digits', () => {
    for (const text of ['', '123', '84700021212', '08470002121256', '847000212125X', null, undefined]) {
      expect(gtinFromLinear(text)).toBeNull()
    }
  })
})
