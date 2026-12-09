import { gtinFromLinear, parseGs1, spanishCnFromNhrn } from './gs1'

/** The formats a linear (1D) read comes as: the raw text is just the digits. */
const LINEAR_FORMATS = new Set(['EAN13', 'EAN8', 'UPCA'])

/**
 * What a scan says about a product, or null when it says nothing usable.
 *
 * A linear barcode is only a GTIN. A DataMatrix (or QR) goes through the GS1
 * parser: its GTIN, the CN in AI 712, and the lot data of that one box (lot,
 * expiry, serial), which the creation form turns into its first lot row.
 *
 * @param {string} text the decoder's raw text
 * @param {string|null} format the zxing format (`EAN13`, `DataMatrix`, …)
 * @returns {{ gtin: string, cn: string, lot: { lotNumber: string, expiryDate: string, serialNumber: string } | null } | null}
 */
export function decodeScan(text, format) {
  if (LINEAR_FORMATS.has(format)) {
    const gtin = gtinFromLinear(text)
    return gtin ? { gtin, cn: '', lot: null } : null
  }
  const parsed = parseGs1(text)
  if (!parsed) return null
  const gtin = parsed.gtin ?? ''
  const cn = spanishCnFromNhrn(parsed.nhrn) ?? ''
  if (!gtin && !cn) return null
  const lot =
    parsed.lotNumber || parsed.expiryDate || parsed.serialNumber
      ? {
          lotNumber: parsed.lotNumber ?? '',
          expiryDate: parsed.expiryDate ?? '',
          serialNumber: parsed.serialNumber ?? '',
        }
      : null
  return { gtin, cn, lot }
}

/** The search string of `GET /stock/lookup/`; empty values are left out. */
export function lookupQuery({ category, gtin, cn }) {
  const params = new URLSearchParams({ category })
  if (gtin) params.set('gtin', gtin)
  if (cn) params.set('cn', cn)
  return params.toString()
}

/**
 * The form values a lookup answer proposes, and the note to show with them.
 *
 * Only what the answer knows is proposed: a name when found, and from CIMA the
 * kind and the period after opening. The national code is the answer's (it
 * keeps one CIMA does not know); an `other` product never takes one.
 *
 * @param {object|null} answer the endpoint's JSON, or null when the call failed
 * @param {'medical'|'other'} category
 * @returns {{ fields: object, useWithin: { days: number|null, noLimit: boolean } | null, note: string }}
 *   `fields` is a partial of the form (`name`, `national_code`, `kind`); `note`
 *   is a translation key.
 */
export function formPatchFromLookup(answer, category) {
  const fields = {}
  if (category === 'medical' && answer?.national_code) fields.national_code = answer.national_code
  if (!answer || (!answer.found && answer.unavailable)) {
    return { fields, useWithin: null, note: 'stockForm.lookupUnavailable' }
  }
  if (!answer.found) return { fields, useWithin: null, note: 'stockForm.lookupNotFound' }

  fields.name = answer.name
  if (answer.source !== 'cima') return { fields, useWithin: null, note: 'stockForm.lookupFoundOff' }

  fields.kind = answer.kind
  const useWithin =
    answer.kind === 'container' ? { days: answer.use_within_days, noLimit: answer.use_within_no_limit } : null
  return { fields, useWithin, note: 'stockForm.lookupFoundCima' }
}
