import { type DatasetMeta, type DatasetPayload, FILTER_FIELDS, type FilterField } from '../../shared/types'

export interface TextColumn {
  codes: Uint32Array
  dictionary: string[]
}

export interface Dataset {
  meta: DatasetMeta
  rowCount: number
  numbers: Map<string, Float64Array>
  texts: Record<FilterField, TextColumn>
  /** Columns offered in "Size by". */
  sizeColumns: string[]
}

export function openDataset({ meta, data, dictionaries }: DatasetPayload): Dataset {
  const numbers = new Map<string, Float64Array>()
  const texts = {} as Record<FilterField, TextColumn>
  for (const c of meta.columns) {
    if (c.kind === 'number') numbers.set(c.name, new Float64Array(data, c.offset, meta.rowCount))
    else if ((FILTER_FIELDS as readonly string[]).includes(c.name)) {
      texts[c.name as FilterField] = { codes: new Uint32Array(data, c.offset, meta.rowCount), dictionary: dictionaries[c.name] }
    }
  }
  const sizeColumns = [...numbers.keys()].filter((n) => n !== 'Latitude' && n !== 'Longitude')
  return { meta, rowCount: meta.rowCount, numbers, texts, sizeColumns }
}

export type Ticks = Record<FilterField, ReadonlySet<number>>
export const noTicks = (): Ticks => ({ Name: new Set(), Locality: new Set(), State: new Set(), Country: new Set() })

export interface FilterResult {
  /** Rows to draw. Empty until something is ticked. */
  rows: Uint32Array
  /** Rows per value, counted against the ticks in the other three sections. */
  counts: Record<FilterField, Uint32Array>
}

/**
 * One pass over the data gives both the matching rows and all four lists. A row counts towards a
 * section's list when it passes every other section, so a row failing exactly one section still
 * counts there. That is what lets the lists narrow each other but never themselves.
 */
export function applyFilters(ds: Dataset, ticks: Ticks): FilterResult {
  const counts = {} as Record<FilterField, Uint32Array>
  const sections = FILTER_FIELDS.map((field) => {
    const { codes, dictionary } = ds.texts[field]
    let allowed: Uint8Array | null = null
    if (ticks[field].size) {
      allowed = new Uint8Array(dictionary.length)
      for (const code of ticks[field]) allowed[code] = 1
    }
    counts[field] = new Uint32Array(dictionary.length)
    return { codes, allowed, count: counts[field] }
  })
  const anyTick = sections.some((s) => s.allowed)
  const rows = new Uint32Array(anyTick ? ds.rowCount : 0)
  let n = 0
  for (let row = 0; row < ds.rowCount; row++) {
    let failed = -1
    let failures = 0
    for (let i = 0; i < 4; i++) {
      const { allowed, codes } = sections[i]
      if (allowed && !allowed[codes[row]]) {
        failed = i
        if (++failures > 1) break
      }
    }
    if (failures === 0) {
      for (let i = 0; i < 4; i++) sections[i].count[sections[i].codes[row]]++
      if (anyTick) rows[n++] = row
    } else if (failures === 1) {
      const s = sections[failed]
      s.count[s.codes[row]]++
    }
  }
  return { rows: rows.slice(0, n), counts }
}

/** Ignores case and accents, so "ode" finds "Òdè". */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const folded = new WeakMap<string[], string[]>()

/** Values that still have rows and match the search. Values starting with the search come first. */
export function listValues(dictionary: string[], counts: Uint32Array, search: string): number[] {
  const wanted = fold(search.trim())
  const starts: number[] = []
  const contains: number[] = []
  let keys: string[] | undefined
  if (wanted) {
    keys = folded.get(dictionary)
    if (!keys) folded.set(dictionary, (keys = dictionary.map(fold)))
  }
  for (let code = 0; code < dictionary.length; code++) {
    if (!counts[code]) continue
    const at = keys ? keys[code].indexOf(wanted) : 0
    if (at === 0) starts.push(code)
    else if (at > 0) contains.push(code)
  }
  return starts.concat(contains)
}
