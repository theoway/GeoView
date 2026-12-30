import type { ExportFormat } from '../../../shared/types'
import { barHeight, bubbleRadius, formatNumber, fraction, legendValues } from '../scale'
import { showToast, useStore } from '../store'
import type { MapController } from './controller'
import { creditText } from './credits'

const FONT = '"Inter Variable", system-ui, sans-serif'

function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.save()
  ctx.shadowColor = 'rgba(15, 23, 42, 0.25)'
  ctx.shadowBlur = 12
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 8)
  ctx.fill()
  ctx.restore()
}

/** Height of the strip above the map. The name goes there, so it can never hide a point or a label. */
const TITLE = 48

function withTitle(map: HTMLCanvasElement, scale: number, name: string): HTMLCanvasElement {
  const out = document.createElement('canvas')
  out.width = map.width
  out.height = map.height + Math.round(TITLE * scale)
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.drawImage(map, 0, out.height - map.height)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.font = `700 18px ${FONT}`
  ctx.fillStyle = '#1e2937'
  ctx.textBaseline = 'middle'
  const room = map.width / scale - 32
  let text = name
  while (ctx.measureText(text).width > room && text.length > 1) text = `${text.replace(/…$/, '').slice(0, -1)}…`
  ctx.fillText(text, 16, TITLE / 2 + 1)
  return out
}

function drawLegend(ctx: CanvasRenderingContext2D, height: number) {
  const { draft, maxValue } = useStore.getState()
  const values = legendValues(maxValue)
  if (!draft || !values.length) return
  const bars = draft.shape === 'bars'
  const column = 72
  const w = Math.max(200, values.length * column + 24)
  const h = 124
  const top = height - h - 16
  box(ctx, 16, top, w, h)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  ctx.fillStyle = '#64748b'
  ctx.font = `600 11px ${FONT}`
  ctx.fillText(draft.sizeBy.toUpperCase(), 30, top + 22, w - 28)
  ctx.textAlign = 'center'
  values.forEach((v, i) => {
    const x = 28 + column * (i + 0.5)
    const f = fraction(v, maxValue)
    const base = top + 98
    // Neutral, because every colour on the map belongs to a name.
    ctx.fillStyle = '#64748b'
    if (bars) {
      const barH = barHeight(f) * 0.32
      ctx.fillRect(x - 5, base - barH, 10, barH)
    } else {
      const r = bubbleRadius(f)
      ctx.beginPath()
      ctx.arc(x, base - r, r, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.fillStyle = '#334155'
    ctx.font = `500 11px ${FONT}`
    ctx.fillText(formatNumber(v), x, top + 114, column - 6)
  })
}

function drawCredits(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const text = creditText(useStore.getState().draft?.base ?? 'map')
  ctx.font = `400 11px ${FONT}`
  const w = ctx.measureText(text).width + 12
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
  ctx.fillRect(width - w, height - 20, w, 20)
  ctx.fillStyle = '#334155'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(text, width - w + 6, height - 9)
}

async function toPdf(canvas: HTMLCanvasElement, title: string): Promise<ArrayBuffer> {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const margin = 8
  const [pageW, pageH] = [297, 210]
  const scale = Math.min((pageW - margin * 2) / canvas.width, (pageH - margin * 2) / canvas.height)
  const [w, h] = [canvas.width * scale, canvas.height * scale]
  pdf.setProperties({ title, creator: 'GeoView' })
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', (pageW - w) / 2, (pageH - h) / 2, w, h)
  return pdf.output('arraybuffer')
}

const toBytes = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<ArrayBuffer>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b.arrayBuffer()) : reject(new Error('The picture is too large for this PC'))), type, 0.95)
  )

export async function exportMap(controller: MapController, format: ExportFormat) {
  const { draft, busy } = useStore.getState()
  if (!draft || busy) return
  try {
    if (!(await window.geoview.chooseExportPath(draft.name, format))) return
    useStore.setState({ busy: 'Exporting…' })
    const { canvas, scale, complete } = await controller.capture()
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    const [w, h] = [canvas.width / scale, canvas.height / scale]
    drawLegend(ctx, h)
    drawCredits(ctx, w, h)
    const picture = withTitle(canvas, scale, draft.name)
    const bytes = format === 'pdf' ? await toPdf(picture, draft.name) : await toBytes(picture, `image/${format}`)
    const error = await window.geoview.writeExport(bytes)
    if (error) useStore.setState({ dialog: { type: 'error', title: 'The map was not exported', message: error } })
    else showToast(complete ? 'Map exported.' : 'Map exported, but part of the base map had not loaded. Check your internet connection.')
  } catch (e) {
    window.geoview.logError(`Export: ${e instanceof Error ? e.stack : e}`)
    useStore.setState({ dialog: { type: 'error', title: 'The map was not exported', message: 'Try again with a smaller window.' } })
  } finally {
    useStore.setState({ busy: null })
  }
}
