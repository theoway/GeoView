import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'

type Value = string | number | null
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

const sheetXml = (rows: Value[][]) =>
  `<worksheet><sheetData>${rows
    .map((r, i) => {
      const cells = r.map((v, c) => {
        const ref = String.fromCharCode(65 + c) + (i + 1)
        if (v === null) return ''
        return typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`
      })
      return `<row r="${i + 1}">${cells.join('')}</row>`
    })
    .join('')}</sheetData></worksheet>`

export function writeFiles(files: Record<string, string>) {
  const path = join(mkdtempSync(join(tmpdir(), 'geoview-test-')), 'test.xlsx')
  writeFileSync(path, zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))))
  return path
}

/** The first tab points at sheet2.xml, as happens after a user reorders tabs in Excel. */
export const writeXlsx = (rows: Value[][]) =>
  writeFiles({
    'xl/workbook.xml': `<workbook xmlns:r="${REL}"><sheets><sheet name="First" sheetId="2" r:id="rId2"/><sheet name="Second" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/worksheet" Target="/xl/worksheets/sheet2.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': sheetXml([['Wrong sheet']]),
    'xl/worksheets/sheet2.xml': sheetXml(rows)
  })
