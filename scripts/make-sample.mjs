/**
 * Writes samples/sample_100k.xlsx: synthetic places around real state capitals, laid out the way
 * Excel writes it (shared strings), with a few bad rows so the import summary has something to show.
 *
 *   npm run sample               100,000 rows
 *   npm run sample -- 500000     any other size
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'

const ROWS = Number(process.argv[2] ?? 100_000)
if (!Number.isInteger(ROWS) || ROWS < 100 || ROWS > 1_000_000) throw new Error('Row count must be between 100 and 1,000,000')
const OUT = `samples/sample_${ROWS % 1000 ? ROWS : `${ROWS / 1000}k`}.xlsx`
const HEADERS = ['Name', 'Type', 'State', 'Locality', 'Country', 'Latitude', 'Longitude', 'Elevation (ft)', 'Pop. Estimate']

// Country, state, latitude, longitude, typical elevation (ft)
const STATES = `Nigeria|Lagos|6.55|3.45|60;Nigeria|Benue|7.35|8.75|500;Nigeria|Kaduna|10.4|7.7|2050;Nigeria|Kano|11.75|8.55|1580
Nigeria|Abia|5.5|7.5|400;Nigeria|Oyo|8.1|3.6|1000;Nigeria|Plateau|9.2|9.5|3900;Nigeria|Enugu|6.5|7.4|750;Nigeria|Borno|11.9|13.1|1050
Nigeria|Niger|9.9|5.6|850;Nigeria|Edo|6.6|5.9|450;Nigeria|Ogun|7.0|3.4|300;Nigeria|Sokoto|13.0|5.3|980;Nigeria|Taraba|8.0|10.8|1400
Nigeria|Cross River|5.9|8.5|500;Ghana|Ashanti|6.8|-1.5|900;Ghana|Northern|9.5|-0.9|560;Ghana|Volta|6.9|0.45|600;Ghana|Western|5.6|-2.3|250
Kenya|Nakuru|-0.4|36.0|6100;Kenya|Kitui|-1.4|38.0|3600;Kenya|Turkana|3.2|35.6|1900;Kenya|Meru|0.1|37.7|5100
Cameroon|Centre|4.6|11.7|2300;Cameroon|Adamawa|7.3|13.5|3600;Cameroon|West|5.5|10.5|4500`
  .split(/[;\n]/)
  .map((s) => s.split('|'))
  .map(([country, state, lat, lng, elevation]) => ({ country, state, lat: +lat, lng: +lng, elevation: +elevation }))
const TYPES = ['Village', 'Village', 'Village', 'Town', 'Town', 'Hamlet', 'City']
const A = 'Ab Ad Af Ag Ak Al Am An Ap Ar As At Ba Be Bi Bo Bu Da De Do Du Ef Eg Ek El En Es Fa Ga Ge Gi Go Gu Ha Ib Id Ig Ij Ik Il Ir Is Ja Ka Ke Ko Ku La Lo Ma Mi Mo Na Ng Nk Ob Od Of Og Ok Ol Om On Or Os Ot Ow Oy Pa Ra Ri Sa Se So Ta To Tu Ub Ud Ug Uk Um Un Ut Wa Wu Ya Yo Za Zu'.split(' ')
const B = 'a aba aki ala ama ani ara asa ata ba bi bo da de do eda eke ele emi eni ere eta fa ga gbo ha iri iso ka ke ki kpa la le lo ma me mi mu na ne no nu oka ola omi oro ra re ri ro sa si so ta ti to tu wa wo ya ye za'.split(' ')
const C = ['', '', '', '', 'n', 'ri', 'la', 'ko', 'bu', 'ma', 'gi', 'wa', ' North', ' South', ' East', ' West', ' Town']

// Seeded, so every run gives the same file.
let seed = 20261224
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const pick = (list) => list[Math.floor(random() * list.length)]
const spread = () => (random() + random() + random()) / 1.5 - 1 // bell-shaped, -1 to 1
const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d
const name = () => pick(A) + pick(B) + pick(C)

const localities = new Map(STATES.map((s) => [s, Array.from({ length: 24 }, () => ({ name: name(), dLat: spread() * 0.9, dLng: spread() * 0.9 }))]))

function place(state, fixedName) {
  const locality = pick(localities.get(state))
  const type = pick(TYPES)
  const size = { Hamlet: 250, Village: 1800, Town: 24_000, City: 310_000 }[type]
  return [
    fixedName ?? name(),
    type,
    state.state,
    locality.name,
    state.country,
    round(state.lat + locality.dLat + spread() * 0.2, 5),
    round(state.lng + locality.dLng + spread() * 0.2, 5),
    random() < 0.01 ? null : Math.max(3, Math.round(state.elevation * (1 + spread() * 0.6))),
    random() < 0.02 ? null : Math.round(size * (0.4 + random() * 1.6))
  ]
}

// The filter example: Aba, Ababu and Afara in Lagos, Benue and Kaduna (plus Abia, which must drop out).
const example = ['Aba', 'Ababu', 'Afara'].flatMap((n) => ['Lagos', 'Benue', 'Kaduna', 'Abia'].map((s) => place(STATES.find((x) => x.state === s), n)))
const bad = new Map([
  [500, HEADERS],
  [1200, ['Badlat', 'Town', 'Lagos', 'X', 'Nigeria', 96.2, 3.4, 10, 10]],
  [2300, ['Badlng', 'Town', 'Lagos', 'X', 'Nigeria', 6.2, -190.5, 10, 10]],
  [3400, ['Textlat', 'Town', 'Lagos', 'X', 'Nigeria', 'unknown', 3.4, 10, 10]],
  [4500, [null, 'Town', 'Lagos', 'X', 'Nigeria', 6.2, 3.4, 10, 10]]
])

const strings = new Map()
const xml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
const cell = (v, col, row) => {
  if (v === null) return ''
  const ref = String.fromCharCode(65 + col) + row
  if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`
  if (!strings.has(v)) strings.set(v, strings.size)
  return `<c r="${ref}" t="s"><v>${strings.get(v)}</v></c>`
}
const rowXml = (values, row) => `<row r="${row}">${values.map((v, i) => cell(v, i, row)).join('')}</row>`

const sheet = [rowXml(HEADERS, 1)]
for (let i = 1; i <= ROWS; i++) sheet.push(rowXml(bad.get(i + 1) ?? example[i - 1] ?? place(pick(STATES)), i + 1))

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG = 'http://schemas.openxmlformats.org/package/2006'
const CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
const files = {
  '[Content_Types].xml': `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${CT}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${CT}.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${CT}.sharedStrings+xml"/></Types>`,
  '_rels/.rels': `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Places" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  'xl/worksheets/sheet1.xml': `<worksheet xmlns="${MAIN}"><sheetData>${sheet.join('')}</sheetData></worksheet>`,
  'xl/sharedStrings.xml': `<sst xmlns="${MAIN}">${[...strings.keys()].map((s) => `<si><t xml:space="preserve">${xml(s)}</t></si>`).join('')}</sst>`
}
mkdirSync('samples', { recursive: true })
writeFileSync(OUT, zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(HEAD + v)])), { level: 6 }))
console.log(`${OUT}: ${ROWS.toLocaleString('en')} rows (${bad.size} deliberately bad)`)
