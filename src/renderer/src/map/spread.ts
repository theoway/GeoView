import { type Accessor, type DefaultProps, LayerExtension } from '@deck.gl/core'
import { bubbleRadius } from '../scale'
import type { Draft } from '../store'
import type { Point, Spot } from '../points'

export type Look = Pick<Draft, 'shape' | 'thickness'>

/** Beyond this many at one position they start a new row (bars) or a spiral (bubbles). */
const ROW = 8

/** Even ones go right, odd ones left, working outwards: 0 is nearest the middle on the right. */
const slot = (i: number, n: number) => {
  const left = Math.floor(n / 2)
  return (i % 2 ? left - 1 - (i - 1) / 2 : left + i / 2) - (n - 1) / 2
}

const NONE: [number, number] = [0, 0]

const radii = new WeakMap<Spot, number>()
function largestRadius(spot: Spot) {
  let radius = radii.get(spot)
  if (radius === undefined) radii.set(spot, (radius = spot.reduce((max, p) => Math.max(max, bubbleRadius(p.size)), 0)))
  return radius
}

/**
 * How far a point is drawn from its true position, in pixels to the right and down, so that points at
 * the same position stand side by side. Only the drawing moves; the point keeps its coordinates.
 */
export function spread({ spot, index }: Point, { shape, thickness }: Look): [number, number] {
  if (!spot) return NONE
  const i = index!
  const n = spot.length
  if (shape === 'bars') {
    const rows = Math.ceil(n / ROW)
    const row = Math.floor(i / ROW)
    const inRow = row < rows - 1 ? ROW : n - row * ROW
    // Wide enough for a bar seen corner first.
    return [slot(i % ROW, inRow) * (thickness * 1.45 + 2), (row - (rows - 1) / 2) * Math.min(12, 100 / rows)]
  }
  const radius = largestRadius(spot) + 1
  if (n > ROW) {
    const step = Math.min(radius * 1.6, 120 / Math.sqrt(n))
    const angle = i * Math.PI * (3 - Math.sqrt(5))
    return [Math.cos(angle) * step * Math.sqrt(i + 0.5), Math.sin(angle) * step * Math.sqrt(i + 0.5)]
  }
  // Evenly round a ring that is just large enough for them to touch.
  const angle = (slot(i, n) + (n - 1) / 2) * ((Math.PI * 2) / n) + Math.PI
  const ring = radius / Math.sin(Math.PI / n)
  return [Math.cos(angle) * ring, Math.sin(angle) * ring]
}

type SpreadProps = { getSpread?: Accessor<Point, [number, number]> }

/** Lets a deck.gl layer draw, and hit-test, each item a number of pixels away from its position. */
export class SpreadExtension extends LayerExtension {
  static override extensionName = 'SpreadExtension'
  static override defaultProps: DefaultProps<SpreadProps> = { getSpread: { type: 'accessor', value: [0, 0] } }

  override getShaders() {
    return {
      inject: {
        'vs:#decl': 'in vec2 spreadPixels;',
        'vs:DECKGL_FILTER_GL_POSITION': 'position.xy += project_pixel_size_to_clipspace(vec2(spreadPixels.x, -spreadPixels.y));'
      }
    }
  }

  override initializeState(this: any) {
    this.getAttributeManager()?.addInstanced({ spreadPixels: { size: 2, accessor: 'getSpread' } })
  }
}
