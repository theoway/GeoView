import { AmbientLight, DirectionalLight, LightingEffect, WebMercatorViewport } from '@deck.gl/core'
import { ColumnLayer, ScatterplotLayer } from '@deck.gl/layers'
import { MapboxOverlay } from '@deck.gl/mapbox'
import { Map as MapLibre, setWorkerUrl, type StyleSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import type { ViewState } from '../../../shared/types'
import { toRgb } from '../colors'
import type { Point } from '../points'
import { barHeight, bubbleRadius } from '../scale'
import { setView, useStore } from '../store'
import { forgetTextWidths, type LabelBox, labelPainter, latitudeFactor, metresPerPixel, projectTop } from './labels'
import { SpreadExtension, spread } from './spread'
import style from './style.json'

setWorkerUrl(workerUrl)

const TILT_STEP = 10
const ROTATE_STEP = 15
const MAX_PITCH = 70
const SPREAD = [new SpreadExtension()]

export interface PointerHit {
  point: Point | null
  x: number
  y: number
}

/** Owns MapLibre, deck.gl and the label canvas, and keeps them in step with the store. */
export class MapController {
  readonly map: MapLibre
  onHover: (hit: PointerHit) => void = () => {}
  onClick: (hit: PointerHit) => void = () => {}
  onFrame: () => void = () => {}
  onBaseMap: (ok: boolean) => void = () => {}

  private overlay: MapboxOverlay
  private labels = document.createElement('canvas')
  private labelsDrawn: unknown[] = []
  /** Where the labels on screen are, in the order they were drawn. */
  private boxes: LabelBox[] = []
  /** What the pointer is over: a name label, and a bar or bubble. */
  private over: { label: Point | null; shape: Point | null } = { label: null, shape: null }
  private labelFrame = 0
  private selected: Point | null = null
  private sorted: { points: Point[]; bySize: Point[] } = { points: [], bySize: [] }
  /** True while the app, not the user, moves the camera; such moves are not "changes". */
  private silent = false
  private exporting = false
  private baseLoaded = true
  private cleanup: (() => void)[] = []

  constructor(private container: HTMLElement) {
    this.map = new MapLibre({
      container,
      style: this.style(),
      center: [10, 8],
      zoom: 2,
      maxPitch: MAX_PITCH,
      bearingSnap: 0,
      renderWorldCopies: false,
      attributionControl: false,
      trackResize: false,
      canvasContextAttributes: { antialias: true },
      maxCanvasSize: [16384, 16384]
    })
    this.overlay = new MapboxOverlay({
      interleaved: false,
      pickingRadius: 5,
      layers: [],
      effects: [
        new LightingEffect({
          ambient: new AmbientLight({ color: [255, 255, 255], intensity: 2.1 }),
          sun: new DirectionalLight({ color: [255, 255, 255], intensity: 1.1, direction: [-2, 3, -4] })
        })
      ],
      onHover: ({ object, x, y }) => {
        this.over.shape = (object as Point) ?? null
        this.hover(x, y)
      }
    })
    this.map.addControl(this.overlay)
    // Above the bars, which MapLibre puts in a control container with z-index 2.
    Object.assign(this.labels.style, { position: 'absolute', inset: '0', zIndex: '3', pointerEvents: 'none' })
    container.appendChild(this.labels)

    this.map.on('move', () => this.updateLayers())
    this.map.on('render', () => {
      this.drawLabels()
      this.onFrame()
    })
    this.map.on('moveend', () => {
      if (!this.silent) setView(this.currentView())
    })
    this.map.on('click', ({ point: { x, y } }) => {
      const point = this.labelAt(x, y) ?? (this.overlay.pickObject({ x, y, radius: 5 })?.object as Point | undefined)
      this.onClick({ point: point ?? null, x, y })
    })
    // deck.gl only knows about bars and bubbles, so the labels are looked up here.
    this.map.on('mousemove', ({ point: { x, y } }) => this.overLabel(this.labelAt(x, y), x, y))
    this.map.on('mouseout', ({ point: { x, y } }) => this.overLabel(null, x, y))
    this.map.on('error', (e) => {
      if (!('sourceId' in e) && navigator.onLine) window.geoview.logError(`Map: ${e.error?.message}`)
      this.setBaseLoaded(false)
    })
    this.map.on('sourcedata', (e) => {
      if (e.tile && 'state' in e.tile && e.tile.state === 'loaded') this.setBaseLoaded(true)
    })

    const resize = new ResizeObserver(() => this.silently(() => this.map.resize()))
    resize.observe(container)
    // MapLibre does not retry sources that failed while offline, so start the base map afresh.
    const online = () => this.map.setStyle(this.style(), { diff: false })
    window.addEventListener('online', online)
    void document.fonts.load('500 13px "Inter Variable"').then(() => {
      forgetTextWidths()
      this.refresh()
    })

    let last = useStore.getState()
    const unsubscribe = useStore.subscribe((s) => {
      const previous = last
      last = s
      if (s.viewVersion !== previous.viewVersion) this.jumpToDraft()
      if (s.draft?.base !== previous.draft?.base) this.showBase()
      if (s.points !== previous.points || s.draft !== previous.draft) this.refresh()
    })
    this.cleanup = [() => resize.disconnect(), () => window.removeEventListener('online', online), unsubscribe]
    this.jumpToDraft()
    this.refresh()
  }

  destroy() {
    for (const f of this.cleanup) f()
    cancelAnimationFrame(this.labelFrame)
    this.map.remove()
  }

  // ---- Camera ----

  private silently(move: () => void) {
    this.silent = true
    try {
      move()
    } finally {
      this.silent = false
    }
  }

  private currentView(): ViewState {
    const { lng, lat } = this.map.getCenter()
    return { lng, lat, zoom: this.map.getZoom(), pitch: this.map.getPitch(), bearing: this.map.getBearing() }
  }

  private jumpToDraft() {
    const view = useStore.getState().draft?.view
    if (!view) return
    this.silently(() => {
      this.map.stop()
      this.map.jumpTo({ center: [view.lng, view.lat], zoom: view.zoom, pitch: view.pitch, bearing: view.bearing })
    })
  }

  tilt = (steps: number) =>
    this.map.easeTo({ pitch: Math.max(0, Math.min(MAX_PITCH, this.map.getPitch() + steps * TILT_STEP)), duration: 250 })
  rotate = (steps: number) => this.map.easeTo({ bearing: this.map.getBearing() + steps * ROTATE_STEP, duration: 250 })
  zoom = (steps: number) => this.map.easeTo({ zoom: this.map.getZoom() + steps, duration: 250 })
  resetView = () => this.map.easeTo({ pitch: 0, bearing: 0, duration: 400 })

  // ---- Base map ----

  private setBaseLoaded(ok: boolean) {
    this.baseLoaded = ok
    this.onBaseMap(ok)
  }

  private style(): StyleSpecification {
    const satellite = useStore.getState().draft?.base === 'satellite'
    const spec = structuredClone(style) as unknown as StyleSpecification
    for (const layer of spec.layers) layer.layout = { ...layer.layout, visibility: this.visibility(layer.id, satellite) } as never
    return spec
  }

  /** Hidden layers load no tiles, so both base maps can live in one style. */
  private visibility = (id: string, satellite: boolean) => ((id === 'satellite') === satellite ? 'visible' : 'none')

  private showBase() {
    const satellite = useStore.getState().draft?.base === 'satellite'
    const apply = () => {
      for (const { id } of style.layers) {
        if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', this.visibility(id, satellite))
      }
    }
    if (this.map.getLayer('satellite')) apply()
    else this.map.once('styledata', apply)
  }

  // ---- Points ----

  /** The label under the pointer; the last one drawn is on top. */
  private labelAt(x: number, y: number): Point | null {
    for (let i = this.boxes.length - 1; i >= 0; i--) {
      const b = this.boxes[i]
      if (x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height) return b.point
    }
    return null
  }

  private overLabel(point: Point | null, x: number, y: number) {
    if (point === this.over.label) return
    this.over.label = point
    this.map.getCanvas().style.cursor = point ? 'pointer' : ''
    this.hover(x, y)
  }

  private hover(x: number, y: number) {
    if (!this.map.isMoving()) this.onHover({ point: this.over.label ?? this.over.shape, x, y })
  }

  select(point: Point | null) {
    if (this.selected === point) return
    this.selected = point
    this.refresh()
  }

  refresh() {
    this.updateLayers()
    this.map.triggerRepaint()
  }

  private updateLayers() {
    const { draft, points } = useStore.getState()
    if (!draft) return this.overlay.setProps({ layers: [] })
    const position = (p: Point): [number, number] => [p.lng, p.lat]
    const fill = (p: Point) => toRgb(draft.points[p.row]?.color ?? p.color)
    const flat = { depthCompare: 'always', depthWriteEnabled: false } as const
    const bars = draft.shape === 'bars'
    const apart = {
      extensions: SPREAD,
      getSpread: (p: Point) => spread(p, draft)
    }
    const spreadTrigger = bars ? draft.thickness : 'bubbles'
    if (this.sorted.points !== points) this.sorted = { points, bySize: [...points].sort((a, b) => b.size - a.size) }

    this.overlay.setProps({
      layers: [
        bars &&
          new ScatterplotLayer<Point>({
            id: 'shadows',
            data: points,
            getPosition: position,
            getRadius: 1,
            radiusUnits: 'pixels',
            radiusScale: draft.thickness * 0.95,
            getFillColor: [30, 30, 30, 60],
            ...apart,
            updateTriggers: { getSpread: spreadTrigger },
            parameters: flat
          }),
        this.selected &&
          new ScatterplotLayer<Point>({
            id: 'selected',
            data: [this.selected],
            getPosition: position,
            getRadius: bars ? draft.thickness * 1.4 : bubbleRadius(this.selected.size) + 4,
            radiusUnits: 'pixels',
            billboard: !bars,
            filled: false,
            stroked: true,
            getLineColor: [30, 41, 55],
            getLineWidth: 2,
            lineWidthUnits: 'pixels',
            ...apart,
            updateTriggers: { getSpread: spreadTrigger },
            parameters: flat
          }),
        bars &&
          new ColumnLayer<Point>({
            id: 'bars',
            data: points,
            diskResolution: 4,
            angle: 45,
            flatShading: true,
            radiusUnits: 'pixels',
            // thickness is the width of the bar; a 4-sided disk is a square inside the circle.
            radius: draft.thickness / Math.SQRT2,
            getPosition: position,
            getFillColor: fill,
            getElevation: (p) => barHeight(p.size) * latitudeFactor(p.lat),
            // Follows the zoom, so heights stay the same on screen just as thickness does.
            elevationScale: metresPerPixel(this.map.getZoom()),
            ...apart,
            updateTriggers: { getFillColor: draft.points, getSpread: spreadTrigger },
            pickable: true
          }),
        !bars &&
          new ScatterplotLayer<Point>({
            id: 'bubbles',
            // Large ones first, so small bubbles stay visible and clickable on top.
            data: this.sorted.bySize,
            getPosition: position,
            getRadius: (p) => bubbleRadius(p.size),
            radiusUnits: 'pixels',
            billboard: true,
            getFillColor: (p) => [...fill(p), 215] as [number, number, number, number],
            ...apart,
            updateTriggers: { getFillColor: draft.points, getSpread: spreadTrigger },
            parameters: flat,
            pickable: true
          })
      ]
    })
  }

  // ---- Labels ----

  private viewport() {
    const v = this.currentView()
    return new WebMercatorViewport({
      width: this.container.clientWidth,
      height: this.container.clientHeight,
      longitude: v.lng,
      latitude: v.lat,
      zoom: v.zoom,
      pitch: v.pitch,
      bearing: v.bearing
    })
  }

  /** Where the top of a point is now, in container pixels. */
  locate(point: Point) {
    const { draft } = useStore.getState()
    return draft && projectTop(this.viewport(), point, draft)
  }

  private scene() {
    const { draft, points } = useStore.getState()
    return draft && { viewport: this.viewport(), points, look: draft, showNames: draft.showNames, styles: draft.points }
  }

  private drawLabels() {
    const scene = this.scene()
    const { width, height } = { width: this.container.clientWidth, height: this.container.clientHeight }
    const ratio = devicePixelRatio
    // MapLibre also renders while tiles arrive; the labels only change with the camera or the points.
    const v = scene?.viewport
    const key = [scene?.points, scene?.styles, scene?.look.shape, scene?.look.thickness, scene?.showNames, width, height, ratio, v?.longitude, v?.latitude, v?.zoom, v?.pitch, v?.bearing]
    if (key.every((k, i) => k === this.labelsDrawn[i])) return
    this.labelsDrawn = key

    cancelAnimationFrame(this.labelFrame)
    if (this.labels.width !== width * ratio || this.labels.height !== height * ratio) {
      this.labels.width = width * ratio
      this.labels.height = height * ratio
      Object.assign(this.labels.style, { width: `${width}px`, height: `${height}px` })
    }
    const ctx = this.labels.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.labels.width, this.labels.height)
    this.boxes = []
    if (!scene) return
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    const painter = labelPainter(ctx, scene, this.boxes)
    const step = () => {
      if (!painter.next().done) this.labelFrame = requestAnimationFrame(step)
    }
    step()
  }

  // ---- Pictures ----

  /** Copies the base map and the points into one canvas. Both are read in the frame that drew them. */
  private grab(): Promise<HTMLCanvasElement> {
    return new Promise((resolve) => {
      this.map.once('render', () => {
        const base = this.map.getCanvas()
        const deck = (this.overlay as unknown as { _deck: { redraw(reason: string): void } })._deck
        deck.redraw('export')
        const out = document.createElement('canvas')
        out.width = base.width
        out.height = base.height
        const ctx = out.getContext('2d')!
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, out.width, out.height)
        ctx.drawImage(base, 0, 0)
        ctx.drawImage(this.overlay.getCanvas()!, 0, 0, out.width, out.height)
        resolve(out)
      })
      this.map.triggerRepaint()
    })
  }

  private idle(timeout: number) {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => done(false), timeout)
      const done = (ok: boolean) => {
        clearTimeout(timer)
        this.map.off('idle', onIdle)
        resolve(ok)
      }
      const onIdle = () => done(true)
      this.map.on('idle', onIdle)
      this.map.triggerRepaint()
    })
  }

  /** Small picture for the map pane. */
  async preview(): Promise<string> {
    const full = await this.grab()
    const out = document.createElement('canvas')
    out.width = 150
    out.height = 114
    const scale = Math.max(out.width / full.width, out.height / full.height)
    const w = full.width * scale
    const h = full.height * scale
    const ctx = out.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(full, (out.width - w) / 2, (out.height - h) / 2, w, h)
    return out.toDataURL('image/jpeg', 0.8)
  }

  /**
   * The view exactly as on screen, drawn again at twice the screen resolution, labels included.
   * Returns the scale so the caller can add its own furniture in CSS pixels.
   */
  async capture(): Promise<{ canvas: HTMLCanvasElement; scale: number; complete: boolean }> {
    if (this.exporting) throw new Error('Export already running')
    this.exporting = true
    const normal = this.map.getPixelRatio()
    const { clientWidth, clientHeight } = this.container
    // 8192 is a texture size every supported graphics chip can draw.
    const scale = Math.min(devicePixelRatio * 2, 8192 / Math.max(clientWidth, clientHeight))
    try {
      this.select(null)
      this.silently(() => this.map.setPixelRatio(scale))
      this.overlay.setProps({ useDevicePixels: scale })
      // MapLibre also goes idle when tiles have failed.
      const complete = (await this.idle(20_000)) && this.baseLoaded
      const canvas = await this.grab()
      const ctx = canvas.getContext('2d')!
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      const scene = this.scene()
      if (scene) for (const _ of labelPainter(ctx, scene));
      return { canvas, scale, complete }
    } finally {
      this.silently(() => this.map.setPixelRatio(normal))
      this.overlay.setProps({ useDevicePixels: true })
      this.exporting = false
    }
  }
}
