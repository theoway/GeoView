import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { log } from './log'

/** A version that could not be installed this many times is left alone; the next version is tried again. */
const MAX_TRIES = 3
/** Room for the download, the unpacked new version, and the old version kept until the new one works. */
const FREE_BYTES = 2 * 1024 ** 3

interface Tries {
  version: string
  count: number
}
const triesFile = () => join(app.getPath('userData'), 'update.json')

function readTries(version: string): number {
  try {
    const tries = JSON.parse(readFileSync(triesFile(), 'utf8')) as Tries
    return tries.version === version ? tries.count : 0
  } catch {
    return 0
  }
}

/**
 * Looks for a new version, downloads it in the background, and installs it when the app closes.
 *
 * Updates must never get in the way: every failure ends up in the log and nowhere else, and the
 * installed version keeps working. The installer does the rest: it keeps the old version until the
 * new one has started, and puts it back if that fails (build/installer.nsh).
 */
export async function startUpdates(onReady: (version: string) => void) {
  // Only builds made for release know where to look.
  if (!app.isPackaged || process.platform !== 'win32' || !existsSync(join(process.resourcesPath, 'app-update.yml'))) return
  try {
    const { default: updater } = await import('electron-updater')
    const updates = new updater.NsisUpdater()
    // First line only: network errors come with pages of headers.
    const write = (level: 'info' | 'error') => (m: unknown) => log(level, `Update: ${String(m).split('\n')[0]}`)
    updates.logger = { info: write('info'), warn: write('info'), error: write('error') }
    updates.on('error', () => {}) // Already logged. Without a listener it would count as a crash.
    updates.autoDownload = false
    updates.autoInstallOnAppQuit = true
    updates.disableWebInstaller = true

    const found = await updates.checkForUpdates()
    if (!found?.isUpdateAvailable) return
    const { version } = found.updateInfo
    if (readTries(version) >= MAX_TRIES) return log('error', `Update: ${version} failed to install ${MAX_TRIES} times, staying on ${app.getVersion()}`)
    const disk = await statfs(app.getPath('userData'))
    if (disk.bavail * disk.bsize < FREE_BYTES) return log('error', `Update: not enough free disk space for ${version}`)

    await updates.downloadUpdate()
    log('info', `Update: ${version} is ready and will be installed when the app closes`)
    // Counted before installing. If the install works, this version never looks at the count again.
    app.on('quit', () => {
      try {
        writeFileSync(triesFile(), JSON.stringify({ version, count: readTries(version) + 1 } satisfies Tries))
      } catch (e) {
        log('error', `Update: ${e}`)
      }
    })
    onReady(version)
  } catch (e) {
    log('error', `Update: ${String(e).split('\n')[0]}`)
  }
}
