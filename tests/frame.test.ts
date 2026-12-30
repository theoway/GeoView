import { WebMercatorViewport } from '@deck.gl/core'
import { expect, test } from 'vitest'
import { frameView, freeArea, screenBox } from '../src/renderer/src/map/frame'

const SIZES = [[630, 570], [816, 618], [1050, 850], [1370, 900]] as const
const AREAS: Record<string, [number, number, number, number]> = {
  'several countries': [-3.5, -2.8, 39.2, 14.1],
  'one state': [7, 9.9, 8.4, 11.4],
  'tall and narrow': [8, -34, 10, 37],
  'one point': [3.4, 6.5, 3.4, 6.5]
}

for (const [name, bounds] of Object.entries(AREAS)) {
  test(`a new map shows all of ${name}, clear of the toolbar, at any window size`, () => {
    for (const [width, height] of SIZES) {
      const v = frameView(bounds, width, height)
      const viewport = new WebMercatorViewport({ width, height, longitude: v.lng, latitude: v.lat, zoom: v.zoom, pitch: v.pitch, bearing: v.bearing })
      const box = screenBox(bounds, viewport)!
      const area = freeArea(width, height)
      expect(box.left).toBeGreaterThanOrEqual(area.left - 2)
      expect(box.right).toBeLessThanOrEqual(area.right + 2)
      expect(box.top).toBeGreaterThanOrEqual(area.top - 2)
      expect(box.bottom).toBeLessThanOrEqual(area.bottom + 2)
      // Close, too: the area is filled in at least one direction, unless the zoom limit stops it.
      const filled = Math.max((box.right - box.left) / (area.right - area.left), (box.bottom - box.top) / (area.bottom - area.top))
      if (v.zoom < 14) expect(filled).toBeGreaterThan(0.95)
    }
  })
}

test('a worldwide file still gives a usable view', () => {
  const v = frameView([-180, -90, 180, 90], 1050, 850)
  expect(Object.values(v).every(Number.isFinite)).toBe(true)
})
