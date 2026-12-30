import { useEffect } from 'react'
import { Boundary } from './components/Boundary'
import { Dialogs } from './components/Dialogs'
import { FilterPane } from './components/FilterPane'
import { MapPane } from './components/MapPane'
import { MapArea } from './components/MapArea'
import { TitleBar } from './components/TitleBar'
import { importExcel, newMap, saveCurrent, setBase, useStore } from './store'

export function App() {
  const toast = useStore((s) => s.toast)
  useEffect(
    () =>
      window.geoview.onMenuCommand((c) => {
        if (useStore.getState().dialog) return
        if (c === 'new-map') void newMap()
        else if (c === 'import') void importExcel()
        else if (c === 'save') void saveCurrent()
        else if (c === 'view-map') setBase('map')
        else if (c === 'view-satellite') setBase('satellite')
      }),
    []
  )
  return (
    <div className="app">
      <TitleBar />
      <Boundary>
        <div className="body">
          <MapPane />
          <MapArea />
          <FilterPane />
        </div>
      </Boundary>
      <Boundary>
        <Dialogs />
      </Boundary>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
