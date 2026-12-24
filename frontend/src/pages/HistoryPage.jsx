import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import Combobox from '../components/Combobox'
import EmptyCard from '../components/EmptyCard'
import DateRangePicker from '../components/DateRangePicker'
import HistoryEntryCard from '../components/HistoryEntryCard'
import Spinner from '../components/Spinner'
import { useEntries, useStockConsumptions } from '../hooks/useEntries'
import { useRoutines } from '../hooks/useRoutines'
import { useStockList } from '../hooks/useStock'
import { useUpdateConsumption } from '../hooks/mutations/useUpdateConsumption'
import { useUpdateEntry } from '../hooks/mutations/useUpdateEntry'
import { useToast } from '../components/useToast'
import cx from '../utils/cx'
import { errorToastMessage } from '../utils/errors'
import { groupEntriesByDate, effectiveDate } from '../utils/historyGroups'
import forms from '../styles/forms.module.css'
import layout from '../styles/layout.module.css'
import s from './HistoryPage.module.css'

const VALID_TYPES = new Set(['all', 'routines', 'consumptions'])

function defaultDateFrom() {
  const d = new Date()
  d.setDate(d.getDate() - 15)
  return d.toISOString().slice(0, 10)
}

function todayStr() {
  return new Date().toISOString().slice(0, 10)
}

export default function HistoryPage() {
  const { t } = useTranslation()
  // Initial filters come from the URL query so deep-links like
  // `/history?routine=12` (opened from a routine's history button) land on
  // a pre-filtered view. `type` defaults to "routines" when a `routine` id
  // is present to keep the view focused on that routine's entries.
  const [searchParams] = useSearchParams()
  const initialRoutine = searchParams.get('routine') ?? ''
  const initialStock = searchParams.get('stock') ?? ''
  const typeParam = searchParams.get('type')
  const initialType = VALID_TYPES.has(typeParam)
    ? typeParam
    : initialRoutine
      ? 'routines'
      : initialStock
        ? 'consumptions'
        : 'all'

  const [typeFilter, setTypeFilter] = useState(initialType)
  const [routineFilter, setRoutineFilter] = useState(initialRoutine)
  const [stockFilter, setStockFilter] = useState(initialStock)
  const [dateFrom, setDateFrom] = useState(defaultDateFrom)
  const [dateTo, setDateTo] = useState(todayStr)
  const [editingNote, setEditingNote] = useState(null)
  const { showToast } = useToast()

  const { data: routines = [] } = useRoutines()
  const { data: stocks = [] } = useStockList()

  const routineOptions = useMemo(() => [{ id: '', name: t('history.allRoutines') }, ...routines], [routines, t])
  const stockOptions = useMemo(() => [{ id: '', name: t('history.allStocks') }, ...stocks], [stocks, t])
  const selectedRoutine = routineOptions.find((r) => String(r.id) === String(routineFilter)) ?? routineOptions[0]
  const selectedStock = stockOptions.find((st) => String(st.id) === String(stockFilter)) ?? stockOptions[0]

  const entriesFilters = useMemo(
    () => ({
      routine: routineFilter || undefined,
      dateFrom,
      dateTo,
      enabled: typeFilter !== 'consumptions',
    }),
    [routineFilter, dateFrom, dateTo, typeFilter],
  )
  const consumptionFilters = useMemo(
    () => ({
      stock: stockFilter || undefined,
      dateFrom,
      dateTo,
      // «All» already lists the routine entries: their consumptions would
      // show each routine use twice.
      direct: typeFilter === 'all',
      enabled: typeFilter !== 'routines',
    }),
    [stockFilter, dateFrom, dateTo, typeFilter],
  )

  const entriesQuery = useEntries(entriesFilters)
  const consumptionsQuery = useStockConsumptions(consumptionFilters)

  const updateEntry = useUpdateEntry()
  const updateConsumption = useUpdateConsumption()

  const entries = entriesQuery.data?.pages.flatMap((p) => p.items) ?? []
  const consumptions = consumptionsQuery.data?.pages.flatMap((p) => p.items) ?? []

  const loading =
    (entriesFilters.enabled && entriesQuery.isLoading) || (consumptionFilters.enabled && consumptionsQuery.isLoading)
  // Suppress the error surface while the persisted cache still has
  // entries to render — the global OfflineBanner handles staleness.
  const error = entriesFilters.enabled && entriesQuery.isError && !entriesQuery.data

  const items = mergedItems(typeFilter, entries, consumptions, entriesQuery.hasNextPage, consumptionsQuery.hasNextPage)
  const grouped = groupEntriesByDate(items)
  const isEmpty = items.length === 0
  const hasFilters =
    typeFilter !== 'all' || !!routineFilter || !!stockFilter || dateFrom !== defaultDateFrom() || dateTo !== todayStr()

  const clearFilters = () => {
    setTypeFilter('all')
    setRoutineFilter('')
    setStockFilter('')
    setDateFrom(defaultDateFrom())
    setDateTo(todayStr())
  }

  const handleSaveNote = async (type, entry, notes) => {
    const mutation = type === 'routine' ? updateEntry : updateConsumption
    const vars =
      type === 'routine'
        ? {
            entryId: entry.id,
            routineName: entry.routine_name,
            patch: { notes },
            updatedAt: entry.updated_at,
          }
        : {
            consumptionId: entry.id,
            stockName: entry.stock_name,
            patch: { notes },
            updatedAt: entry.updated_at,
          }

    try {
      await mutation.mutateAsync(vars)
      setEditingNote(null)
      showToast({ type: 'success', message: t('history.savedNote') })
    } catch (err) {
      // Online-only (#258): with the server down the note is not saved, so say so. The editor
      // stays open with the typed text, to save again (#260).
      showToast({ type: 'error', message: errorToastMessage(err, t) })
    }
  }

  const handleTypeFilterChange = (value) => {
    setTypeFilter(value)
    if (value !== 'routines') setRoutineFilter('')
    if (value !== 'consumptions') setStockFilter('')
  }

  // «Load more» pages every list the current type shows that still has a page left (#216).
  const pagedQueries = [entriesFilters.enabled && entriesQuery, consumptionFilters.enabled && consumptionsQuery].filter(
    (q) => q && q.hasNextPage,
  )
  const fetchingMore = pagedQueries.some((q) => q.isFetchingNextPage)
  // The button is disabled while a page is on its way.
  const loadMore = () => {
    for (const q of pagedQueries) q.fetchNextPage()
  }

  return (
    <div>
      <div className={layout.topBar}>
        <h1 className={layout.pageTitle}>{t('history.title')}</h1>
        <DateRangePicker
          dateFrom={dateFrom}
          dateTo={dateTo}
          onChange={({ dateFrom: f, dateTo: to }) => {
            setDateFrom(f)
            setDateTo(to)
          }}
        />
      </div>

      <div className={s.filterRow}>
        <div className={s.filterField}>
          <label className={s.filterLabel} htmlFor="history-filter-type">
            {t('history.filterType')}
          </label>
          <select
            id="history-filter-type"
            className={forms.input}
            value={typeFilter}
            onChange={(e) => handleTypeFilterChange(e.target.value)}
          >
            <option value="all">{t('history.allTypes')}</option>
            <option value="routines">{t('history.routineEntries')}</option>
            <option value="consumptions">{t('history.stockConsumptions')}</option>
          </select>
        </div>

        {typeFilter === 'routines' && (
          <div className={s.filterField}>
            <label className={s.filterLabel} htmlFor="history-filter-routine">
              {t('history.filterRoutine')}
            </label>
            <Combobox
              id="history-filter-routine"
              options={routineOptions}
              value={selectedRoutine}
              onChange={(r) => setRoutineFilter(String(r.id))}
              getLabel={(r) => r.name}
              getKey={(r) => String(r.id)}
              placeholder={t('history.searchRoutine')}
              emptyMessage={t('history.noRoutines')}
            />
          </div>
        )}

        {typeFilter === 'consumptions' && (
          <div className={s.filterField}>
            <label className={s.filterLabel} htmlFor="history-filter-stock">
              {t('history.filterStock')}
            </label>
            <Combobox
              id="history-filter-stock"
              options={stockOptions}
              value={selectedStock}
              onChange={(st) => setStockFilter(String(st.id))}
              getLabel={(st) => st.name}
              getKey={(st) => String(st.id)}
              placeholder={t('history.searchStock')}
              emptyMessage={t('history.noStocks')}
            />
          </div>
        )}
      </div>

      {loading ? (
        <Spinner />
      ) : error ? (
        <p className={layout.muted}>{t('common.error')}</p>
      ) : isEmpty ? (
        <EmptyCard
          message={t('history.empty')}
          action={hasFilters ? { label: t('history.clearFilters'), onClick: clearFilters, secondary: true } : undefined}
        />
      ) : (
        <>
          {grouped.map(({ dateLabel, items: dayItems }) => (
            <section key={dateLabel} className={s.group}>
              <h2 className={cx(layout.sectionTitle, s.dayHeader)}>{dateLabel}</h2>
              <div className={s.list}>
                {dayItems.map((e) => {
                  const key = `${e._type}-${e.id}`
                  const isEditing = editingNote && editingNote.type === e._type && editingNote.id === e.id
                  // A routine's consumption is read-only here: its note belongs to the entry.
                  const readOnly = e._type === 'consumption' && e.routine_entry != null
                  return (
                    <HistoryEntryCard
                      key={key}
                      entry={e}
                      isEditing={isEditing}
                      isSaving={updateEntry.isPending || updateConsumption.isPending}
                      onStartEdit={
                        readOnly ? undefined : () => setEditingNote({ type: e._type, id: e.id, notes: e.notes || '' })
                      }
                      onCancelEdit={() => setEditingNote(null)}
                      onSave={readOnly ? undefined : (notes) => handleSaveNote(e._type, e, notes)}
                    />
                  )
                })}
              </div>
            </section>
          ))}
          {pagedQueries.length > 0 && (
            <button type="button" className={s.moreBtn} onClick={loadMore} disabled={fetchingMore}>
              {fetchingMore ? t('common.loading') : t('history.loadMore')}
            </button>
          )}
        </>
      )}
    </div>
  )
}

function mergedItems(typeFilter, entries, consumptions, moreEntries, moreConsumptions) {
  const routineItems = entries.map((e) => ({ ...e, _type: 'routine' }))
  const consumptionItems = consumptions.map((c) => ({ ...c, _type: 'consumption' }))
  if (typeFilter === 'routines') return routineItems
  if (typeFilter === 'consumptions') return consumptionItems
  const time = (item) => new Date(effectiveDate(item)).getTime()
  // Each list pages on its own: below the oldest loaded row of a list with pages
  // left, rows of that list are still missing. Show only down to there, so «Load
  // more» never slots rows in above ones already on screen (#216).
  const cutoff = Math.max(
    moreEntries && routineItems.length ? Math.min(...routineItems.map(time)) : -Infinity,
    moreConsumptions && consumptionItems.length ? Math.min(...consumptionItems.map(time)) : -Infinity,
  )
  return [...routineItems, ...consumptionItems].filter((item) => time(item) >= cutoff).sort((a, b) => time(b) - time(a))
}
