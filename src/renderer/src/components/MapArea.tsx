import { useEffect, useRef, useState } from 'react'
import { type ExportFormat, FILTER_FIELDS } from '../../../shared/types'
import { MapController } from '../map/controller'
import { CREDITS } from '../map/credits'
import { exportMap } from '../map/export'
import { formatNumber } from '../scale'
import {
  clearAllTicks,
  importExcel,
  isDirty,
  linkMap,
  saveCurrent,
  setBase,
  setName,
  setShape,
  setShowNames,
  setSizeBy,
  setThickness,
  showSummary,
  useStore
} from '../store'
import { HoverCard } from './HoverCard'
import { Icon } from './Icon'
import { Legend } from './Legend'
import { NameInput } from './MapPane'

export function MapArea() {
  const container = useRef<HTMLDivElement>(null)
  const [controller, setController] = useState<MapController | null>(null)
  const [baseOk, setBaseOk] = useState(true)
  const ready = useStore((s) => s.ready)
  const open = useStore((s) => !!s.draft)
  const busy = useStore((s) => s.busy)

  useEffect(() => {
    const c = new MapController(container.current!)
    c.onBaseMap = setBaseOk
    setController(c)
    linkMap({ preview: () => c.preview(), size: () => [container.current!.clientWidth, container.current!.clientHeight] })
    const offline = () => setBaseOk(false)
    window.addEventListener('offline', offline)
    const off = window.geoview.onMenuCommand((command) => {
      if (useStore.getState().dialog) return
      if (command === 'reset-view') c.resetView()
      else if (command.startsWith('export-')) void exportMap(c, command.slice(7) as ExportFormat)
    })
    return () => {
      off()
      window.removeEventListener('offline', offline)
      linkMap(null)
      c.destroy()
    }
  }, [])

  return (
    <main className="map-area">
      {open && controller ? (
        <MapHeader controller={controller} />
      ) : (
        // Empty bars keep the map the same size before and after the first import.
        <>
          <div className="map-header" />
          <div className="filter-line" />
        </>
      )}
      <div className="map-frame">
        <div className="map" ref={container} />
        {open && (
          <>
            <Toolbar />
            <Legend />
            {controller && <ViewControls controller={controller} />}
            {controller && <HoverCard controller={controller} />}
            <Hint />
          </>
        )}
        {!baseOk && <div className="offline">The base map could not load. Check your internet connection. Your points still work.</div>}
        <Credits />
        {ready && !open && !busy && (
          <div className="welcome">
            <h1>Put your locations on the map</h1>
            <p>Import an Excel file (.xlsx) to start your first map.</p>
            <button className="primary" onClick={() => void importExcel()}>
              <Icon name="download" /> Import Excel…
            </button>
          </div>
        )}
        {busy && <div className="busy">{busy}</div>}
      </div>
      {open ? <StatusBar /> : <footer className="status" />}
    </main>
  )
}

function MapHeader({ controller }: { controller: MapController }) {
  const name = useStore((s) => s.draft!.name)
  const ticks = useStore((s) => s.draft!.ticks)
  const dirty = useStore(isDirty)
  const [editing, setEditing] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  useEffect(() => {
    if (!exportOpen) return
    const close = () => setExportOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [exportOpen])
  return (
    <>
      <div className="map-header">
        {editing ? (
          <NameInput
            name={name}
            onDone={(n) => {
              setEditing(false)
              if (n && n.trim() !== name) setName(n)
            }}
          />
        ) : (
          <>
            <h1 title={name}>{name}</h1>
            <button className="icon" title="Rename map" aria-label="Rename map" onClick={() => setEditing(true)}>
              <Icon name="pencil" size={14} />
            </button>
          </>
        )}
        {dirty && <span className="unsaved">Unsaved changes</span>}
        <div className="spacer" />
        <div className="export" onMouseDown={(e) => e.stopPropagation()}>
          <button onClick={() => setExportOpen((o) => !o)} aria-haspopup="menu" aria-expanded={exportOpen}>
            <Icon name="download" /> Export <Icon name="chevron" size={14} />
          </button>
          {exportOpen && (
            <div className="context-menu" role="menu">
              {(['png', 'jpeg', 'pdf'] as const).map((f) => (
                <button key={f} role="menuitem" onClick={() => {
                    setExportOpen(false)
                    void exportMap(controller, f)
                  }}
                >
                  {f.toUpperCase()}
                </button>
              ))}
            </div>
          )}
        </div>
        <button className="primary" onClick={() => void saveCurrent()}>
          Save map
        </button>
      </div>
      <div className="filter-line">
        <span>
          Filters:{' '}
          {FILTER_FIELDS.map((f, i) => (
            <span key={f}>
              {i > 0 && <i> · </i>}
              {f} <strong>{formatNumber(ticks[f].size)}</strong>
            </span>
          ))}
        </span>
        <button className="link" onClick={clearAllTicks}>
          Clear all filters
        </button>
      </div>
    </>
  )
}

function Switch<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="switch" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  )
}

function Toolbar() {
  const { base, shape, sizeBy, thickness, showNames } = useStore((s) => s.draft!)
  const columns = useStore((s) => s.dataset!.sizeColumns)
  return (
    <div className="toolbar">
      <Switch label="Base map" value={base} options={[['map', 'Map'], ['satellite', 'Satellite']]} onChange={setBase} />
      <Switch label="Draw points as" value={shape} options={[['bars', 'Bars'], ['bubbles', 'Bubbles']]} onChange={setShape} />
      <label className="tool">
        Size by
        <select value={sizeBy} onChange={(e) => setSizeBy(e.target.value)}>
          {columns.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="tool" title={shape === 'bars' ? undefined : 'Thickness applies to bars'}>
        Thickness
        <input type="range" min={3} max={40} value={thickness} disabled={shape !== 'bars'} onChange={(e) => setThickness(Number(e.target.value))} />
      </label>
      <div className="tool names">
        Names
        <div className="switch" role="group" aria-label="Names">
          <button aria-pressed={showNames} onClick={() => setShowNames(true)}>
            Show all
          </button>
          <button aria-pressed={!showNames} onClick={() => setShowNames(false)}>
            Hide all
          </button>
        </div>
      </div>
    </div>
  )
}

function ViewControls({ controller }: { controller: MapController }) {
  const needle = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const update = () => {
      if (needle.current) needle.current.style.transform = `rotate(${-controller.map.getBearing()}deg)`
    }
    update()
    controller.map.on('rotate', update)
    return () => void controller.map.off('rotate', update)
  }, [controller])
  const button = (label: string, icon: Parameters<typeof Icon>[0]['name'], action: () => unknown) => (
    <button key={label} className={icon} title={label} aria-label={label} onClick={action}>
      <Icon name={icon} />
    </button>
  )
  return (
    <div className="view-controls">
      <div className="compass" title="The red needle points north">
        <svg ref={needle} viewBox="0 0 24 24" width="30" height="30" role="img" aria-label="Compass">
          <path d="M12 2l3.5 10h-7z" fill="#d9362b" />
          <path d="M12 22l3.5-10h-7z" fill="#94a3b8" />
        </svg>
      </div>
      <div className="pad">
        {button('Tilt towards the horizon', 'up', () => controller.tilt(1))}
        {button('Rotate left', 'left', () => controller.rotate(-1))}
        <span>3D</span>
        {button('Rotate right', 'right', () => controller.rotate(1))}
        {button('Tilt towards flat', 'down', () => controller.tilt(-1))}
      </div>
      <button className="reset" onClick={controller.resetView}>
        <Icon name="reset" size={14} /> Reset view
      </button>
      <div className="zoom">
        {button('Zoom in', 'plus', () => controller.zoom(1))}
        {button('Zoom out', 'minus', () => controller.zoom(-1))}
      </div>
    </div>
  )
}

function Hint() {
  const ticked = useStore((s) => FILTER_FIELDS.some((f) => s.draft!.ticks[f].size))
  const empty = useStore((s) => !s.points.length)
  if (!empty) return null
  return <div className="hint">{ticked ? 'No points match all the ticked filters.' : 'Tick names, localities, states or countries on the right to show points.'}</div>
}

function Credits() {
  const base = useStore((s) => s.draft?.base ?? 'map')
  return (
    <div className="credits">
      {CREDITS[base].map((c, i) => (
        <span key={c.url}>
          {i > 0 && ' · '}
          <button onClick={() => window.geoview.openLink(c.url)}>{c.text}</button>
        </span>
      ))}
    </div>
  )
}

function StatusBar() {
  const count = useStore((s) => s.points.length)
  const meta = useStore((s) => s.dataset!.meta)
  const { pitch, bearing } = useStore((s) => s.draft!.view)
  return (
    <footer className="status">
      <span>
        Showing <strong>{formatNumber(count)}</strong> {count === 1 ? 'point' : 'points'}
      </span>
      <button className="plain" onClick={() => void showSummary(meta)} title="Show import summary">
        Imported <strong>{formatNumber(meta.rowCount)}</strong> rows · <strong>{formatNumber(meta.skippedCount)}</strong> skipped
      </button>
      <div className="spacer" />
      <span>
        Tilt {Math.round(pitch)}° · Rotation {Math.round(bearing)}°
      </span>
    </footer>
  )
}
