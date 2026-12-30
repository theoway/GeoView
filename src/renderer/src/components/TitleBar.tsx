const MENUS = [
  ['file', 'File'],
  ['view', 'View'],
  ['help', 'Help']
] as const

export function TitleBar() {
  return (
    <header className={`titlebar ${window.geoview.platform}`}>
      <span className="logo" />
      <span className="app-name">GeoView</span>
      {MENUS.map(([id, label]) => (
        <button
          key={id}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            window.geoview.popupMenu(id, r.left, r.bottom)
          }}
        >
          {label}
        </button>
      ))}
    </header>
  )
}
