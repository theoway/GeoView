import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import type { MenuCommand } from '../shared/types'

/** One menu for both the title bar (Windows) and the system menu bar (macOS, development only). */
export function buildMenu(win: BrowserWindow, saveDiagnostics: () => void) {
  const command = (label: string, id: MenuCommand, accelerator?: string): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: () => win.webContents.send('menu-command', id)
  })
  const mac = process.platform === 'darwin'
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    {
      id: 'file',
      label: 'File',
      submenu: [
        command('New map', 'new-map', 'CmdOrCtrl+N'),
        command('Import Excel…', 'import', 'CmdOrCtrl+O'),
        { type: 'separator' },
        command('Save map', 'save', 'CmdOrCtrl+S'),
        {
          label: 'Export',
          submenu: [command('PNG', 'export-png'), command('JPEG', 'export-jpeg'), command('PDF', 'export-pdf')]
        },
        { type: 'separator' },
        mac ? { role: 'close' } : { role: 'quit', label: 'Exit' }
      ]
    },
    ...(mac ? [{ role: 'editMenu' as const }] : []),
    {
      id: 'view',
      label: 'View',
      submenu: [
        command('Map', 'view-map'),
        command('Satellite', 'view-satellite'),
        { type: 'separator' },
        command('Reset view', 'reset-view'),
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }])
      ]
    },
    {
      id: 'help',
      label: 'Help',
      submenu: [
        { label: 'Save diagnostic file…', click: saveDiagnostics },
        { role: 'about', label: 'About GeoView' }
      ]
    }
  ]
  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)
  return menu
}
