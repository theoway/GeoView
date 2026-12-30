import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { importFile, parseSheet } from '../src/main/importer'
import { writeFiles, writeXlsx } from './helpers'

const H = ['Name', 'Type', 'State', 'Locality', 'Country', 'Latitude', 'Longitude', 'Elevation (ft)', 'Pop. Estimate']
const row = (name: string | null, lat: number | string | null, lng: number | string | null, elevation: number | string | null = 100) => [name, 'Town', 'Lagos', 'Ikeja', 'Nigeria', lat, lng, elevation, 5000]

test('reads the first tab and reports why each row was skipped', async () => {
  const r = await parseSheet(
    writeXlsx([H, row('Aba', 6.5, 3.4), row(null, 6, 3), row('North', 90.1, 3), row('West', 6, -180.1), row('Text', 'x', 3), H, row('Pole', -90, 180), row('Blank', null, null)])
  )
  expect(r.rowCount).toBe(2)
  expect(r.skipped).toEqual([
    [3, 'Name is empty'],
    [4, 'Latitude is outside -90 to 90'],
    [5, 'Longitude is outside -180 to 180'],
    [6, 'Latitude is not a number'],
    [7, 'Repeated header row'],
    [9, 'Latitude is not a number; Longitude is not a number']
  ])
  expect(r.bounds).toEqual([3.4, -90, 180, 6.5])
})

test('names every missing header, and headers must match exactly', async () => {
  const headers = H.map((h) => (h === 'State' ? 'state' : h)).filter((h) => h !== 'Type')
  await expect(parseSheet(writeXlsx([headers, []]))).rejects.toThrow('these headers: Type, State')
})

test('accepts any column order, blank sizes and numbers stored as text', async () => {
  const flip = (r: (string | number | null)[]) => [...r].reverse()
  const r = await parseSheet(writeXlsx([H, row('Aba', '6.5', '-3.25', null), row('Ede', 7, 4, '1,240')].map(flip)))
  expect([...r.numbers.get('Latitude')!]).toEqual([6.5, 7])
  expect([...r.numbers.get('Elevation (ft)')!]).toEqual([NaN, 1240])
})

test('offers extra number columns, even with a stray text cell, and keeps text columns as text', async () => {
  const r = await parseSheet(writeXlsx([[...H, 'Rainfall', 'Notes'], ...[12, 'n/a', 30].map((v, i) => [...row(`P${i}`, 1, 1), v, 'dry'])]))
  expect([...r.numbers.get('Rainfall')!]).toEqual([12, NaN, 30])
  expect(r.texts.get('Notes')!.dictionary).toEqual(['dry'])
})

test('reads shared strings with rich text, phonetic hints and prefixed tags', async () => {
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const strings = [...H, 'Òdè &amp; Co']
  const path = writeFiles({
    'xl/workbook.xml': `<x:workbook xmlns:x="m" xmlns:r="${REL}"><x:sheets><x:sheet name="A" r:id="rId1"/></x:sheets></x:workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<x:sst xmlns:x="m">${strings.map((s) => `<x:si><x:r><x:t>${s.slice(0, 1)}</x:t></x:r><x:r><x:t>${s.slice(1)}</x:t></x:r><x:rPh><x:t>zzz</x:t></x:rPh></x:si>`).join('')}</x:sst>`,
    // No cell references: allowed by the format, cells are then simply consecutive.
    'xl/worksheets/sheet1.xml': `<x:worksheet xmlns:x="m"><x:sheetData><x:row>${H.map((_, i) => `<x:c t="s"><x:v>${i}</x:v></x:c>`).join('')}</x:row><x:row><x:c t="s"><x:v>9</x:v></x:c><x:c/><x:c/><x:c/><x:c/><x:c><x:v>1</x:v></x:c><x:c><x:v>2</x:v></x:c></x:row></x:sheetData></x:worksheet>`
  })
  const r = await parseSheet(path)
  expect(r.texts.get('Name')!.dictionary).toEqual(['Òdè & Co'])
  expect([...r.numbers.get('Longitude')!]).toEqual([2])
})

test('explains files that are not .xlsx', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'geoview-test-')), 'old.xlsx')
  writeFileSync(path, 'not a zip')
  await expect(parseSheet(path)).rejects.toThrow('not a valid .xlsx')
})

test('stores a file once and recognises it the next time', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'geoview-test-'))
  const path = writeXlsx([H, row('Aba', 6.5, 3.4)])
  const first = await importFile(path, dir, () => {})
  const second = await importFile(path, dir, () => {})
  expect([first.alreadyImported, second.alreadyImported]).toEqual([false, true])
  expect(second.meta).toEqual(first.meta)
  expect(readdirSync(dir)).toEqual([first.meta.id])
})
