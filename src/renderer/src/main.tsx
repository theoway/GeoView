import '@fontsource-variable/inter'
import 'maplibre-gl/dist/maplibre-gl.css'
import './styles.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { start } from './store'

window.addEventListener('error', (e) => window.geoview.logError(e.error?.stack ?? e.message))
window.addEventListener('unhandledrejection', (e) => window.geoview.logError(e.reason?.stack ?? String(e.reason)))

createRoot(document.getElementById('root')!).render(<App />)
void start()
