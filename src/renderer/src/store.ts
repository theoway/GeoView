import { create } from 'zustand'
import {
  type Added,
  type DatasetMeta,
  DEFAULT_SIZE_BY,
  FILTER_FIELDS,
  type FilterField,
  type ImportProgress,
  type MapRecord,
  type PointStyle,
  type SavedState,
  type SkippedRow,
  type ViewState
} from '../../shared/types'
import { applyFilters, type Dataset, type FilterResult, noTicks, openDataset, type Ticks } from './dataset'
import { frameView } from './map/frame'
import { buildPoints, type Point } from './points'

export const DEFAULT_THICKNESS = 12

/** The part of a map the user edits; replaced, never mutated, so "changed" is a reference check. */
export interface Draft extends Omit<SavedState, 'filters'> {
  name: string
  names: readonly number[]
  ticks: Ticks
  added: Record<FilterField, readonly Added[]>
}

export type Dialog =
  | { type: 'unsaved'; resolve: (choice: 'save' | 'discard' | 'cancel') => void }
  | { type: 'delete'; map: MapRecord }
  | { type: 'error'; title: string; message: string }
  | { type: 'summary'; meta: DatasetMeta; skipped: SkippedRow[] }

interface State {
  ready: boolean
  maps: MapRecord[]
  currentId: string | null
  dataset: Dataset | null
  draft: Draft | null
  saved: Draft | null
  filter: FilterResult | null
  points: Point[]
  maxValue: number
  importing: ImportProgress | null
  busy: string | null
  dialog: Dialog | null
  toast: string | null
  /** Bumped when the camera must jump to draft.view (map opened, not moved by the user). */
  viewVersion: number
}

export const useStore = create<State>(() => ({
  ready: false,
  maps: [],
  currentId: null,
  dataset: null,
  draft: null,
  saved: null,
  filter: null,
  points: [],
  maxValue: 0,
  importing: null,
  busy: null,
  dialog: null,
  toast: null,
  viewVersion: 0
}))
const { getState: get, setState: set } = useStore
const api = window.geoview

export const isDirty = (s: State) =>
  !!s.draft && !!s.saved && (Object.keys(s.draft) as (keyof Draft)[]).some((k) => s.draft![k] !== s.saved![k])

/** What the store needs from the map on screen. */
interface MapLink {
  /** Draws the small picture for the map pane. */
  preview: () => Promise<string | null>
  size: () => [width: number, height: number]
}
const NO_MAP: MapLink = { preview: async () => null, size: () => [1050, 850] }
let mapLink = NO_MAP
export const linkMap = (link: MapLink | null) => (mapLink = link ?? NO_MAP)

let toastTimer = 0
export function showToast(toast: string) {
  set({ toast })
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => set({ toast: null }), 5000)
}

function fail(title: string, e: unknown) {
  api.logError(`${title}: ${e instanceof Error ? e.stack : e}`)
  set({ dialog: { type: 'error', title, message: 'Try again. If it keeps happening, use Help → Save diagnostic file and send it to the developer.' } })
}

// ---- Derived data ----

function edit(change: Partial<Draft>) {
  const { draft, dataset } = get()
  if (!draft || !dataset) return
  const next = { ...draft, ...change }
  if (change.ticks) {
    const filter = applyFilters(dataset, next.ticks)
    const { names, ...built } = buildPoints(dataset, filter.rows, next.sizeBy, next.names)
    set({ draft: { ...next, names }, filter, ...built })
  } else if (change.sizeBy) {
    const { names, ...built } = buildPoints(dataset, get().filter!.rows, next.sizeBy, next.names)
    set({ draft: { ...next, names }, ...built })
  } else set({ draft: next })
}

// ---- Editing the open map ----

export const setName = (name: string) => name.trim() && edit({ name: name.trim() })
export const setBase = (base: Draft['base']) => edit({ base })
export const setShape = (shape: Draft['shape']) => edit({ shape })
export const setSizeBy = (sizeBy: string) => edit({ sizeBy })
export const setThickness = (thickness: number) => edit({ thickness })
export const setView = (view: ViewState) => edit({ view })

const nothingAdded = (): Draft['added'] => ({ Name: [], Locality: [], State: [], Country: [] })

/** `added` is what "Deselect" can take back afterwards. */
export function setTicks(field: FilterField, codes: ReadonlySet<number>, added: readonly Added[]) {
  const { draft } = get()
  edit({ ticks: { ...draft!.ticks, [field]: codes }, added: { ...draft!.added, [field]: codes.size ? added : [] } })
}
export const clearAllTicks = () => edit({ ticks: noTicks(), added: nothingAdded() })

export function setPointStyle(row: number, change: PointStyle) {
  const { points } = get().draft!
  const style: PointStyle = { ...points[row], ...change }
  for (const key of Object.keys(style) as (keyof PointStyle)[]) if (style[key] === undefined) delete style[key]
  const next = { ...points }
  if (Object.keys(style).length) next[row] = style
  else delete next[row]
  edit({ points: next })
}

/** "All" means all: earlier per-point show/hide choices give way. */
export function setShowNames(showNames: boolean) {
  const points: Draft['points'] = {}
  for (const [row, { showName: _, ...rest }] of Object.entries(get().draft!.points)) {
    if (Object.keys(rest).length) points[Number(row)] = rest
  }
  edit({ showNames, points })
}

// ---- Saving and opening ----

const toRecordState = (d: Draft): SavedState => ({
  filters: Object.fromEntries(FILTER_FIELDS.map((f) => [f, [...d.ticks[f]]])) as SavedState['filters'],
  added: d.added,
  view: d.view,
  base: d.base,
  shape: d.shape,
  sizeBy: d.sizeBy,
  thickness: d.thickness,
  showNames: d.showNames,
  names: d.names,
  points: d.points
})

const toDraft = ({ name, state: { filters, ...rest } }: MapRecord): Draft => ({
  name,
  ...rest,
  names: rest.names ?? [],
  added: rest.added ?? nothingAdded(),
  ticks: Object.fromEntries(FILTER_FIELDS.map((f) => [f, new Set(filters[f])])) as unknown as Ticks
})

const replaceMap = (map: MapRecord) =>
  set((s) => ({ maps: [map, ...s.maps.filter((m) => m.id !== map.id)].sort((a, b) => b.savedAt.localeCompare(a.savedAt)) }))

/** A name still being typed is kept when its box loses focus, so do that before saving or leaving. */
const finishTyping = () => document.activeElement instanceof HTMLInputElement && document.activeElement.blur()

export async function saveCurrent(): Promise<boolean> {
  finishTyping()
  const { currentId, draft, dataset } = get()
  if (!currentId || !draft || !dataset) return false
  try {
    const map: MapRecord = {
      id: currentId,
      name: draft.name,
      datasetId: dataset.meta.id,
      savedAt: new Date().toISOString(),
      preview: await mapLink.preview(),
      state: toRecordState(draft)
    }
    await api.saveMap(map)
    replaceMap(map)
    // Anything edited while the file was being written stays marked as unsaved.
    if (get().currentId === currentId) set({ saved: draft })
    return true
  } catch (e) {
    fail('The map could not be saved', e)
    return false
  }
}

/** True when it is fine to leave the open map: nothing to save, or the user saved or discarded. */
export async function leaveCurrent(): Promise<boolean> {
  if (get().dialog?.type === 'unsaved') return false
  finishTyping()
  if (!isDirty(get())) return true
  const choice = await new Promise<'save' | 'discard' | 'cancel'>((resolve) => set({ dialog: { type: 'unsaved', resolve } }))
  set({ dialog: null })
  if (choice === 'save') return saveCurrent()
  return choice === 'discard'
}

let opening = 0
/** Opens without asking about unsaved changes; callers do that first. */
async function show(map: MapRecord) {
  const token = ++opening
  try {
    let { dataset } = get()
    if (dataset?.meta.id !== map.datasetId) {
      set({ busy: 'Opening map…' })
      dataset = openDataset(await api.loadDataset(map.datasetId))
    }
    if (token !== opening) return
    const opened = toDraft(map)
    const filter = applyFilters(dataset, opened.ticks)
    const { names, ...built } = buildPoints(dataset, filter.rows, opened.sizeBy, opened.names)
    // Not a change by the user: a map from before colours by name gets the same ones each time it opens.
    const draft = { ...opened, names }
    set((s) => ({
      currentId: map.id,
      dataset,
      draft,
      saved: draft,
      filter,
      ...built,
      viewVersion: s.viewVersion + 1
    }))
    await api.setLastMap(map.id)
  } catch (e) {
    if (token === opening) fail(`“${map.name}” could not be opened`, e)
  } finally {
    if (token === opening) set({ busy: null })
  }
}

export async function openMap(id: string) {
  if (id === get().currentId || !(await leaveCurrent())) return
  // Looked up after the prompt: saving there may have changed the list.
  const map = get().maps.find((m) => m.id === id)
  if (map) await show(map)
}

/** A new map is stored straight away, blank, so it is in the pane and survives a restart. */
async function createMap(meta: DatasetMeta): Promise<MapRecord> {
  const names = new Set(get().maps.map((m) => m.name))
  let name = 'Untitled map'
  for (let i = 2; names.has(name); i++) name = `Untitled map ${i}`
  const map: MapRecord = {
    id: crypto.randomUUID(),
    name,
    datasetId: meta.id,
    savedAt: new Date().toISOString(),
    preview: null,
    state: {
      filters: { Name: [], Locality: [], State: [], Country: [] },
      view: frameView(meta.bounds, ...mapLink.size()),
      base: 'map',
      shape: 'bars',
      sizeBy: DEFAULT_SIZE_BY,
      thickness: DEFAULT_THICKNESS,
      showNames: true,
      names: [],
      points: {}
    }
  }
  await api.saveMap(map)
  replaceMap(map)
  return map
}

export async function newMap() {
  const meta = get().dataset?.meta
  if (!meta) return importExcel()
  if (!(await leaveCurrent())) return
  try {
    await show(await createMap(meta))
  } catch (e) {
    fail('A new map could not be created', e)
  }
}

export async function importExcel() {
  if (get().importing) return showToast('An import is already running.')
  try {
    const result = await api.importExcel()
    set({ importing: null })
    if (result.status === 'cancelled') return
    if (result.status === 'error') {
      set({ dialog: { type: 'error', title: 'The file was not imported', message: result.message } })
      return
    }
    const { meta, alreadyImported } = result
    // Sorted by last saved. Maps the user saved (they have a preview) go before blank ones nobody touched.
    const linked = alreadyImported ? get().maps.filter((m) => m.datasetId === meta.id) : []
    const existing = linked.find((m) => m.preview) ?? linked[0]
    if (existing) {
      showToast(`${meta.fileName} was imported before, so its last saved map is open. Use New map to start another.`)
      return openMap(existing.id)
    }
    const map = await createMap(meta)
    if (await leaveCurrent()) await show(map)
    await showSummary(meta)
  } catch (e) {
    fail('The file was not imported', e)
  } finally {
    set({ importing: null })
  }
}

export async function showSummary(meta: DatasetMeta) {
  set({ dialog: { type: 'summary', meta, skipped: await api.loadSkipped(meta.id) } })
}

/** Renaming from the pane is stored at once and leaves other unsaved changes alone. */
export async function renameMap(id: string, input: string) {
  const name = input.trim()
  const map = get().maps.find((m) => m.id === id)
  if (!map || !name) return
  try {
    const renamed = { ...map, name }
    await api.saveMap(renamed)
    set((s) => ({
      maps: s.maps.map((m) => (m.id === id ? renamed : m)),
      ...(s.currentId === id && s.draft && s.saved ? renameOpen(s.draft, s.saved, name) : {})
    }))
  } catch (e) {
    fail('The map could not be renamed', e)
  }
}
function renameOpen(draft: Draft, saved: Draft, name: string) {
  const nextSaved = { ...saved, name }
  return { saved: nextSaved, draft: { ...draft, name } }
}

export async function deleteMap(id: string) {
  set({ dialog: null })
  try {
    await api.deleteMap(id)
    const maps = get().maps.filter((m) => m.id !== id)
    set({ maps })
    if (id !== get().currentId) return
    set({ currentId: null, draft: null, saved: null, filter: null, points: [], maxValue: 0 })
    if (maps[0]) await show(maps[0])
    else await api.setLastMap(null)
  } catch (e) {
    fail('The map could not be deleted', e)
  }
}

export async function start() {
  api.onImportProgress((importing) => set({ importing }))
  api.onUpdateReady((version) => showToast(`Version ${version} is ready. It will be installed when you close GeoView.`))
  api.onCloseRequest(async () => {
    if (await leaveCurrent()) api.confirmClose()
  })
  try {
    const { maps, lastMapId } = await api.listMaps()
    set({ maps })
    const last = maps.find((m) => m.id === lastMapId) ?? maps[0]
    if (last) await show(last)
  } catch (e) {
    fail('Saved maps could not be loaded', e)
  }
  set({ ready: true })
}
