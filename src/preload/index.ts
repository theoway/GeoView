import { contextBridge, ipcRenderer } from 'electron'
import type { GeoViewApi } from '../shared/types'

const listen = <A extends unknown[]>(channel: string, cb: (...args: A) => void) => {
  const handler = (_e: unknown, ...args: unknown[]) => cb(...(args as A))
  ipcRenderer.on(channel, handler)
  return () => void ipcRenderer.off(channel, handler)
}

const api: GeoViewApi = {
  platform: process.platform,
  importExcel: () => ipcRenderer.invoke('import-excel'),
  onImportProgress: (cb) => listen('import-progress', cb),
  loadDataset: (id) => ipcRenderer.invoke('load-dataset', id),
  loadSkipped: (id) => ipcRenderer.invoke('load-skipped', id),
  listMaps: () => ipcRenderer.invoke('list-maps'),
  saveMap: (map) => ipcRenderer.invoke('save-map', map),
  deleteMap: (id) => ipcRenderer.invoke('delete-map', id),
  setLastMap: (id) => ipcRenderer.invoke('set-last-map', id),
  chooseExportPath: (name, format) => ipcRenderer.invoke('choose-export-path', name, format),
  writeExport: (bytes) => ipcRenderer.invoke('write-export', bytes),
  popupMenu: (id, x, y) => ipcRenderer.send('popup-menu', id, x, y),
  onMenuCommand: (cb) => listen('menu-command', cb),
  onUpdateReady: (cb) => listen('update-ready', cb),
  onCloseRequest: (cb) => listen('close-request', cb),
  confirmClose: () => ipcRenderer.send('confirm-close'),
  openLink: (url) => ipcRenderer.send('open-link', url),
  logError: (message) => ipcRenderer.send('log-error', message)
}

contextBridge.exposeInMainWorld('geoview', api)
