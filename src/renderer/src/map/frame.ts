import { WebMercatorViewport } from '@deck.gl/core'
import type { DatasetMeta, ViewState } from '../../../shared/types'
import type { Point } from '../points'
import { projectTop } from './labels'

const PITCH = 45
/** Below this width the toolbar wraps onto a second row. */
const TOOLBAR_WRAPS = 1000
const MAX_LAT = 85
/** Size of the whole world at zoom 0, in px. */
const WORLD = 512

/** The part of the map a new view fills: clear of the toolbar, with room for labels. */
export const freeArea = (width: number, height: number) => ({
  left: 30,
  top: (width < TOOLBAR_WRAPS ? 92 : 50) + 45,
  right: width - 100,
  bottom: height - 40
})

/** Screen box around the imported area, counting a full-height bar on every corner. Null if a corner is behind the camera. */
export function screenBox([west, south, east, north]: DatasetMeta['bounds'], viewport: WebMercatorViewport) {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
  for (const lng of [west, east]) {
    for (const lat of [south, north].map((l) => Math.max(-MAX_LAT, Math.min(MAX_LAT, l)))) {
      const corner: Point = { row: 0, name: '', lng, lat, size: 1, color: '' }
      const top = projectTop(viewport, corner, { shape: 'bars', thickness: 0 })
      if (!top) return null
      const base = viewport.project([lng, lat])
      box.left = Math.min(box.left, top[0], base[0])
      box.right = Math.max(box.right, top[0], base[0])
      box.top = Math.min(box.top, top[1], base[1])
      box.bottom = Math.max(box.bottom, top[1], base[1])
    }
  }
  return box
}

/**
 * First view of a new map: every imported point in sight, tilted so bars read as bars. Tilt and
 * perspective rule out a formula, so it tries zoom levels and keeps the closest one that fits.
 */
export function frameView(bounds: DatasetMeta['bounds'], width: number, height: number): ViewState {
  const area = freeArea(width, height)
  const at = (zoom: number): { view: ViewState; fits: boolean } => {
    const half = [width, height].map((px) => px / 2 / 2 ** zoom)
    let lng = (bounds[0] + bounds[2]) / 2
    let lat = Math.max(-MAX_LAT, Math.min(MAX_LAT, (bounds[1] + bounds[3]) / 2))
    let fits = false
    // Each move changes the perspective a little, so centring takes a few rounds.
    for (let i = 0; i < 12; i++) {
      const viewport = new WebMercatorViewport({ width, height, longitude: lng, latitude: lat, zoom, pitch: PITCH, bearing: 0 })
      const box = screenBox(bounds, viewport)
      if (!box) return { view: { lng, lat, zoom, pitch: PITCH, bearing: 0 }, fits: false }
      fits = box.left >= area.left - 1 && box.right <= area.right + 1 && box.top >= area.top - 1 && box.bottom <= area.bottom + 1
      const dx = (box.left + box.right - area.left - area.right) / 2
      const dy = (box.top + box.bottom - area.top - area.bottom) / 2
      if (Math.hypot(dx, dy) < 0.5 || i === 11) break
      const flat = viewport.projectFlat(viewport.unproject([width / 2 + dx, height / 2 + dy]))
      // The map never scrolls past the edge of the world, so neither may the view.
      const [x, y] = flat.map((v, axis) => Math.max(Math.min(half[axis], WORLD / 2), Math.min(WORLD - Math.min(half[axis], WORLD / 2), v)))
      ;[lng, lat] = viewport.unprojectFlat([x, y])
    }
    return { view: { lng, lat, zoom, pitch: PITCH, bearing: 0 }, fits }
  }
  // The map can't zoom out further than the world filling the window.
  let low = Math.max(0, Math.log2(Math.max(width, height) / WORLD))
  let high = 14
  let best = at(low).view
  for (let i = 0; i < 16; i++) {
    const zoom = i === 0 ? high : (low + high) / 2
    const { view, fits } = at(zoom)
    if (fits) {
      best = view
      low = zoom
      if (i === 0) break
    } else high = zoom
  }
  return best
}
