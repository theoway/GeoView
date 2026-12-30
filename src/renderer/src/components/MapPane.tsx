import { useEffect, useState } from 'react'
import type { MapRecord } from '../../../shared/types'
import { formatNumber } from '../scale'
import { importExcel, isDirty, newMap, openMap, renameMap, useStore } from '../store'
import { Icon } from './Icon'

const savedOn = (iso: string) => {
  const d = new Date(iso)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return `Saved ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' })}`
}
const isBlank = (m: MapRecord) => Object.values(m.state.filters).every((f) => !f.length)

export function MapPane() {
  const maps = useStore((s) => s.maps)
  const currentId = useStore((s) => s.currentId)
  const dirty = useStore(isDirty)
  const meta = useStore((s) => s.dataset?.meta)
  const importing = useStore((s) => s.importing)
  const [menu, setMenu] = useState<{ map: MapRecord; x: number; y: number } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu])

  return (
    <aside className="map-pane">
      <button className="primary" onClick={() => void newMap()}>
        <Icon name="plus" /> New map
      </button>
      <button onClick={() => void importExcel()} disabled={!!importing}>
        <Icon name="download" /> Import Excel…
      </button>
      <h2>Saved maps</h2>
      <ul>
        {maps.map((m) => (
          <li key={m.id}>
            {renaming === m.id ? (
              <div className="map-item">
                <Preview map={m} />
                <NameInput
                  name={m.name}
                  onDone={(name) => {
                    setRenaming(null)
                    if (name) void renameMap(m.id, name)
                  }}
                />
              </div>
            ) : (
              <button
                className={`map-item ${m.id === currentId ? 'current' : ''}`}
                aria-current={m.id === currentId}
                onClick={() => void openMap(m.id)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenu({ map: m, x: e.clientX, y: Math.min(e.clientY, innerHeight - 90) })
                }}
              >
                <Preview map={m} />
                <span>
                  <strong>{m.name}</strong>
                  <small>
                    {m.id === currentId && dirty ? 'Edited just now' : savedOn(m.savedAt)}
                    {isBlank(m) && !(m.id === currentId && dirty) && ' · blank'}
                  </small>
                </span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {importing && (
        <div className="import-progress" role="status">
          <span>
            Importing <strong>{importing.fileName}</strong>
          </span>
          <progress value={importing.fraction} />
          <small>
            {importing.phase} · {Math.round(importing.fraction * 100)}%
          </small>
        </div>
      )}
      {meta && (
        <footer>
          Map data: <strong>{meta.fileName}</strong>
          <br />
          {formatNumber(meta.rowCount)} rows · first sheet
        </footer>
      )}
      {menu && (
        <div className="context-menu" style={{ left: menu.x, top: menu.y }} role="menu" onMouseDown={(e) => e.stopPropagation()}>
          <button
            role="menuitem"
            onClick={() => {
              setRenaming(menu.map.id)
              setMenu(null)
            }}
          >
            <Icon name="pencil" size={14} /> Rename
          </button>
          <button
            role="menuitem"
            className="danger"
            onClick={() => {
              useStore.setState({ dialog: { type: 'delete', map: menu.map } })
              setMenu(null)
            }}
          >
            <Icon name="trash" size={14} /> Delete…
          </button>
        </div>
      )}
    </aside>
  )
}

const Preview = ({ map }: { map: MapRecord }) => (map.preview ? <img src={map.preview} alt="" /> : <span className="no-preview" />)

/** Enter or clicking away keeps the name, Escape drops it. */
export function NameInput({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(name)
  return (
    <input
      className="name-input"
      value={value}
      autoFocus
      maxLength={120}
      aria-label="Map name"
      onFocus={(e) => e.target.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => onDone(value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') onDone(null)
      }}
    />
  )
}
