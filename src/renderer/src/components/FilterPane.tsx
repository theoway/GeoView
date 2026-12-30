import { useVirtualizer } from '@tanstack/react-virtual'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { type Added, FILTER_FIELDS, type FilterField } from '../../../shared/types'
import { listValues } from '../dataset'
import { formatNumber } from '../scale'
import { clearAllTicks, setTicks, useStore } from '../store'
import { Icon } from './Icon'

const PLURAL: Record<FilterField, string> = { Name: 'names', Locality: 'localities', State: 'states', Country: 'countries' }
const ROW = 23

export function FilterPane() {
  const open = useStore((s) => !!s.draft)
  return (
    <aside className="filter-pane">
      <div className="filter-head">
        <h2>Filters</h2>
        <button className="link" onClick={clearAllTicks} disabled={!open}>
          Clear all
        </button>
      </div>
      {open && FILTER_FIELDS.map((f) => <Section key={f} field={f} />)}
    </aside>
  )
}

function Section({ field }: { field: FilterField }) {
  const { dictionary } = useStore((s) => s.dataset!.texts[field])
  const ticks = useStore((s) => s.draft!.ticks[field])
  const added = useStore((s) => s.draft!.added[field])
  const counts = useStore((s) => s.filter!.counts[field])
  const currentId = useStore((s) => s.currentId)
  const [search, setSearch] = useState('')
  // Typing stays instant; the list catches up a moment later when there are hundreds of thousands of names.
  const deferred = useDeferredValue(search)
  const shown = useMemo(() => listValues(dictionary, counts, deferred), [dictionary, counts, deferred])
  const scroller = useRef<HTMLDivElement>(null)
  const list = useVirtualizer({ count: shown.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 8 })

  const wanted = deferred.trim().toLowerCase()
  // Each search can be taken back on its own; with the search box empty, the latest one is offered.
  const last = useMemo(
    () => added.findLast((a) => (!wanted || a.search === wanted) && a.codes.some((code) => ticks.has(code))),
    [added, wanted, ticks]
  )

  useEffect(() => setSearch(''), [currentId])
  useEffect(() => void scroller.current?.scrollTo(0, 0), [deferred])

  const toggle = (code: number) => {
    const next = new Set(ticks)
    if (!next.delete(code)) next.add(code)
    // A value ticked or unticked by hand is the user's own choice from now on.
    const mine = (a: Added) => (a.codes.includes(code) ? { ...a, codes: a.codes.filter((c) => c !== code) } : a)
    setTicks(field, next, added.map(mine))
  }

  const selectShown = () => {
    const codes = shown.filter((code) => !ticks.has(code))
    if (!codes.length) return
    setTicks(field, new Set([...ticks, ...codes]), [...added.filter((a) => a.search !== wanted), { search: wanted, codes }])
  }

  const deselect = (last: Added) => {
    const next = new Set(ticks)
    for (const code of last.codes) next.delete(code)
    setTicks(field, next, added.filter((a) => a !== last))
  }

  return (
    <section className={`filter-section ${field.toLowerCase()}`} aria-label={field}>
      <div className="section-head">
        <h3>{field}</h3>
        {ticks.size > 0 && (
          <span className="badge" title={`${formatNumber(ticks.size)} selected`}>
            {/* There is no room for the word next to a long number. */}
            {ticks.size < 100 ? `${ticks.size} selected` : formatNumber(ticks.size)}
          </span>
        )}
        {/* The second click of a double-click must not undo the first. */}
        <button
          className="link"
          disabled={!last && !shown.length}
          title={last && `Removes only what "Select all shown" added${last.search && ` for "${last.search}"`}`}
          onClick={(e) => e.detail < 2 && (last ? deselect(last) : selectShown())}
        >
          {last ? 'Deselect' : 'Select all shown'}
        </button>
        <button className="link" disabled={!ticks.size} onClick={() => setTicks(field, new Set(), [])}>
          Clear
        </button>
      </div>
      <label className="search">
        <Icon name="search" size={14} />
        <input type="search" value={search} placeholder={`Search ${PLURAL[field]}…`} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <div className="values" ref={scroller}>
        {shown.length === 0 && <p className="none">No matches</p>}
        <div style={{ height: list.getTotalSize(), position: 'relative' }}>
          {list.getVirtualItems().map((item) => {
            const code = shown[item.index]
            return (
              <label key={code} className="value" style={{ transform: `translateY(${item.start}px)` }}>
                <input type="checkbox" checked={ticks.has(code)} onChange={() => toggle(code)} />
                <span title={dictionary[code]}>{dictionary[code] || '(blank)'}</span>
                <small>({formatNumber(counts[code])})</small>
              </label>
            )
          })}
        </div>
      </div>
    </section>
  )
}
