import { expect, test } from 'vitest'
import { NAME_COLORS } from '../src/renderer/src/colors'
import type { Dataset } from '../src/renderer/src/dataset'
import { placeAround } from '../src/renderer/src/map/labels'
import { spread } from '../src/renderer/src/map/spread'
import { buildPoints } from '../src/renderer/src/points'
import { bubbleRadius } from '../src/renderer/src/scale'

function dataset(rows: [name: string, lat: number, lng: number, value: number][]): Dataset {
  const dictionary = [...new Set(rows.map((r) => r[0]))].sort()
  const column = (i: 1 | 2 | 3) => Float64Array.from(rows, (r) => r[i])
  return {
    rowCount: rows.length,
    numbers: new Map([['Latitude', column(1)], ['Longitude', column(2)], ['V', column(3)]]),
    texts: { Name: { dictionary, codes: Uint32Array.from(rows, (r) => dictionary.indexOf(r[0])) } }
  } as unknown as Dataset
}
const all = (ds: Dataset) => Uint32Array.from({ length: ds.rowCount }, (_, i) => i)

test('a name keeps its colour while filters change, and every point with that name shares it', () => {
  const ds = dataset([['Saka', 1, 1, 5], ['Akam', 2, 2, 5], ['Saka', 3, 3, 5], ['Kamo', 4, 4, 5]])
  const first = buildPoints(ds, Uint32Array.of(3), 'V', [])
  const then = buildPoints(ds, all(ds), 'V', first.names)
  const colours = Object.fromEntries(then.points.map((p) => [p.name, p.color]))
  expect(colours).toEqual({ Kamo: NAME_COLORS[0], Saka: NAME_COLORS[1], Akam: NAME_COLORS[2] })
  expect(then.points[0].color).toBe(then.points[2].color)
  // Shown again later, alone: still the same, and nothing new to save.
  const later = buildPoints(ds, Uint32Array.of(1), 'V', then.names)
  expect(later.points[0].color).toBe(colours.Akam)
  expect(later.names).toBe(then.names)
})

test('there are 20 different colours, and they start again after the last', () => {
  expect(new Set(NAME_COLORS).size).toBe(20)
  const ds = dataset(Array.from({ length: 45 }, (_, i) => [`N${i}`, i, i, 1]))
  const { points } = buildPoints(ds, all(ds), 'V', [])
  expect(new Set(points.slice(0, 20).map((p) => p.color)).size).toBe(20)
  expect(points[40].color).toBe(points[0].color)
})

test('only points at exactly the same position are grouped', () => {
  const ds = dataset([['A', 5.89, 7.55, 1], ['B', 5.89, 7.55, 1], ['C', 5.89, 7.550001, 1], ['D', 0, 0, 1], ['E', -0, 0, 1], ['F', 7.55, 5.89, 1]])
  const { points } = buildPoints(ds, all(ds), 'V', [])
  expect(points.map((p) => p.spot?.map((q) => q.name).join('') ?? '')).toEqual(['AB', 'AB', '', 'DE', 'DE', ''])
  expect(spread(points[2], { shape: 'bars', thickness: 12 })).toEqual([0, 0])
})

test('points at one position stand clear of each other, the first on the right', () => {
  for (const n of [2, 3, 4, 7]) {
    const ds = dataset(Array.from({ length: n }, (_, i) => [`N${i}`, 1, 1, 10 + i * 30]))
    const { points } = buildPoints(ds, all(ds), 'V', [])
    for (const shape of ['bars', 'bubbles'] as const) {
      const at = points.map((p) => spread(p, { shape, thickness: 12 }))
      expect(at[0][0]).toBeGreaterThan(at[1][0])
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < i; j++) {
          const gap = Math.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1])
          expect(gap).toBeGreaterThanOrEqual(shape === 'bars' ? 12 * Math.SQRT2 : bubbleRadius(points[i].size) + bubbleRadius(points[j].size))
        }
      }
    }
  }
})

test('their labels never overlap and go right, left, right, left', () => {
  for (const heights of [[100, 100], [100, 100, 100, 100], [20, 190, 60, 185, 100, 90, 30], Array.from({ length: 30 }, (_, i) => i * 6)]) {
    const labels = heights.map((h, index) => ({ index, at: [500 + (index % 2 ? -10 : 10), 600 - h] as [number, number], width: 40 + ((index * 37) % 90) }))
    const boxes = [...placeAround(labels)].map(([index, b]) => ({ index, ...b }))
    expect(boxes).toHaveLength(heights.length)
    for (const a of boxes) {
      expect(a.index % 2 ? a.x + a.width < 490 : a.x > 510).toBe(true)
      for (const b of boxes) {
        if (a.index < b.index) expect(a.x + a.width < b.x || b.x + b.width < a.x || a.y + 25 < b.y || b.y + 25 < a.y).toBe(true)
      }
    }
    expect(new Set(boxes.map((b) => `${b.x} ${b.y}`)).size).toBe(boxes.length)
  }
})
