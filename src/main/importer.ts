import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { type ColumnMeta, type DatasetMeta, REQUIRED_HEADERS, type SkippedRow } from '../shared/types'
import { renameWithRetry } from './rename'
import { type Cell, ImportError, readFirstSheet } from './xlsx'

/** Number columns that are always offered in "Size by", even when they hold stray text. */
const NUMBER_HEADERS = new Set(['Latitude', 'Longitude', 'Elevation (ft)', 'Pop. Estimate'])

/** A typed array that grows as rows arrive. */
class Growable<T extends Float64Array | Uint32Array> {
  length = 0
  constructor(
    private data: T,
    private readonly create: (n: number) => T
  ) {}
  push(v: number) {
    if (this.length === this.data.length) {
      const bigger = this.create(this.data.length * 2)
      bigger.set(this.data)
      this.data = bigger
    }
    this.data[this.length++] = v
  }
  finish(): T {
    return this.data.slice(0, this.length) as T
  }
}
const floats = () => new Growable(new Float64Array(4096), (n) => new Float64Array(n))
const uints = () => new Growable(new Uint32Array(4096), (n) => new Uint32Array(n))

/** NaN when the cell is blank or not a number. Accepts numbers stored as text, with or without 1,000 commas. */
export function toNumber(cell: Cell | undefined): number {
  if (!cell) return NaN
  if (cell.isNumber) return Number(cell.value)
  const s = cell.value.trim()
  if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return Number(s)
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return Number(s.replaceAll(',', ''))
  return NaN
}

function toText(cell: Cell | undefined): string {
  if (!cell) return ''
  // Excel writes 0.1 as 0.10000000000000001; Number() gives back what the user sees.
  return cell.isNumber ? String(Number(cell.value)) : cell.value.trim()
}

/** Text column under construction: every distinct value is stored once. */
class TextColumn {
  private codes = uints()
  private index = new Map<string, number>()
  push(v: string) {
    let code = this.index.get(v)
    if (code === undefined) this.index.set(v, (code = this.index.size))
    this.codes.push(code)
  }
  finish() {
    const values = [...this.index.keys()]
    const collator = new Intl.Collator('en', { numeric: true })
    const order = values.map((_, i) => i).sort((a, b) => collator.compare(values[a], values[b]))
    const rank = new Uint32Array(order.length)
    order.forEach((old, i) => (rank[old] = i))
    return { codes: this.codes.finish().map((c) => rank[c]), dictionary: order.map((i) => values[i]) }
  }
}

/** Extra column: kept as text until the end, when we know whether it is a number column. */
class ExtraColumn {
  numbers = floats()
  text = new TextColumn()
  filled = 0
  numeric = 0
  push(cell: Cell | undefined) {
    const n = toNumber(cell)
    if (cell) this.filled++
    if (!Number.isNaN(n)) this.numeric++
    this.numbers.push(n)
    this.text.push(toText(cell))
  }
  /** A few "n/a" cells should not hide a number column. */
  get isNumber() {
    return this.numeric > this.filled / 2
  }
}

export interface ParsedSheet {
  rowCount: number
  numbers: Map<string, Float64Array>
  texts: Map<string, { codes: Uint32Array; dictionary: string[] }>
  skipped: SkippedRow[]
  bounds: [number, number, number, number]
}

export async function parseSheet(
  path: string,
  onProgress: (phase: string, fraction: number) => void = () => {}
): Promise<ParsedSheet> {
  let columns: Map<string, number> | undefined
  const numbers = new Map<string, Growable<Float64Array>>()
  const texts = new Map<string, TextColumn>()
  const extras = new Map<string, ExtraColumn>()
  const skipped: SkippedRow[] = []
  const bounds: ParsedSheet['bounds'] = [180, 90, -180, -90]
  let rowCount = 0

  await readFirstSheet(
    path,
    (rowNumber, cells) => {
      if (!cells.some(Boolean)) return
      if (!columns) {
        columns = new Map()
        cells.forEach((c, i) => {
          if (c && !columns!.has(c.value)) columns!.set(c.value, i)
        })
        const missing = REQUIRED_HEADERS.filter((h) => !columns!.has(h))
        if (missing.length) {
          throw new ImportError(
            `The first sheet is missing ${missing.length === 1 ? 'this header' : 'these headers'}: ${missing.join(', ')}.\n\nHeaders must match exactly, including capitals and spaces.`
          )
        }
        for (const name of columns.keys()) {
          if (NUMBER_HEADERS.has(name)) numbers.set(name, floats())
          else if ((REQUIRED_HEADERS as readonly string[]).includes(name)) texts.set(name, new TextColumn())
          else extras.set(name, new ExtraColumn())
        }
        return
      }
      const cell = (name: string) => cells[columns!.get(name)!]
      if (REQUIRED_HEADERS.every((h) => cell(h)?.value === h)) {
        skipped.push([rowNumber, 'Repeated header row'])
        return
      }
      const lat = toNumber(cell('Latitude'))
      const lng = toNumber(cell('Longitude'))
      const reasons: string[] = []
      if (!toText(cell('Name'))) reasons.push('Name is empty')
      if (Number.isNaN(lat)) reasons.push('Latitude is not a number')
      else if (lat < -90 || lat > 90) reasons.push('Latitude is outside -90 to 90')
      if (Number.isNaN(lng)) reasons.push('Longitude is not a number')
      else if (lng < -180 || lng > 180) reasons.push('Longitude is outside -180 to 180')
      if (reasons.length) {
        skipped.push([rowNumber, reasons.join('; ')])
        return
      }
      for (const [name, col] of numbers) col.push(toNumber(cell(name)))
      for (const [name, col] of texts) col.push(toText(cell(name)))
      for (const [name, col] of extras) col.push(cell(name))
      bounds[0] = Math.min(bounds[0], lng)
      bounds[1] = Math.min(bounds[1], lat)
      bounds[2] = Math.max(bounds[2], lng)
      bounds[3] = Math.max(bounds[3], lat)
      rowCount++
    },
    onProgress
  )
  if (!columns) throw new ImportError('The first sheet of this workbook is empty.')
  if (!rowCount) {
    const why = skipped.length ? `All ${skipped.length} rows were skipped. Row ${skipped[0][0]}: ${skipped[0][1]}.` : 'It has headers but no rows.'
    throw new ImportError(`There is nothing to show from this file. ${why}`)
  }

  const result: ParsedSheet = { rowCount, numbers: new Map(), texts: new Map(), skipped, bounds }
  // Column order in the file is kept, so "Size by" lists columns as the user knows them.
  for (const name of columns.keys()) {
    const extra = extras.get(name)
    if (numbers.has(name)) result.numbers.set(name, numbers.get(name)!.finish())
    else if (extra?.isNumber) result.numbers.set(name, extra.numbers.finish())
    else result.texts.set(name, (texts.get(name) ?? extra!.text).finish())
  }
  return result
}

async function hashFile(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** Imports a file into datasetsDir, or finds the copy stored when it was imported before. */
export async function importFile(
  path: string,
  datasetsDir: string,
  onProgress: (phase: string, fraction: number) => void
): Promise<{ meta: DatasetMeta; alreadyImported: boolean }> {
  onProgress('Checking file', 0)
  const id = await hashFile(path)
  const dir = join(datasetsDir, id)
  if (existsSync(join(dir, 'meta.json'))) {
    return { meta: JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8')), alreadyImported: true }
  }

  const sheet = await parseSheet(path, onProgress)
  onProgress('Saving', 1)
  const columns: ColumnMeta[] = []
  const parts: Buffer[] = []
  const dictionaries: Record<string, string[]> = {}
  let offset = 0
  const add = (name: string, kind: ColumnMeta['kind'], a: Float64Array | Uint32Array) => {
    columns.push({ name, kind, offset })
    parts.push(Buffer.from(a.buffer, a.byteOffset, a.byteLength))
    offset += a.byteLength
  }
  // Float64 columns first: they need 8-byte alignment.
  for (const [name, a] of sheet.numbers) add(name, 'number', a)
  for (const [name, t] of sheet.texts) {
    add(name, 'text', t.codes)
    dictionaries[name] = t.dictionary
  }
  const meta: DatasetMeta = {
    formatVersion: 1,
    id,
    fileName: basename(path),
    importedAt: new Date().toISOString(),
    rowCount: sheet.rowCount,
    skippedCount: sheet.skipped.length,
    columns,
    bounds: sheet.bounds
  }
  // Written to a side folder and renamed, so a crash can never leave half a dataset behind.
  const temp = join(datasetsDir, `.tmp-${randomUUID()}`)
  try {
    await mkdir(temp, { recursive: true })
    await writeFile(join(temp, 'data.bin'), Buffer.concat(parts))
    await writeFile(join(temp, 'dictionaries.json'), JSON.stringify(dictionaries))
    await writeFile(join(temp, 'skipped.json'), JSON.stringify(sheet.skipped))
    await writeFile(join(temp, 'meta.json'), JSON.stringify(meta))
    await rm(dir, { recursive: true, force: true })
    await renameWithRetry(temp, dir)
  } catch (e) {
    await rm(temp, { recursive: true, force: true })
    throw e
  }
  return { meta, alreadyImported: false }
}
