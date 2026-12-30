/** Headers every import must contain, spelled exactly like this. */
export const REQUIRED_HEADERS = [
  'Name',
  'Type',
  'State',
  'Locality',
  'Country',
  'Latitude',
  'Longitude',
  'Elevation (ft)',
  'Pop. Estimate'
] as const

/** Filter sections, in the order the filter pane shows them. */
export const FILTER_FIELDS = ['Name', 'Locality', 'State', 'Country'] as const
export type FilterField = (typeof FILTER_FIELDS)[number]

export const DEFAULT_SIZE_BY = 'Elevation (ft)'

export interface ColumnMeta {
  name: string
  /** number: Float64 per row, NaN = blank. text: Uint32 per row, an index into the column's dictionary. */
  kind: 'number' | 'text'
  /** Byte offset of the column in data.bin. */
  offset: number
}

export interface DatasetMeta {
  formatVersion: 1
  /** SHA-256 of the Excel file, so the same file is always recognised. */
  id: string
  fileName: string
  importedAt: string
  rowCount: number
  skippedCount: number
  columns: ColumnMeta[]
  /** West, south, east, north. */
  bounds: [number, number, number, number]
}

export interface DatasetPayload {
  meta: DatasetMeta
  data: ArrayBuffer
  dictionaries: Record<string, string[]>
}

/** Excel row number and the reason it was skipped. */
export type SkippedRow = [row: number, reason: string]

export interface ViewState {
  lng: number
  lat: number
  zoom: number
  pitch: number
  bearing: number
}

export interface PointStyle {
  color?: string
  /** Overrides the map-wide Show all / Hide all setting for this point. */
  showName?: boolean
  bold?: boolean
  textColor?: string
}

/** One use of "Select all shown": the search it was used with, and only the values it newly ticked. */
export interface Added {
  search: string
  codes: readonly number[]
}

export interface SavedState {
  /** Ticked values, as dictionary indexes. Safe because imported data never changes. */
  filters: Record<FilterField, number[]>
  /** What "Deselect" can still take back, oldest first. Missing in maps saved before 27 Dec 2026. */
  added?: Record<FilterField, readonly Added[]>
  view: ViewState
  base: 'map' | 'satellite'
  shape: 'bars' | 'bubbles'
  sizeBy: string
  thickness: number
  showNames: boolean
  /** Names shown so far, as dictionary indexes, in the order they got their colour. Missing in maps saved before 27 Dec 2026. */
  names?: readonly number[]
  /** Per-point styling, keyed by row index. */
  points: Record<number, PointStyle>
}

export interface MapRecord {
  id: string
  name: string
  datasetId: string
  savedAt: string
  preview: string | null
  state: SavedState
}

export interface ImportProgress {
  fileName: string
  phase: string
  fraction: number
}

export type ImportResult =
  | { status: 'cancelled' }
  | { status: 'error'; message: string }
  | { status: 'done'; meta: DatasetMeta; alreadyImported: boolean }

export type ExportFormat = 'png' | 'jpeg' | 'pdf'

export type MenuCommand =
  | 'new-map'
  | 'import'
  | 'save'
  | 'export-png'
  | 'export-jpeg'
  | 'export-pdf'
  | 'view-map'
  | 'view-satellite'
  | 'reset-view'

export interface GeoViewApi {
  platform: string
  importExcel(): Promise<ImportResult>
  onImportProgress(cb: (p: ImportProgress) => void): () => void
  loadDataset(id: string): Promise<DatasetPayload>
  loadSkipped(id: string): Promise<SkippedRow[]>
  listMaps(): Promise<{ maps: MapRecord[]; lastMapId: string | null }>
  saveMap(map: MapRecord): Promise<void>
  deleteMap(id: string): Promise<void>
  setLastMap(id: string | null): Promise<void>
  /** Shows "Save as". Returns false when the user cancels. */
  chooseExportPath(name: string, format: ExportFormat): Promise<boolean>
  /** Writes to the path the user just chose. Returns an error message, or null when written. */
  writeExport(bytes: ArrayBuffer): Promise<string | null>
  popupMenu(id: string, x: number, y: number): void
  onMenuCommand(cb: (c: MenuCommand) => void): () => void
  onUpdateReady(cb: (version: string) => void): () => void
  onCloseRequest(cb: () => void): () => void
  confirmClose(): void
  openLink(url: string): void
  logError(message: string): void
}
