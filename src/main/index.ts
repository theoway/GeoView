import { app, BrowserWindow, dialog, ipcMain, type Menu, net, protocol, shell } from 'electron'
import { mkdtempSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import os from 'node:os'
import { basename, join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ExportFormat, ImportResult, MapRecord } from '../shared/types'
import type { WorkerMessage } from './import.worker'
import createImportWorker from './import.worker?nodeWorker'
import { log, readLog } from './log'
import { buildMenu } from './menu'
import * as storage from './storage'
import { startUpdates } from './updates'

const DEV_URL = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
const RENDERER_DIR = join(import.meta.dirname, '../renderer')

/** Only the base map may touch the network; this makes the browser enforce it. */
const TILE_HOSTS = 'https://tiles.openfreemap.org https://mt0.google.com https://mt1.google.com https://mt2.google.com https://mt3.google.com'
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  `img-src 'self' data: blob: ${TILE_HOSTS}`,
  `connect-src 'self' data: blob: ${TILE_HOSTS}`
].join('; ')

const LINKS = new Set(['https://www.openstreetmap.org/copyright', 'https://openmaptiles.org/', 'https://openfreemap.org/', 'https://www.google.com/maps'])

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

let win: BrowserWindow | null = null
let menu: Menu
let closing = false
let importing = false
let exportPath: string | null = null

function createWindow() {
  closing = false
  win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1180,
    minHeight: 720,
    show: false,
    backgroundColor: '#f5f7fa',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? false : { color: '#1e2937', symbolColor: '#e5e7eb', height: 34 },
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true }
  })
  menu = buildMenu(win, () => void saveDiagnostics())
  win.once('ready-to-show', () => win?.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('render-process-gone', (_e, d) => {
    log('error', `Renderer gone: ${d.reason}`)
    closing = true // Nothing is left to ask about unsaved changes.
  })
  win.on('close', (e) => {
    if (closing) return
    e.preventDefault()
    win?.webContents.send('close-request')
  })
  win.on('closed', () => (win = null))
  void win.loadURL(DEV_URL ?? 'app://geoview/index.html')
}

function runImport(path: string): Promise<ImportResult> {
  const fileName = basename(path)
  const started = Date.now()
  return new Promise((resolve) => {
    let finished = false
    const worker = createImportWorker({ workerData: { path, datasetsDir: storage.datasetsDir() } })
    const fail = (message: string, detail?: string) => {
      if (finished) return
      finished = true
      log('error', `Import failed: ${detail ?? message}`)
      resolve({ status: 'error', message })
    }
    worker.on('message', (m: WorkerMessage) => {
      if (m.type === 'progress') win?.webContents.send('import-progress', { fileName, phase: m.phase, fraction: m.fraction })
      else if (m.type === 'error') fail(m.message, m.detail)
      else {
        finished = true
        log('info', `Imported ${m.meta.rowCount} rows, skipped ${m.meta.skippedCount}, in ${Date.now() - started} ms (already imported: ${m.alreadyImported})`)
        resolve({ status: 'done', meta: m.meta, alreadyImported: m.alreadyImported })
      }
    })
    worker.on('error', (e) => fail('The import stopped unexpectedly. The file may be too large for this PC.', String(e)))
    worker.on('exit', () => fail('The import stopped unexpectedly.'))
  })
}

async function saveDiagnostics() {
  if (!win) return
  const { filePath } = await dialog.showSaveDialog(win, { defaultPath: 'GeoView diagnostics.txt', filters: [{ name: 'Text', extensions: ['txt'] }] })
  if (!filePath) return
  const info = {
    created: new Date().toISOString(),
    app: app.getVersion(),
    versions: { electron: process.versions.electron, chrome: process.versions.chrome },
    system: { platform: process.platform, release: os.release(), arch: process.arch, cpu: os.cpus()[0]?.model, cores: os.cpus().length, memoryGB: Math.round(os.totalmem() / 2 ** 30) },
    gpu: await app.getGPUInfo('basic').catch(String),
    gpuFeatures: app.getGPUFeatureStatus(),
    storage: await storage.storageSummary()
  }
  try {
    await writeFile(filePath, `${JSON.stringify(info, null, 2)}\n\n--- log ---\n${readLog()}`)
  } catch (e) {
    dialog.showErrorBox('GeoView', `The diagnostic file could not be saved.\n\n${e}`)
  }
}

function registerIpc() {
  ipcMain.handle('import-excel', async (): Promise<ImportResult> => {
    if (!win || importing) return { status: 'cancelled' }
    importing = true
    try {
      const { filePaths } = await dialog.showOpenDialog(win, { title: 'Import Excel', properties: ['openFile'], filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }] })
      return filePaths[0] ? await runImport(filePaths[0]) : { status: 'cancelled' }
    } finally {
      importing = false
    }
  })
  ipcMain.handle('load-dataset', (_e, id: string) => storage.loadDataset(id))
  ipcMain.handle('load-skipped', (_e, id: string) => storage.loadSkipped(id))
  ipcMain.handle('list-maps', async () => ({ maps: await storage.listMaps(), lastMapId: await storage.getLastMapId() }))
  ipcMain.handle('save-map', (_e, map: MapRecord) => storage.saveMap(map))
  ipcMain.handle('delete-map', (_e, id: string) => storage.deleteMap(id))
  ipcMain.handle('set-last-map', (_e, id: string | null) => storage.setLastMapId(id))
  ipcMain.handle('choose-export-path', async (_e, name: string, format: ExportFormat) => {
    if (!win) return false
    const extension = format === 'jpeg' ? 'jpg' : format
    const { filePath } = await dialog.showSaveDialog(win, {
      title: 'Export map',
      defaultPath: `${name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')}.${extension}`,
      filters: [{ name: format.toUpperCase(), extensions: format === 'jpeg' ? ['jpg', 'jpeg'] : [extension] }]
    })
    exportPath = filePath || null
    return exportPath !== null
  })
  ipcMain.handle('write-export', async (_e, bytes: ArrayBuffer) => {
    const path = exportPath
    exportPath = null
    if (!path) return 'No file was chosen.'
    try {
      await writeFile(path, Buffer.from(bytes))
      return null
    } catch (e) {
      log('error', `Export failed: ${e}`)
      return 'The file could not be saved. If it is open in another program, close it and try again.'
    }
  })
  ipcMain.on('popup-menu', (_e, id: string, x: number, y: number) => {
    if (win) menu.getMenuItemById(id)?.submenu?.popup({ window: win, x: Math.round(x), y: Math.round(y) })
  })
  ipcMain.on('confirm-close', () => {
    closing = true
    win?.close()
  })
  ipcMain.on('open-link', (_e, url: string) => {
    if (LINKS.has(url)) void shell.openExternal(url)
  })
  ipcMain.on('log-error', (_e, message: string) => log('error', `Renderer: ${String(message).slice(0, 4000)}`))
}

if (process.argv.includes('--self-check')) {
  // The installer asks a new version whether it starts, before it removes the old one.
  app.setPath('userData', mkdtempSync(join(app.getPath('temp'), 'geoview-check-')))
  void app.whenReady().then(() => app.exit(0))
} else if (!app.requestSingleInstanceLock()) app.quit()
else {
  process.on('uncaughtException', (e) => log('error', `Uncaught: ${e.stack}`))
  process.on('unhandledRejection', (e) => log('error', `Unhandled: ${e instanceof Error ? e.stack : e}`))
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  void app.whenReady().then(async () => {
    protocol.handle('app', async (request) => {
      const file = normalize(join(RENDERER_DIR, decodeURIComponent(new URL(request.url).pathname)))
      if (!file.startsWith(RENDERER_DIR + sep)) return new Response('Not found', { status: 404 })
      const response = await net.fetch(pathToFileURL(file).href)
      const headers = new Headers(response.headers)
      headers.set('Content-Security-Policy', CSP)
      return new Response(response.body, { status: response.status, headers })
    })
    log('info', `GeoView ${app.getVersion()} starting on ${process.platform} ${os.release()}`)
    await storage.initStorage()
    registerIpc()
    createWindow()
    void startUpdates((version) => win?.webContents.send('update-ready', version))
  })
}
