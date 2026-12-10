import { describe, expect, it } from 'vitest'
import { decodeScan, formPatchFromLookup, lookupQuery } from '../stockLookup'

const GS = '\x1d'

describe('decodeScan', () => {
  it('turns a linear EAN-13 into a GTIN-14 with no lot', () => {
    expect(decodeScan('8470009345549', 'EAN13')).toEqual({ gtin: '08470009345549', cn: '', lot: null })
  })

  it('refuses a linear read with a bad check digit', () => {
    expect(decodeScan('8470009345548', 'EAN13')).toBeNull()
  })

  it('reads GTIN, lot, expiry and serial from a DataMatrix', () => {
    expect(decodeScan(`01084700093455491727123110LOT123${GS}21SER9`, 'DataMatrix')).toEqual({
      gtin: '08470009345549',
      cn: '',
      lot: { lotNumber: 'LOT123', expiryDate: '2027-12-31', serialNumber: 'SER9' },
    })
  })

  it('keeps whichever lot fields the symbol carries', () => {
    expect(decodeScan('010847000934554917271231', 'DataMatrix').lot).toEqual({
      lotNumber: '',
      expiryDate: '2027-12-31',
      serialNumber: '',
    })
    expect(decodeScan('0108470009345549' + '10LOT123', 'DataMatrix').lot).toEqual({
      lotNumber: 'LOT123',
      expiryDate: '',
      serialNumber: '',
    })
  })

  it('reads the CN from AI 712 when the GTIN is the manufacturer’s', () => {
    // 05000394176140 is not an NTIN; AI 712 carries CN 934554 + its check digit.
    expect(decodeScan(`0105000394176140${'712'}9345549`, 'DataMatrix')).toMatchObject({
      gtin: '05000394176140',
      cn: '934554',
      lot: null,
    })
  })

  it('refuses a 2D read with no product code', () => {
    expect(decodeScan('not a gs1 payload', 'QRCode')).toBeNull()
    expect(decodeScan(`10LOT123`, 'DataMatrix')).toBeNull()
  })
})

describe('lookupQuery', () => {
  it('leaves empty codes out', () => {
    expect(lookupQuery({ category: 'other', gtin: '05000394176140', cn: '' })).toBe(
      'category=other&gtin=05000394176140',
    )
    expect(lookupQuery({ category: 'medical', gtin: '', cn: '934554' })).toBe('category=medical&cn=934554')
  })
})

describe('formPatchFromLookup', () => {
  const cima = {
    source: 'cima',
    found: true,
    unavailable: false,
    national_code: '934554',
    name: 'HIDROFEROL 0,1 mg/ml GOTAS',
    kind: 'container',
    use_within_days: 28,
    use_within_no_limit: false,
  }

  it('CIMA proposes name, kind, period and code', () => {
    expect(formPatchFromLookup(cima, 'medical')).toEqual({
      fields: { national_code: '934554', name: 'HIDROFEROL 0,1 mg/ml GOTAS', kind: 'container' },
      useWithin: { days: 28, noLimit: false },
      note: 'stockForm.lookupFoundCima',
    })
  })

  it('a CIMA product counted in units proposes no period', () => {
    expect(formPatchFromLookup({ ...cima, kind: 'units', use_within_days: null }, 'medical').useWithin).toBeNull()
  })

  it('Open Food Facts proposes only the name, keeping a medical code', () => {
    const off = { ...cima, source: 'off', name: 'Relec', kind: null, national_code: '212125' }
    expect(formPatchFromLookup(off, 'medical')).toEqual({
      fields: { national_code: '212125', name: 'Relec' },
      useWithin: null,
      note: 'stockForm.lookupFoundOff',
    })
  })

  it('an other product never takes a national code', () => {
    const off = { source: 'off', found: true, unavailable: false, national_code: '', name: 'Duracell' }
    expect(formPatchFromLookup(off, 'other').fields).toEqual({ name: 'Duracell' })
  })

  it('not found, unavailable and a failed call each carry their note', () => {
    const none = { source: null, found: false, unavailable: false, national_code: '', name: '' }
    expect(formPatchFromLookup(none, 'other')).toEqual({
      fields: {},
      useWithin: null,
      note: 'stockForm.lookupNotFound',
    })
    expect(formPatchFromLookup({ ...none, unavailable: true }, 'other').note).toBe('stockForm.lookupUnavailable')
    expect(formPatchFromLookup(null, 'medical').note).toBe('stockForm.lookupUnavailable')
  })
})
