import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BLACK, POINT_PALETTE, TEXT_PALETTE } from '../colors'
import type { MapController } from '../map/controller'
import type { Point } from '../points'
import { formatNumber } from '../scale'
import { setPointStyle, useStore } from '../store'
import { Icon } from './Icon'

/** Time to cross the gap between a point and its card. */
const CLOSE_DELAY = 350

interface Open {
  point: Point
  /** Where the pointer was, relative to the top of the point, so the card follows the map. */
  dx: number
  dy: number
}

export function HoverCard({ controller }: { controller: MapController }) {
  const [open, setOpen] = useState<Open | null>(null)
  const pinned = useRef(false)
  /** deck.gl reports leaving a point a frame late, possibly after the pointer has reached the card. */
  const inside = useRef(false)
  const timer = useRef(0)
  const card = useRef<HTMLDivElement>(null)
  const points = useStore((s) => s.points)

  const close = useCallback(() => {
    pinned.current = inside.current = false
    setOpen(null)
  }, [])
  const closeSoon = () => {
    clearTimeout(timer.current)
    if (!pinned.current && !inside.current) timer.current = window.setTimeout(close, CLOSE_DELAY)
  }

  useEffect(() => {
    const show = (point: Point, x: number, y: number) => {
      clearTimeout(timer.current)
      setOpen((current) => {
        if (current?.point === point) return current
        const top = controller.locate(point) ?? [x, y]
        return { point, dx: x - top[0], dy: y - top[1] }
      })
    }
    controller.onHover = ({ point, x, y }) => {
      if (pinned.current) return
      if (point) show(point, x, y)
      else closeSoon()
    }
    controller.onClick = ({ point, x, y }) => {
      if (!point) return close()
      show(point, x, y)
      pinned.current = true
    }
    return () => {
      controller.onHover = controller.onClick = () => {}
      clearTimeout(timer.current)
    }
  }, [controller, close])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  // Filters or another map may have removed the point. The render below already leaves it out: its row
  // may not exist in the file that is open now.
  useEffect(() => setOpen((o) => o && (points.includes(o.point) ? o : null)), [points])
  useEffect(() => {
    if (!open) pinned.current = inside.current = false
    controller.select(open?.point ?? null)
  }, [controller, open])

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const el = card.current
      const at = controller.locate(open.point)
      if (!el) return
      el.style.visibility = at ? 'visible' : 'hidden'
      if (!at) return
      const { clientWidth: w, clientHeight: h } = el.parentElement!
      const [px, py] = [at[0] + open.dx, at[1] + open.dy]
      const right = px + 14 + el.offsetWidth <= w - 8
      const x = Math.max(8, right ? px + 14 : px - 14 - el.offsetWidth)
      const y = Math.max(8, Math.min(h - el.offsetHeight - 8, py + 10))
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
    }
    place()
    controller.onFrame = place
    const resize = new ResizeObserver(place)
    resize.observe(card.current!)
    return () => {
      controller.onFrame = () => {}
      resize.disconnect()
    }
  }, [controller, open])

  if (!open || !points.includes(open.point)) return null
  return (
    <div
      className="card"
      ref={card}
      onMouseEnter={() => {
        inside.current = true
        clearTimeout(timer.current)
      }}
      onMouseLeave={() => {
        inside.current = false
        closeSoon()
      }}
      // Using the card keeps it open, also while the system colour picker covers it.
      onMouseDown={() => (pinned.current = true)}
    >
      <CardBody key={open.point.row} point={open.point} />
    </div>
  )
}

function CardBody({ point }: { point: Point }) {
  const dataset = useStore((s) => s.dataset!)
  const style = useStore((s) => s.draft!.points[point.row]) ?? {}
  const showNames = useStore((s) => s.draft!.showNames)
  const bubbles = useStore((s) => s.draft!.shape === 'bubbles')
  const [picking, setPicking] = useState<'color' | 'textColor'>('color')

  const text = (field: 'State' | 'Country') => dataset.texts[field].dictionary[dataset.texts[field].codes[point.row]] || 'no value'
  const number = (column: string) => {
    const v = dataset.numbers.get(column)![point.row]
    return Number.isNaN(v) ? 'no value' : formatNumber(v)
  }
  const nameShown = style.showName ?? showNames
  const thing = bubbles ? 'Bubble' : 'Bar'
  const barColor = style.color ?? point.color
  const nameColor = style.textColor ?? BLACK
  const [value, fallback] = picking === 'color' ? [barColor, point.color] : [nameColor, BLACK]
  const pick = (hex: string) => setPointStyle(point.row, { [picking]: hex === fallback ? undefined : hex })

  return (
    <>
      <h2>{point.name}</h2>
      <dl>
        <dt>State</dt>
        <dd>{text('State')}</dd>
        <dt>Country</dt>
        <dd>{text('Country')}</dd>
        <dt>Elevation (ft)</dt>
        <dd>{number('Elevation (ft)')}</dd>
        <dt>Pop. Estimate</dt>
        <dd>{number('Pop. Estimate')}</dd>
        <dt>Latitude</dt>
        <dd>{point.lat.toFixed(5)}</dd>
        <dt>Longitude</dt>
        <dd>{point.lng.toFixed(5)}</dd>
      </dl>
      <div className="card-buttons">
        <button onClick={() => setPointStyle(point.row, { showName: !nameShown === showNames ? undefined : !nameShown })}>
          <Icon name="eye" size={14} /> {nameShown ? 'Hide name' : 'Show name'}
        </button>
        <button aria-pressed={!!style.bold} onClick={() => setPointStyle(point.row, { bold: style.bold ? undefined : true })}>
          <b>B</b> Bold
        </button>
        <button aria-pressed={picking === 'textColor'} onClick={() => setPicking('textColor')}>
          <i style={{ background: nameColor }} /> Name colour
        </button>
        <button aria-pressed={picking === 'color'} onClick={() => setPicking('color')}>
          <i style={{ background: barColor }} /> {thing} colour
        </button>
      </div>
      <h3>{picking === 'color' ? `${thing} colour` : 'Name colour'}</h3>
      <div className="swatches">
        {(picking === 'color' ? POINT_PALETTE : TEXT_PALETTE).map((c) => (
          <button key={c} style={{ background: c }} aria-label={c} aria-pressed={c === value} onClick={() => pick(c)} />
        ))}
      </div>
      <div className="more">
        <label className="link">
          More colours…
          <input type="color" value={value} onChange={(e) => pick(e.target.value)} />
        </label>
        <button className="link muted" onClick={() => pick(fallback)}>
          {picking === 'color' ? 'Reset colour' : 'Reset to black'}
        </button>
      </div>
    </>
  )
}
