import { app } from 'electron'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_BYTES = 1_000_000
const file = () => join(app.getPath('userData'), 'logs', 'main.log')

export function log(level: 'info' | 'error', message: string) {
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${message}\n`
  if (!app.isPackaged) process.stdout.write(line)
  try {
    mkdirSync(join(app.getPath('userData'), 'logs'), { recursive: true })
    if (existsSync(file()) && statSync(file()).size > MAX_BYTES) renameSync(file(), `${file()}.old`)
    appendFileSync(file(), line)
  } catch {
    // Logging must never take the app down.
  }
}

export const readLog = () => [`${file()}.old`, file()].map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : '')).join('')
