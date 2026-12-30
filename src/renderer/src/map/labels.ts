import type { WebMercatorViewport } from '@deck.gl/core'
import type { PointStyle } from '../../../shared/types'
import { BLACK } from '../colors'
import { barHeight, bubbleRadius } from '../scale'
import type { Point, Spot } from '../points'
import { type Look, spread } from './spread'

/**
 * Labels are drawn on a 2D canvas above the map rather than as HTML or WebGL text: it copes with
 * thousands of names, handles every script, and the export can redraw the same labels sharply at
 * any resolution.
 */

const FONT = '13px "Inter Variable", system-ui, sans-serif'
const BOLD_FONT = `700 ${FONT}`
const NORMAL_FONT = `500 ${FONT}`
const PAD_X = 8
const HEIGHT = 25
/** Labels drawn per frame. Anything beyond is added in the following frames, so moving stays smooth. */
const PER_FRAME = 2500

const EARTH = 40_075_016.686

/** Metres per screen pixel at the equator. */
export const metresPerPixel = (zoom: number) => EARTH / (512 * 2 ** zoom)

/** Mercator stretches heights away from the equator; this keeps equal values equally tall. */
export const latitudeFactor = (lat: number) => Math.cos((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180)

/** Screen position of the top of a point, or null when it is behind the camera. */
export function projectTop(viewport: WebMercatorViewport, p: Point, look: Look): [number, number] | null {
  const bars = look.shape === 'bars'
  const metres = bars ? barHeight(p.size) * latitudeFactor(p.lat) * metresPerPixel(viewport.zoom) : 0
  const [x, y, z] = viewport.projectPosition([p.lng, p.lat, metres])
  const m = viewport.pixelProjectionMatrix
  const w = m[3] * x + m[7] * y + m[11] * z + m[15]
  if (w <= 0) return null
  const sx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w
  const sy = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w
  // Further from the camera the gap between points at one position shrinks, as in the layers.
  const [cx, cy] = viewport.center
  const near = p.spot ? (m[3] * cx + m[7] * cy + m[15]) / w : 0
  const [dx, dy] = spread(p, look)
  // project() returns y from the top; the raw matrix does too in deck.gl's pixel space.
  return [sx + dx * near, sy + dy * near - (bars ? 0 : bubbleRadius(p.size))]
}

const widths = new Map<string, number>()
function textWidth(ctx: CanvasRenderingContext2D, text: string, bold: boolean) {
  const key = (bold ? 'b' : 'n') + text
  let w = widths.get(key)
  if (w === undefined) {
    ctx.font = bold ? BOLD_FONT : NORMAL_FONT
    widths.set(key, (w = ctx.measureText(text).width))
  }
  return w
}
/** Widths measured before the font has loaded are wrong. */
export const forgetTextWidths = () => widths.clear()

export interface LabelScene {
  viewport: WebMercatorViewport
  points: Point[]
  look: Look
  showNames: boolean
  styles: Record<number, PointStyle>
}

/** Where a label is on screen, for finding it under the pointer. */
export interface LabelBox {
  point: Point
  x: number
  y: number
  width: number
  height: number
}

type Place = Omit<LabelBox, 'point' | 'height'>

/** The usual place, above and to the right of the point. */
const GAP_X = 24
const GAP_Y = 36

function drawLabel(ctx: CanvasRenderingContext2D, name: string, style: PointStyle | undefined, [x, y]: [number, number], place: Place) {
  const { x: left, y: top, width } = place
  // White under dark, so the pointer line shows on both the pale map and dark satellite pictures.
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(left > x ? left : left + width, top + HEIGHT / 2)
  ctx.lineWidth = 3
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
  ctx.stroke()
  ctx.lineWidth = 1
  ctx.strokeStyle = '#4b5563'
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#aeb6c2'
  ctx.beginPath()
  ctx.roundRect(left + 0.5, top + 0.5, width, HEIGHT, 3)
  ctx.fill()
  ctx.stroke()
  ctx.font = style?.bold ? BOLD_FONT : NORMAL_FONT
  ctx.fillStyle = style?.textColor ?? BLACK
  ctx.fillText(name, left + PAD_X, top + HEIGHT / 2 + 1)
}

export interface SpotLabel {
  index: number
  at: [number, number]
  width: number
}

/**
 * Labels of points at one position: right and left in turn, stacked upwards on each side. Each next
 * label on a side sits higher and further out, so none overlap and every pointer line is different.
 */
export function placeAround(labels: SpotLabel[]): Map<number, Place> {
  const places = new Map<number, Place>()
  const right = Math.max(...labels.map((l) => l.at[0])) + GAP_X
  const left = Math.min(...labels.map((l) => l.at[0])) - GAP_X
  for (const side of [0, 1]) {
    let ceiling = Infinity
    labels
      .filter((_, i) => i % 2 === side)
      // Lowest first, so a short bar is not passed over by the line of a tall one.
      .sort((a, b) => b.at[1] - a.at[1] || a.index - b.index)
      .forEach(({ index, at, width }, rank) => {
        const y = Math.round(Math.min(at[1] - GAP_Y, ceiling - HEIGHT - 4))
        const out = Math.min(rank, 6) * 10
        places.set(index, { x: Math.round(side ? left - out - width : right + out), y, width })
        ceiling = y
      })
  }
  return places
}

/**
 * Yields after every PER_FRAME labels so the caller can spread the work over frames.
 * Adds the place of each label it draws to `boxes`.
 */
export function* labelPainter(ctx: CanvasRenderingContext2D, scene: LabelScene, boxes: LabelBox[] = []): Generator<void> {
  const { viewport, points, look, showNames, styles } = scene
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 1
  const shown = (p: Point) => styles[p.row]?.showName ?? showNames
  const widthOf = (p: Point) => textWidth(ctx, p.name, !!styles[p.row]?.bold) + PAD_X * 2
  const spots = new Map<Spot, Map<number, Place>>()
  const placeInSpot = (p: Point) => {
    let places = spots.get(p.spot!)
    if (!places) {
      const labels: SpotLabel[] = []
      for (const other of p.spot!) {
        const at = shown(other) && projectTop(viewport, other, look)
        if (at) labels.push({ index: other.index!, at, width: widthOf(other) })
      }
      spots.set(p.spot!, (places = placeAround(labels)))
    }
    return places.get(p.index!)!
  }
  let drawn = 0
  for (const p of points) {
    if (!shown(p)) continue
    const at = projectTop(viewport, p, look)
    if (!at || at[0] < -400 || at[0] > viewport.width + (p.spot ? 400 : 10) || at[1] < -10 || at[1] > viewport.height + 60) continue
    const place = p.spot ? placeInSpot(p) : { x: Math.round(at[0] + GAP_X), y: Math.round(at[1] - GAP_Y), width: widthOf(p) }
    drawLabel(ctx, p.name, styles[p.row], at, place)
    boxes.push({ point: p, ...place, height: HEIGHT })
    if (++drawn % PER_FRAME === 0) yield
  }
}
