import { NAME_COLORS } from './colors'
import type { Dataset } from './dataset'
import { fraction } from './scale'

/** Points shown at exactly the same Latitude and Longitude, in the order of the file. */
export type Spot = Point[]

export interface Point {
  row: number
  name: string
  /** True position, as in the file. */
  lng: number
  lat: number
  /** Size relative to the largest point shown, 0 to 1. */
  size: number
  /** The colour of its Name. A colour the user picked for this point comes before it. */
  color: string
  /** Only when it shares its position with others: all of them, and which one this is. */
  spot?: Spot
  index?: number
}

/**
 * Hands every name its colour the first time it is shown: its place in the list decides. Names are
 * never taken off the list, so colours don't change while filtering. Returns the same list if nothing is new.
 */
export function addNames(names: readonly number[], rows: Uint32Array, codes: Uint32Array, dictionarySize: number) {
  const place = new Int32Array(dictionarySize).fill(-1)
  names.forEach((code, i) => (place[code] = i))
  const added: number[] = []
  for (const row of rows) {
    const code = codes[row]
    if (place[code] < 0) place[code] = names.length + added.push(code) - 1
  }
  return { names: added.length ? [...names, ...added] : names, place }
}

/** Finds points at the same position with a hash table over the coordinates; fast enough for every row at once. */
function findSpots(points: Point[]) {
  let size = 16
  while (size < points.length * 2) size *= 2
  const slots = new Int32Array(size).fill(-1)
  const floats = new Float64Array(2)
  const bits = new Int32Array(floats.buffer)
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    // Adding 0 turns -0 into 0.
    floats[0] = p.lng + 0
    floats[1] = p.lat + 0
    let h = Math.imul(bits[0] ^ Math.imul(bits[1], 0x9e3779b1), 0x85ebca6b) ^ Math.imul(bits[2] ^ Math.imul(bits[3], 0xc2b2ae35), 0x27d4eb2f)
    h ^= h >>> 15
    for (let slot = h & (size - 1); ; slot = (slot + 1) & (size - 1)) {
      const first = points[slots[slot]]
      if (!first) {
        slots[slot] = i
        break
      }
      if (first.lng === p.lng && first.lat === p.lat) {
        if (!first.spot) {
          first.spot = [first]
          first.index = 0
        }
        p.spot = first.spot
        p.index = first.spot.push(p) - 1
        break
      }
    }
  }
}

export function buildPoints(ds: Dataset, rows: Uint32Array, sizeBy: string, shownBefore: readonly number[]) {
  const values = ds.numbers.get(sizeBy)!
  const lat = ds.numbers.get('Latitude')!
  const lng = ds.numbers.get('Longitude')!
  const { codes, dictionary } = ds.texts.Name
  const { names, place } = addNames(shownBefore, rows, codes, dictionary.length)
  let maxValue = 0
  for (const row of rows) if (values[row] > maxValue) maxValue = values[row]
  const points: Point[] = Array.from(rows, (row) => ({
    row,
    name: dictionary[codes[row]],
    lng: lng[row],
    lat: lat[row],
    size: fraction(values[row], maxValue),
    color: NAME_COLORS[place[codes[row]] % NAME_COLORS.length],
    spot: undefined,
    index: undefined
  }))
  findSpots(points)
  return { points, maxValue, names }
}
