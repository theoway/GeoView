import { SaxesParser } from 'saxes'
import { type Entry, openPromise, type ZipFile } from 'yauzl'

/**
 * Streaming reader for the first sheet of an .xlsx file. It never holds the sheet in memory,
 * which is what keeps a 500,000 row import within reach of a modest PC.
 */

export class ImportError extends Error {}

export interface Cell {
  value: string
  isNumber: boolean
}

/** Cells are indexed by column; missing cells are undefined. */
export type Row = (Cell | undefined)[]

/** Some producers prefix every tag ("x:row"); match on the local name only. */
const local = (name: string) => name.slice(name.indexOf(':') + 1)

/** Excel stores control characters in strings as _x000D_. */
const unescape = (s: string) =>
  s.includes('_x') ? s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))) : s

/** "AB12" to 27. */
function columnIndex(ref: string): number {
  let n = 0
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i)
    if (c < 65 || c > 90) break
    n = n * 26 + c - 64
  }
  return n - 1
}

async function parseEntry(
  zip: ZipFile,
  entry: Entry,
  setup: (parser: SaxesParser) => void,
  onBytes?: (bytes: number) => void
) {
  const parser = new SaxesParser()
  let failure: Error | undefined
  parser.on('error', (e) => (failure ??= e))
  setup(parser)
  const stream = await zip.openReadStreamPromise(entry)
  const decoder = new TextDecoder()
  let bytes = 0
  for await (const chunk of stream) {
    parser.write(decoder.decode(chunk as Buffer, { stream: true }))
    if (failure) throw failure
    bytes += (chunk as Buffer).length
    onBytes?.(bytes)
  }
  parser.write(decoder.decode()).close()
  if (failure) throw failure
}

async function readSharedStrings(zip: ZipFile, entry: Entry, onBytes: (n: number) => void) {
  const strings: string[] = []
  let text = ''
  let inText = false
  let phonetic = false
  await parseEntry(
    zip,
    entry,
    (p) => {
      p.on('opentag', (tag) => {
        const name = local(tag.name)
        if (name === 'si') text = ''
        else if (name === 'rPh') phonetic = true
        else if (name === 't') inText = !phonetic
      })
      p.on('text', (t) => {
        if (inText) text += t
      })
      p.on('closetag', (tag) => {
        const name = local(tag.name)
        if (name === 't') inText = false
        else if (name === 'rPh') phonetic = false
        else if (name === 'si') strings.push(unescape(text))
      })
    },
    onBytes
  )
  return strings
}

/** Follows workbook.xml and its relationships to the first worksheet in tab order. */
async function findFirstSheet(zip: ZipFile, entries: Map<string, Entry>): Promise<Entry> {
  const workbook = entries.get('xl/workbook.xml')
  const rels = entries.get('xl/_rels/workbook.xml.rels')
  if (!workbook || !rels) throw new ImportError('This file is not a valid .xlsx workbook.')
  const sheetIds: string[] = []
  await parseEntry(zip, workbook, (p) =>
    p.on('opentag', (tag) => {
      if (local(tag.name) !== 'sheet') return
      const id = Object.entries(tag.attributes).find(([k]) => k.includes(':') && local(k) === 'id')
      if (id) sheetIds.push(String(id[1]))
    })
  )
  const targets = new Map<string, string>()
  await parseEntry(zip, rels, (p) =>
    p.on('opentag', (tag) => {
      const a = tag.attributes as Record<string, string>
      if (local(tag.name) === 'Relationship' && a.Type?.endsWith('/worksheet')) targets.set(a.Id, a.Target)
    })
  )
  const target = targets.get(sheetIds.find((id) => targets.has(id)) ?? '')
  const entry = target && entries.get(target.startsWith('/') ? target.slice(1) : `xl/${target}`)
  if (!entry) throw new ImportError('This workbook has no worksheet.')
  return entry
}

export async function readFirstSheet(
  path: string,
  onRow: (rowNumber: number, cells: Row) => void,
  onProgress: (phase: string, fraction: number) => void
) {
  let zip: ZipFile
  try {
    zip = await openPromise(path, { autoClose: false })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code) throw e
    throw new ImportError(
      'This file is not a valid .xlsx workbook. If it is an older .xls file or has a password, open it in Excel and save it as .xlsx without a password.'
    )
  }
  try {
    const entries = new Map<string, Entry>()
    for await (const entry of zip.eachEntry()) entries.set(entry.fileName, entry)
    const sheet = await findFirstSheet(zip, entries)

    // Shared strings and the sheet make up one progress bar, weighted by size.
    const shared = entries.get('xl/sharedStrings.xml')
    const total = sheet.uncompressedSize + (shared?.uncompressedSize ?? 0)
    const strings = shared
      ? await readSharedStrings(zip, shared, (n) => onProgress('Reading text', n / total))
      : []
    const done = shared?.uncompressedSize ?? 0

    let cells: Row = []
    let rowNumber = 0
    let column = -1
    let type = ''
    let text = ''
    let capture = false
    let phonetic = false
    await parseEntry(
      zip,
      sheet,
      (p) => {
        p.on('opentag', (tag) => {
          const name = local(tag.name)
          const a = tag.attributes as Record<string, string>
          if (name === 'c') {
            column = a.r ? columnIndex(a.r) : column + 1
            type = a.t ?? 'n'
            text = ''
          } else if (name === 'v') capture = true
          else if (name === 't') capture = !phonetic
          else if (name === 'rPh') phonetic = true
          else if (name === 'row') {
            rowNumber = a.r ? Number(a.r) : rowNumber + 1
            cells = []
            column = -1
          }
        })
        p.on('text', (t) => {
          if (capture) text += t
        })
        p.on('closetag', (tag) => {
          const name = local(tag.name)
          if (name === 'v' || name === 't') capture = false
          else if (name === 'rPh') phonetic = false
          else if (name === 'c') {
            if (text === '') return
            const isNumber = type === 'n'
            let value = text
            if (type === 's') value = strings[Number(text)] ?? ''
            else if (type === 'b') value = text === '1' ? 'TRUE' : 'FALSE'
            else if (!isNumber) value = unescape(text)
            if (value !== '') cells[column] = { value, isNumber }
          } else if (name === 'row') onRow(rowNumber, cells)
        })
      },
      (n) => onProgress('Reading rows', (done + n) / total)
    )
  } finally {
    zip.close()
  }
}
