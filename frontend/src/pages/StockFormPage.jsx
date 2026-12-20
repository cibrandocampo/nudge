import { Suspense, lazy, useEffect, useId, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import FormActions from '../components/FormActions'
import CategoryChips from '../components/CategoryChips'
import FormField from '../components/FormField'
import Icon from '../components/Icon'
import QueryHandler from '../components/QueryHandler'
import ShareWithSection from '../components/ShareWithSection'
import { useContacts } from '../hooks/useContacts'
import { useServerReachable } from '../hooks/useServerReachable'
import { useScannerAvailable } from '../hooks/useScannerAvailable'
import { lookupProduct } from '../hooks/useStockLookup'
import { useFieldDisclosure } from '../hooks/useFieldDisclosure'
import { useStock, useStockGroups } from '../hooks/useStock'
import { useCreateStock } from '../hooks/mutations/useCreateStock'
import { useCreateStockLot } from '../hooks/mutations/useCreateStockLot'
import { useSetMyStockGroups } from '../hooks/mutations/useSetMyStockGroups'
import { useUpdateStock } from '../hooks/mutations/useUpdateStock'
import { useToast } from '../components/useToast'
import cx from '../utils/cx'
import { errorToastMessage } from '../utils/errors'
import { shouldAutoFocus, showInvalid } from '../utils/forms'
import { isValidGtin, spanishCnFromGtin } from '../utils/gs1'
import { parseIntSafe } from '../utils/number'
import buttons from '../styles/buttons.module.css'
import forms from '../styles/forms.module.css'
import layout from '../styles/layout.module.css'
import s from './StockFormPage.module.css'
import AlertBanner from '../components/AlertBanner'
import BackLink from '../components/BackLink'
import OptionCards from '../components/OptionCards'
import StockValuesConfirmModal from '../components/StockValuesConfirmModal'
import UseWithinField from '../components/UseWithinField'
import { periodBody, periodOf, splitPeriod } from '../utils/containers'
import { decodeScan, formPatchFromLookup } from '../utils/stockLookup'

const BarcodeScannerModal = lazy(() => import('../components/BarcodeScannerModal'))
// What the scanner reads for each category: a medicine's Bidi (DataMatrix) or
// its barcode; anything else only has a barcode.
const SCAN_MODE = { medical: 'any', other: 'linear' }

// Step ①: what the product is. Keys spelled out so they can be grepped.
const CATEGORIES = {
  medical: { icon: 'cross', label: 'stockForm.categoryMedical', hint: 'stockForm.categoryMedicalHint' },
  other: { icon: 'shopping-cart', label: 'stockForm.categoryOther', hint: 'stockForm.categoryOtherHint' },
}

// How the product is counted: the kind field's cards and the scan review's labels.
const KINDS = {
  units: { label: 'stockForm.kindUnits', hint: 'stockForm.kindUnitsHint' },
  container: { label: 'stockForm.kindContainer', hint: 'stockForm.kindContainerHint' },
}

/** Steps ① and ②: a list of cards, each one button that moves the flow on. */
function ChoiceCards({ choices }) {
  return (
    <ul className={s.categoryChoices}>
      {choices.map(({ key, icon, label, hint, onClick, testId }) => (
        <li key={key}>
          <button type="button" className={s.categoryChoice} onClick={onClick} data-testid={testId}>
            <Icon name={icon} size="lg" className={s.categoryIcon} />
            <span className={s.categoryLabel}>{label}</span>
            {hint && <span className={s.categoryHint}>{hint}</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}

/** A "use within" value as words, for the scan review: "2 months", "no limit", or blank. */
function describePeriod({ days, noLimit }, t) {
  if (noLimit) return t('container.noLimit')
  if (!days) return ''
  const { amount, unit } = splitPeriod(days)
  return t(`stockForm.period.${unit}`, { count: Number(amount) })
}

const EMPTY_FORM = { name: '', gtin: '', national_code: '', default_lot_quantity: '', kind: 'units' }
// `crypto.randomUUID` requires a secure context (HTTPS or localhost).
// Production may run over plain HTTP on a LAN (Synology) and e2e hits
// `host.docker.internal`, where the API is unavailable. The fallback
// is good enough for a local list key — it is never persisted.
let nextBatchUid = 0
const newBatchUid = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  nextBatchUid += 1
  return `batch-${Date.now()}-${nextBatchUid}`
}
// A new batch row starts at the product's default quantity when the user has
// typed one, so adding three boxes of the same product is three clicks rather
// than three clicks and three numbers.
const EMPTY_BATCH = (quantity = '') => ({
  uid: newBatchUid(),
  quantity,
  expiry_date: '',
  lot_number: '',
  serial_number: '',
})

// Folded until asked for, exactly as in `AddLotForm`. Disclosure is list-wide
// rather than per row: someone registering six scanned boxes wants the field
// once, not six times.
const FOLDABLE = ['lot', 'serial']

export default function StockFormPage() {
  const { id } = useParams()
  const isEditing = Boolean(id)
  const stockId = isEditing ? Number(id) : null
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { showToast } = useToast()

  const { data: stock, isLoading: stockLoading, isError: stockError, error: stockErrorObj } = useStock(stockId)
  const { data: groups = [] } = useStockGroups()
  const { data: contacts = [] } = useContacts()
  const createStock = useCreateStock()
  const updateStock = useUpdateStock()
  const createStockLot = useCreateStockLot()
  const setMyGroups = useSetMyStockGroups()
  const reachable = useServerReachable()
  const isOwner = !isEditing || stock?.is_owner !== false

  // Create starts by asking what the product is (step ①): the answer decides
  // the fields. `null` until chosen; editing never asks (T255 shows it there).
  const [category, setCategory] = useState(null)
  // After step ①: "do you have the pack at hand?" (`pack`), the scanner
  // (`scanning`), the lookup (`busy`), then the form. Straight to the form when
  // there is no scanner to offer.
  const [stage, setStage] = useState('form')
  const scannerAvailable = useScannerAvailable()
  const [scanNotice, setScanNotice] = useState(null)
  // What the lookup said, shown above the name until the user types one.
  const [lookupNote, setLookupNote] = useState(null)
  const lookupRef = useRef(null)
  const gtinId = useId()
  const gtinErrorId = useId()
  // The scan button beside the barcode: `scanning`, then `busy` while the
  // lookup runs; null when idle. On edit its proposal goes through `review`.
  const [fieldScan, setFieldScan] = useState(null)
  const [review, setReview] = useState(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [myGroups, setMyGroupIds] = useState([])
  const [sharedWith, setSharedWith] = useState([])
  const [batches, setBatches] = useState([])
  const [errors, setErrors] = useState({})
  const formRef = useRef(null)
  const [submitting, setSubmitting] = useState(false)
  const disclosure = useFieldDisclosure(FOLDABLE)
  const [useWithin, setUseWithin] = useState({ days: null, noLimit: false })
  // Remounts the period field when an edited stock arrives, so it shows the
  // stored period rather than the empty one it started with.
  const [loadedVersion, setLoadedVersion] = useState(0)

  useEffect(() => {
    if (!isEditing || !stock) return
    setForm({
      name: stock.name ?? '',
      gtin: stock.gtin ?? '',
      national_code: stock.national_code ?? '',
      default_lot_quantity: stock.default_lot_quantity ?? '',
      kind: stock.kind ?? 'units',
    })
    // A stock from the offline cache of an older release has no category yet:
    // the same rule as the migration, a national code means medical.
    setCategory(stock.category ?? (stock.national_code ? 'medical' : 'other'))
    setUseWithin(periodOf(stock))
    setLoadedVersion((v) => v + 1)
    setMyGroupIds(stock.my_groups ?? [])
    setSharedWith(Array.isArray(stock.shared_with) ? stock.shared_with : [])
  }, [isEditing, stock])

  const field = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  // Bottles hold one per lot: the default is always 1 and the field is not shown.
  const isContainer = form.kind === 'container'
  const batchQuantity = isContainer ? '1' : form.default_lot_quantity
  // Units and bottles cannot be converted into each other once the stock has
  // anything recorded; the server enforces it (`kind_locked`), the form says so.
  const kindLocked = isEditing && ((stock?.lots ?? []).length > 0 || (stock?.open_containers ?? []).length > 0)

  const chooseCategory = (value) => {
    setCategory(value)
    setStage(scannerAvailable ? 'pack' : 'form')
  }

  // The values a lookup answer meets when it lands: read here rather than from
  // the render that started it, so typing meanwhile is not overwritten by a
  // stale copy of the form.
  const latest = useRef(null)
  useEffect(() => {
    latest.current = { form, useWithin, batchQuantity }
  })

  /**
   * The lot data of a medicine's Bidi into the first lot row: a new row when
   * there is none, else the codes over the first row's (its quantity kept).
   */
  const fillLotFromScan = ({ lotNumber, expiryDate, serialNumber }) => {
    const codes = { expiry_date: expiryDate, lot_number: lotNumber, serial_number: serialNumber }
    setBatches((prev) =>
      prev.length
        ? [{ ...prev[0], ...codes }, ...prev.slice(1)]
        : [{ ...EMPTY_BATCH(latest.current.batchQuantity || '1'), ...codes }],
    )
    if (lotNumber) disclosure.reveal('lot')
    if (serialNumber) disclosure.reveal('serial')
  }

  /**
   * Asks the lookup about a scan; `onAnswer` gets the form patch it proposes
   * (`formPatchFromLookup`). A newer lookup, "Fill in by hand" or leaving the
   * page aborts it, so a late answer never lands.
   */
  const startLookup = (scan, onAnswer) => {
    lookupRef.current?.abort()
    const controller = new AbortController()
    lookupRef.current = controller
    lookupProduct({ category, gtin: scan.gtin, cn: category === 'medical' ? scan.cn : '', signal: controller.signal })
      .catch((err) => (err?.name === 'AbortError' ? undefined : null))
      .then((answer) => {
        if (answer === undefined || controller.signal.aborted) return
        onAnswer(formPatchFromLookup(answer, category))
      })
  }

  /** A lookup's proposal written straight into the form (creation). */
  const applyPatch = (patch) => {
    setForm((f) => ({ ...f, ...patch.fields }))
    if (patch.useWithin) {
      setUseWithin(patch.useWithin)
      setLoadedVersion((v) => v + 1)
    }
    setLookupNote(patch.note)
  }

  /** The codes of a read, or null after saying it is unusable (the scanner keeps going). */
  const readScan = (text, format) => {
    const scan = decodeScan(text, format)
    setScanNotice(scan ? null : t('scan.errorUnrecognised'))
    return scan
  }

  /**
   * A read from the scanner. Unusable → `false` keeps it scanning with a notice.
   * Otherwise the codes go into the form at once (they are known locally) and
   * the lookup proposes the rest.
   */
  const handleDecoded = (text, format) => {
    const scan = readScan(text, format)
    if (!scan) return false
    setForm((f) => ({ ...f, gtin: scan.gtin, national_code: category === 'medical' ? scan.cn : '' }))
    if (category === 'medical' && scan.lot) fillLotFromScan(scan.lot)
    setStage('busy')
    startLookup(scan, (patch) => {
      applyPatch(patch)
      setStage('form')
    })
  }

  /**
   * What a proposal would change in the edited form, as the review dialog lists it.
   *
   * The period only means something for a bottle. A stock becoming one gets it
   * in the same row as the kind (taken or left together), so a units stock is
   * never left with a period it does not use; a stock that already is one gets
   * it as its own row.
   */
  const reviewRows = (patch) => {
    const { form: current, useWithin: currentPeriod } = latest.current
    const rows = []
    const { name, kind } = patch.fields
    const period = patch.useWithin
    if (name && name !== current.name) rows.push({ field: 'name', current: current.name, next: name })
    if (kind && kind !== current.kind && !kindLocked) {
      const next = t(KINDS[kind].label)
      const nextPeriod = period ? describePeriod(period, t) : ''
      rows.push({
        field: 'kind',
        current: t(KINDS[current.kind].label),
        next: nextPeriod ? `${next} · ${nextPeriod}` : next,
      })
    } else if (
      period &&
      current.kind === 'container' &&
      (period.days !== currentPeriod.days || period.noLimit !== currentPeriod.noLimit)
    ) {
      rows.push({ field: 'use_within', current: describePeriod(currentPeriod, t), next: describePeriod(period, t) })
    }
    return rows
  }

  const handleFieldDecoded = (text, format) => {
    const scan = readScan(text, format)
    if (!scan) return false
    setLookupNote(null)
    // A barcode carries no national code: the one the form has stays.
    setForm((f) => ({ ...f, gtin: scan.gtin, ...(category === 'medical' && scan.cn && { national_code: scan.cn }) }))
    // An edit has no lot rows: a Bidi's lot data is for the creation only.
    if (!isEditing && category === 'medical' && scan.lot) fillLotFromScan(scan.lot)
    setFieldScan('busy')
    startLookup(scan, (patch) => {
      setFieldScan(null)
      if (!isEditing) {
        applyPatch(patch)
        return
      }
      const { national_code: code } = patch.fields
      if (code) setForm((f) => ({ ...f, national_code: code }))
      const rows = reviewRows(patch)
      if (rows.length) setReview({ rows, patch })
      else setLookupNote(patch.fields.name ? 'stockForm.scanNoChanges' : patch.note)
    })
  }

  /** The review's checked fields into the form; nothing is saved until Save. */
  const applyReview = (fields) => {
    const { patch } = review
    const take = new Set(fields)
    setForm((f) => ({
      ...f,
      ...(take.has('name') && { name: patch.fields.name }),
      ...(take.has('kind') && { kind: patch.fields.kind }),
    }))
    if (patch.useWithin && (take.has('kind') || take.has('use_within'))) {
      setUseWithin(patch.useWithin)
      setLoadedVersion((v) => v + 1)
    }
    setReview(null)
  }

  const fillByHand = () => {
    lookupRef.current?.abort()
    setStage('form')
  }

  // Unmounting mid-lookup (Back) must not leave a request whose answer lands nowhere.
  useEffect(() => () => lookupRef.current?.abort(), [])

  const onNameChange = (e) => {
    setLookupNote(null)
    field('name')(e)
  }

  const addBatch = () => setBatches((prev) => [...prev, EMPTY_BATCH(batchQuantity)])
  const removeBatch = (uid) => setBatches((prev) => prev.filter((b) => b.uid !== uid))
  const updateBatch = (uid, key, value) =>
    setBatches((prev) => prev.map((b) => (b.uid === uid ? { ...b, [key]: value } : b)))

  const validate = () => {
    const err = {}
    if (isOwner && !form.name.trim()) err.name = t('stockForm.errorNameRequired')
    // Mirrors the serializer (`is_valid_gtin` in serializers.py): both must
    // agree, or a code the scanner accepts would be refused on save.
    const gtin = form.gtin.trim()
    if (isOwner && gtin && !isValidGtin(gtin)) err.gtin = t('stockForm.errorGtin')
    const quantity = String(form.default_lot_quantity).trim()
    if (isOwner && !isContainer && quantity && parseIntSafe(quantity, 0) < 1) {
      err.default_lot_quantity = t('stockForm.errorDefaultLotQuantity')
    }
    if (!isEditing && batches.length > 0) {
      const badIndex = batches.findIndex((b) => parseIntSafe(b.quantity, -1) <= 0)
      if (badIndex !== -1) {
        err.batches = t('stockForm.errorLotQuantity')
      } else {
        // The rows are created in parallel (`Promise.allSettled` below), so two
        // sharing a serial would race into the unique constraint and surface as
        // a partial failure that does not say which row lost. Caught here
        // instead, before anything is created.
        //
        // Blank serials are not duplicates of each other: most boxes carry
        // none. Serials are compared case-sensitively — GS1 AI 21 is a
        // case-sensitive field, so `ab1` and `AB1` are different boxes.
        const serials = batches.map((b) => b.serial_number.trim()).filter(Boolean)
        if (new Set(serials).size !== serials.length) err.batches = t('stockForm.errorDuplicateSerial')
      }
    }
    return err
  }

  /**
   * The default quantity to store on the product.
   *
   * Typed value wins. When it was left blank, the first batch row stands in —
   * the user is telling us how many units a box holds by entering one. Product
   * creation never prompts about a mismatch: both numbers were typed on this
   * same screen seconds apart, so there is no pre-existing value to defend.
   */
  const resolvedDefaultLotQuantity = () => {
    if (isContainer) return 1
    const typed = parseIntSafe(String(form.default_lot_quantity).trim(), 0)
    if (typed > 0) return typed
    const firstBatch = parseIntSafe(batches[0]?.quantity, 0)
    return firstBatch > 0 ? firstBatch : null
  }

  // An NTIN (a Spanish GTIN) carries the CN: the field then shows it, read-only,
  // and nothing is sent — the backend derives it from the GTIN on save.
  const derivedCn = spanishCnFromGtin(form.gtin.trim())
  // An `other` product never carries one, even inside its GTIN (see the serializer).
  const isOther = category === 'other'
  const nationalCodeBody = isOther
    ? { national_code: '' }
    : derivedCn
      ? {}
      : { national_code: form.national_code.trim() }

  /**
   * Map a rejected save to the form. The serializer refuses a CN that is not
   * one (or contradicts the GTIN) as a field error; DRF turns its detail into
   * plain strings, so the `code` does not survive and one translated message
   * covers both cases. Anything else stays a form-level error.
   */
  const submitErrors = (err) => {
    if (err?.body?.national_code) return { national_code: t('stockForm.errorNationalCode') }
    if (err?.body?.kind) return { kind: t('stockForm.kindLocked') }
    return { submit: errorToastMessage(err, t) }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const err = validate()
    if (Object.keys(err).length) {
      showInvalid(formRef.current, () => setErrors(err))
      return
    }
    setErrors({})
    setSubmitting(true)

    try {
      if (isEditing) {
        if (isOwner) {
          await updateStock.mutateAsync({
            stockId,
            stockName: form.name.trim(),
            patch: {
              name: form.name.trim(),
              shared_with: sharedWith,
              gtin: form.gtin.trim(),
              ...nationalCodeBody,
              category,
              default_lot_quantity: isContainer ? 1 : parseIntSafe(String(form.default_lot_quantity).trim(), 0) || null,
              ...(!kindLocked && { kind: form.kind }),
              ...(form.kind === 'container' && periodBody(useWithin)),
            },
            updatedAt: stock?.updated_at,
          })
        }
        const current = stock?.my_groups ?? []
        const changed = current.length !== myGroups.length || myGroups.some((groupId) => !current.includes(groupId))
        if (changed) await setMyGroups.mutateAsync({ stockId, groups: myGroups })
        navigate(`/inventory/${stockId}`)
        return
      }

      const created = await createStock.mutateAsync({
        name: form.name.trim(),
        myGroups,
        category,
        gtin: form.gtin.trim(),
        nationalCode: nationalCodeBody.national_code ?? '',
        defaultLotQuantity: resolvedDefaultLotQuantity(),
        kind: form.kind,
        useWithin: form.kind === 'container' ? useWithin : null,
      })
      const newStockId = created?.id
      if (!newStockId) {
        setErrors({ submit: t('common.actionError') })
        return
      }

      // Create all requested batches in parallel. If any fails the stock
      // stays created — user can retry the missing batches from detail.
      if (batches.length > 0) {
        const results = await Promise.allSettled(
          batches.map((b) =>
            createStockLot.mutateAsync({
              stockId: newStockId,
              stockName: form.name.trim(),
              quantity: parseIntSafe(b.quantity),
              expiryDate: b.expiry_date || null,
              lotNumber: b.lot_number || '',
              serialNumber: b.serial_number.trim(),
            }),
          ),
        )
        const failed = results.filter((r) => r.status === 'rejected')
        if (failed.length > 0) {
          // Creating a lot is online-only (#258): with the server gone meanwhile it says so.
          showToast({
            type: 'error',
            message: t('stockForm.batchesPartial', {
              failed: failed.length,
              detail: errorToastMessage(failed[0].reason, t),
            }),
          })
        }
      }

      if (sharedWith.length > 0) {
        try {
          await updateStock.mutateAsync({
            stockId: newStockId,
            stockName: form.name.trim(),
            patch: { shared_with: sharedWith },
            updatedAt: created.updated_at,
          })
        } catch (err) {
          // The product exists; sharing can be done again from edit, but the user must know.
          showToast({ type: 'error', message: t('stockForm.sharePartial', { detail: errorToastMessage(err, t) }) })
        }
      }

      navigate(`/inventory/${newStockId}`)
    } catch (err) {
      const next = submitErrors(err)
      showInvalid(formRef.current, () => setErrors(next))
    } finally {
      setSubmitting(false)
    }
  }

  const disabledCreate = !isEditing && !reachable

  // The category chosen in step ①, with a way back to it.
  const chosenCategory = category && (
    <p className={s.categoryChosen}>
      <Icon name={CATEGORIES[category].icon} size="sm" />
      <span>{t(CATEGORIES[category].label)}</span>
      <button
        type="button"
        className={cx(buttons.btn, buttons.text, s.categoryChange)}
        onClick={() => {
          lookupRef.current?.abort()
          setCategory(null)
        }}
        data-testid="stock-category-change"
      >
        {t('stockForm.categoryChange')}
      </button>
    </p>
  )

  return (
    <QueryHandler
      isLoading={isEditing && stockLoading}
      isError={isEditing && stockError}
      error={stockErrorObj}
      data={isEditing ? stock : undefined}
      notFound={isEditing && !stockLoading && !stockError && !stock}
      notFoundKey="stockDetail.notFound"
    >
      <div className={s.container}>
        <div className={s.topBar}>
          <BackLink onClick={() => navigate(-1)}>{t('common.backToInventory')}</BackLink>
          <h1 className={layout.pageTitle}>{isEditing ? t('stockForm.editTitle') : t('stockForm.newTitle')}</h1>
        </div>

        {!isEditing && category === null ? (
          <section className={s.categoryStep} aria-labelledby="stock-category-question">
            <h2 id="stock-category-question" className={s.categoryQuestion}>
              {t('stockForm.categoryQuestion')}
            </h2>
            <ChoiceCards
              choices={Object.entries(CATEGORIES).map(([value, { icon, label, hint }]) => ({
                key: value,
                icon,
                label: t(label),
                hint: t(hint),
                onClick: () => chooseCategory(value),
                testId: `stock-category-${value}`,
              }))}
            />
          </section>
        ) : !isEditing && stage !== 'form' ? (
          <section
            className={s.categoryStep}
            // The busy state replaces the question: it names itself (`role="status"`).
            aria-labelledby={stage === 'busy' ? undefined : 'stock-pack-question'}
          >
            {chosenCategory}
            {stage === 'busy' ? (
              <div className={s.lookupBusy} role="status">
                <div className={layout.spinner} data-testid="spinner" />
                <p>{t('stockForm.lookupBusy')}</p>
                <button
                  type="button"
                  className={cx(buttons.btn, buttons.secondary)}
                  onClick={fillByHand}
                  data-testid="lookup-fill-by-hand"
                >
                  {t('stockForm.packManual')}
                </button>
              </div>
            ) : (
              <>
                <h2 id="stock-pack-question" className={s.categoryQuestion}>
                  {t('stockForm.packQuestion')}
                </h2>
                {category === 'medical' && <p className={forms.helpText}>{t('stockForm.packHintMedical')}</p>}
                <ChoiceCards
                  choices={[
                    {
                      key: 'scan',
                      icon: 'scan-line',
                      label: t('stockForm.packScan'),
                      onClick: () => setStage('scanning'),
                      testId: 'stock-pack-scan',
                    },
                    {
                      key: 'manual',
                      icon: 'pencil',
                      label: t('stockForm.packManual'),
                      onClick: () => setStage('form'),
                      testId: 'stock-pack-manual',
                    },
                  ]}
                />
              </>
            )}
            {stage === 'scanning' && (
              <Suspense fallback={null}>
                <BarcodeScannerModal
                  mode={SCAN_MODE[category]}
                  onDecoded={handleDecoded}
                  onClose={() => setStage((current) => (current === 'scanning' ? 'form' : current))}
                  onManual={() => setStage('form')}
                  notice={scanNotice}
                />
              </Suspense>
            )}
          </section>
        ) : (
          <>
            <form ref={formRef} onSubmit={handleSubmit} className={s.form} noValidate>
              {!isEditing && chosenCategory}
              <section className={forms.formSection}>
                {isEditing && category && (
                  <FormField label={t('stockForm.categoryLabel')}>
                    <OptionCards
                      name="category"
                      label={t('stockForm.categoryLabel')}
                      value={category}
                      disabled={!isOwner}
                      options={Object.entries(CATEGORIES).map(([value, { icon, label, hint }]) => ({
                        value,
                        label: t(label),
                        hint: t(hint),
                        icon,
                      }))}
                      onChange={setCategory}
                    />
                    {category === 'other' && stock?.national_code && (
                      <AlertBanner icon="alert-triangle">{t('stockForm.categoryOtherDropsCn')}</AlertBanner>
                    )}
                  </FormField>
                )}
                {lookupNote && (
                  <p className={s.lookupNote} role="status" data-testid="lookup-note">
                    <Icon name="info" size="sm" className={s.lookupNoteIcon} />
                    <span>{t(lookupNote)}</span>
                  </p>
                )}
                <FormField label={t('stockForm.nameLabel')} error={errors.name} required>
                  <div className={isOwner ? undefined : forms.lockedInput}>
                    <input
                      className={forms.input}
                      value={form.name}
                      onChange={onNameChange}
                      placeholder={t('stockForm.namePlaceholder')}
                      autoFocus={isOwner && shouldAutoFocus()}
                      aria-invalid={errors.name ? true : undefined}
                      disabled={!isOwner}
                    />
                    {!isOwner && (
                      <span className={forms.lockBadge} aria-hidden="true">
                        <Icon name="lock" size="sm" />
                      </span>
                    )}
                  </div>
                </FormField>

                <FormField label={t('stockForm.groupLabel')}>
                  <CategoryChips groups={groups} value={myGroups} onChange={setMyGroupIds} />
                </FormField>

                {/* Product identity. Both optional and learned from scans over time,
                but typed here by anyone who already knows them. Owner-only, like
                the name: the API restricts every stock write to its owner. */}
                {isOwner && (
                  <>
                    <FormField
                      label={t(isOther ? 'stockForm.barcodeLabel' : 'stockForm.gtinLabel')}
                      error={errors.gtin}
                      controlId={gtinId}
                      errorId={gtinErrorId}
                    >
                      <div className={s.codeRow}>
                        <input
                          id={gtinId}
                          // Never `type="number"`: a GTIN's leading zero is
                          // significant and a numeric input would drop it.
                          type="text"
                          inputMode="numeric"
                          className={forms.input}
                          value={form.gtin}
                          onChange={field('gtin')}
                          placeholder={t('stockForm.gtinPlaceholder')}
                          maxLength={14}
                          aria-invalid={errors.gtin ? true : undefined}
                          aria-describedby={errors.gtin ? gtinErrorId : undefined}
                        />
                        {scannerAvailable && (
                          <button
                            type="button"
                            className={cx(buttons.icon, buttons.outlined)}
                            onClick={() => setFieldScan('scanning')}
                            disabled={fieldScan === 'busy'}
                            aria-label={t('stockForm.scanBarcode')}
                            data-testid="stock-gtin-scan"
                          >
                            {fieldScan === 'busy' ? (
                              <span className={cx(layout.spinner, s.buttonSpinner)} />
                            ) : (
                              <Icon name="scan-line" />
                            )}
                          </button>
                        )}
                      </div>
                    </FormField>
                    {fieldScan === 'busy' && (
                      <p className={s.lookupNote} role="status" data-testid="lookup-busy">
                        {t('stockForm.lookupBusy')}
                      </p>
                    )}

                    {!isOther && (
                      <FormField
                        label={t('stockForm.nationalCodeLabel')}
                        error={errors.national_code}
                        hint={derivedCn ? t('stockForm.nationalCodeDerived') : t('stockForm.nationalCodeHelp')}
                      >
                        {/* A derived code wears the same lock as a guest's name: same
                      meaning — shown, but not editable here. */}
                        <div className={derivedCn ? forms.lockedInput : undefined}>
                          <input
                            // Text, like the GTIN: the printed form carries a dot
                            // (`728514.4`) and the backend normalises whatever is typed.
                            type="text"
                            inputMode="numeric"
                            className={forms.input}
                            value={derivedCn ?? form.national_code}
                            onChange={field('national_code')}
                            placeholder={t('stockForm.nationalCodePlaceholder')}
                            maxLength={8}
                            // Read-only rather than disabled: the derived code can still
                            // be selected and copied.
                            readOnly={Boolean(derivedCn)}
                            aria-label={t('stockForm.nationalCodeLabel')}
                            data-testid="national-code-input"
                          />
                          {derivedCn && (
                            <span className={forms.lockBadge} aria-hidden="true">
                              <Icon name="lock" size="sm" />
                            </span>
                          )}
                        </div>
                        {/* Many boxes have no Datamatrix to scan: say what the code looks like
                      and where it is printed. Not needed once a scan has filled it. */}
                        {!derivedCn && (
                          <details className={s.cnHelp}>
                            <summary>
                              <Icon name="info" size="sm" />
                              {t('stockForm.nationalCodeWhere')}
                            </summary>
                            <p>{t('stockForm.nationalCodeWhereBody')}</p>
                          </details>
                        )}
                      </FormField>
                    )}

                    {!isContainer && (
                      <FormField label={t('stockForm.defaultLotQuantityLabel')} error={errors.default_lot_quantity}>
                        <input
                          type="number"
                          min={1}
                          className={forms.input}
                          value={form.default_lot_quantity}
                          onChange={field('default_lot_quantity')}
                          // `FormField` renders the label as a sibling, not a wrapper
                          // (see its docstring), so the accessible name has to come
                          // from here or the control has none.
                          aria-label={t('stockForm.defaultLotQuantityLabel')}
                        />
                      </FormField>
                    )}
                  </>
                )}
              </section>

              {isOwner && (
                <section className={forms.formSection}>
                  <FormField
                    label={t('stockForm.kindLabel')}
                    error={errors.kind}
                    hint={kindLocked ? t('stockForm.kindLocked') : undefined}
                  >
                    <OptionCards
                      name="kind"
                      label={t('stockForm.kindLabel')}
                      value={form.kind}
                      disabled={kindLocked}
                      options={Object.entries(KINDS).map(([value, { label, hint }]) => ({
                        value,
                        label: t(label),
                        hint: t(hint),
                      }))}
                      onChange={(kind) => setForm((f) => ({ ...f, kind }))}
                    />
                  </FormField>
                  {form.kind === 'container' && (
                    <FormField label={t('container.useWithin')} hint={t('container.useWithinHint')}>
                      <UseWithinField key={loadedVersion} value={useWithin} onChange={setUseWithin} />
                    </FormField>
                  )}
                </section>
              )}

              {isOwner && (
                <ShareWithSection
                  value={sharedWith}
                  onChange={setSharedWith}
                  contacts={contacts}
                  label={t('stockForm.sharedLabel')}
                />
              )}

              {!isEditing && (
                <section className={forms.formSection}>
                  <div className={forms.formSectionHeader}>
                    <span className={forms.formSectionTitle}>{t('stockForm.batchesLabel')}</span>
                    <button
                      type="button"
                      className={cx(buttons.btn, buttons.secondary, buttons.formSecondaryBtn)}
                      onClick={addBatch}
                    >
                      <Icon name="plus" size="sm" />
                      <span>{t('stockForm.addBatch')}</span>
                    </button>
                  </div>
                  {batches.length === 0 ? (
                    <p className={forms.helpText}>{t('stockForm.batchesEmpty')}</p>
                  ) : (
                    <ul className={s.batchesList}>
                      {batches.map((b, idx) => (
                        <li key={b.uid} className={s.batchRow}>
                          <div className={s.batchFields}>
                            <label className={s.batchField}>
                              <span className={s.batchFieldLabel}>{t('stockForm.lotQuantity')}</span>
                              <input
                                className={cx(forms.input, s.batchInputQty)}
                                type="number"
                                min={1}
                                value={b.quantity}
                                onChange={(e) => updateBatch(b.uid, 'quantity', e.target.value)}
                                aria-label={t('stockForm.batchQuantityAria', { index: idx + 1 })}
                              />
                            </label>
                            <label className={s.batchField}>
                              <span className={s.batchFieldLabel}>{t('stockForm.lotExpiry')}</span>
                              <input
                                className={forms.input}
                                type="date"
                                value={b.expiry_date}
                                onChange={(e) => updateBatch(b.uid, 'expiry_date', e.target.value)}
                                aria-label={t('stockForm.batchExpiryAria', { index: idx + 1 })}
                              />
                            </label>
                            {disclosure.isRevealed('lot') && (
                              <label className={cx(s.batchField, s.batchFieldFlex)}>
                                <span className={s.batchFieldLabel}>{t('inventory.lotNumber')}</span>
                                <input
                                  className={forms.input}
                                  type="text"
                                  value={b.lot_number}
                                  onChange={(e) => updateBatch(b.uid, 'lot_number', e.target.value)}
                                  aria-label={t('stockForm.batchLotAria', { index: idx + 1 })}
                                />
                              </label>
                            )}
                            {disclosure.isRevealed('serial') && (
                              <label className={cx(s.batchField, s.batchFieldFlex)}>
                                <span className={s.batchFieldLabel}>{t('inventory.lotSerial')}</span>
                                <input
                                  className={forms.input}
                                  type="text"
                                  // The model caps `serial_number` at 20, the GS1
                                  // AI 21 limit; past it the backend answers 400.
                                  maxLength={20}
                                  value={b.serial_number}
                                  onChange={(e) => updateBatch(b.uid, 'serial_number', e.target.value)}
                                  aria-label={t('stockForm.batchSerialAria', { index: idx + 1 })}
                                />
                              </label>
                            )}
                          </div>
                          <button
                            type="button"
                            className={cx(buttons.icon, buttons.iconDanger, s.batchRemove)}
                            onClick={() => removeBatch(b.uid)}
                            aria-label={t('stockForm.removeBatch', { index: idx + 1 })}
                            title={t('stockForm.removeBatch', { index: idx + 1 })}
                          >
                            <Icon name="x" size="sm" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {batches.length > 0 && disclosure.hasHidden && (
                    <button
                      type="button"
                      className={s.moreFieldsBtn}
                      onClick={disclosure.revealAll}
                      data-testid="more-fields"
                    >
                      <Icon name="plus" size="sm" />
                      <span>{t('inventory.moreFields')}</span>
                    </button>
                  )}
                  {errors.batches && (
                    <p className={forms.error} data-invalid="true" tabIndex={-1}>
                      {errors.batches}
                    </p>
                  )}
                </section>
              )}

              {errors.submit && (
                <p className={forms.error} role="alert">
                  {errors.submit}
                </p>
              )}
              {disabledCreate && <p className={forms.helpText}>{t('offline.requiresConnection')}</p>}

              <FormActions inset>
                <button type="button" className={cx(buttons.btn, buttons.secondary)} onClick={() => navigate(-1)}>
                  {t('stockForm.cancel')}
                </button>
                <button
                  type="submit"
                  className={cx(buttons.btn, buttons.primary)}
                  disabled={submitting || disabledCreate}
                  title={disabledCreate ? t('offline.requiresConnection') : undefined}
                >
                  {submitting
                    ? t('stockForm.saving')
                    : isEditing
                      ? t('stockForm.submitEdit')
                      : t('stockForm.submitCreate')}
                </button>
              </FormActions>
            </form>
            {/* Outside the form: their buttons must not submit it. */}
            {fieldScan === 'scanning' && (
              <Suspense fallback={null}>
                <BarcodeScannerModal
                  mode={SCAN_MODE[category]}
                  onDecoded={handleFieldDecoded}
                  onClose={() => setFieldScan((current) => (current === 'scanning' ? null : current))}
                  onManual={() => setFieldScan(null)}
                  notice={scanNotice}
                />
              </Suspense>
            )}
            {review && (
              <StockValuesConfirmModal
                discrepancies={review.rows}
                selectable
                title="stockForm.scanReviewTitle"
                intro="stockForm.scanReviewIntro"
                confirmLabel="stockForm.scanReviewApply"
                cancelLabel="common.cancel"
                onConfirm={applyReview}
                onCancel={() => setReview(null)}
              />
            )}
          </>
        )}
      </div>
    </QueryHandler>
  )
}
