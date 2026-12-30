import { app } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatasetMeta, DatasetPayload, MapRecord, SkippedRow } from '../shared/types'
import { log } from './log'
import { renameWithRetry } from './rename'

/** Everything lives in the user's profile folder (userData), which app updates leave alone. */
export const datasetsDir = () => join(app.getPath('userData'), 'datasets')
const mapsDir = () => join(app.getPath('userData'), 'maps')
const settingsFile = () => join(app.getPath('userData'), 'settings.json')

const readJson = async <T>(path: string) => JSON.parse(await readFile(path, 'utf8')) as T

/** Write then rename, so a crash or power cut never leaves a half-written file. */
function writeJson(path: string, value: unknown): Promise<void> {
  const write = async () => {
    await writeFile(`${path}.tmp`, JSON.stringify(value))
    await renameWithRetry(`${path}.tmp`, path)
  }
  // One at a time: two quick saves of the same map would otherwise share a .tmp file.
  const result = lastWrite.then(write)
  lastWrite = result.catch(() => {})
  return result
}
let lastWrite: Promise<void> = Promise.resolve()

/** Ids come from the renderer and end up in paths. */
function checkId(id: string) {
  if (!/^[a-z0-9-]{8,64}$/.test(id)) throw new Error('Invalid id')
  return id
}

export async function initStorage() {
  await mkdir(datasetsDir(), { recursive: true })
  await mkdir(mapsDir(), { recursive: true })
  for (const name of await readdir(datasetsDir())) {
    if (name.startsWith('.tmp-')) await rm(join(datasetsDir(), name), { recursive: true, force: true })
  }
}

export async function listMaps(): Promise<MapRecord[]> {
  const maps: MapRecord[] = []
  for (const name of await readdir(mapsDir())) {
    if (!name.endsWith('.json')) continue
    try {
      maps.push(await readJson<MapRecord>(join(mapsDir(), name)))
    } catch (e) {
      log('error', `Could not read map ${name}: ${e}`)
    }
  }
  return maps.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

export const saveMap = (map: MapRecord) => writeJson(join(mapsDir(), `${checkId(map.id)}.json`), map)
export const deleteMap = (id: string) => rm(join(mapsDir(), `${checkId(id)}.json`), { force: true })

export async function getLastMapId(): Promise<string | null> {
  if (!existsSync(settingsFile())) return null
  return readJson<{ lastMapId: string | null }>(settingsFile()).then(
    (s) => s.lastMapId ?? null,
    () => null
  )
}
export const setLastMapId = (lastMapId: string | null) => writeJson(settingsFile(), { lastMapId })

export async function loadDataset(id: string): Promise<DatasetPayload> {
  const dir = join(datasetsDir(), checkId(id))
  const [meta, dictionaries, data] = await Promise.all([
    readJson<DatasetMeta>(join(dir, 'meta.json')),
    readJson<Record<string, string[]>>(join(dir, 'dictionaries.json')),
    readFile(join(dir, 'data.bin'))
  ])
  return { meta, dictionaries, data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer }
}

export const loadSkipped = (id: string) => readJson<SkippedRow[]>(join(datasetsDir(), checkId(id), 'skipped.json'))

/** Sizes and counts only: a diagnostic file must not carry the user's data. */
export async function storageSummary() {
  const datasets: unknown[] = []
  for (const id of await readdir(datasetsDir())) {
    try {
      const m = await readJson<DatasetMeta>(join(datasetsDir(), id, 'meta.json'))
      datasets.push({ id: id.slice(0, 12), rows: m.rowCount, skipped: m.skippedCount, columns: m.columns.length, importedAt: m.importedAt })
    } catch (e) {
      datasets.push({ id: id.slice(0, 12), error: String(e) })
    }
  }
  return { maps: (await listMaps()).length, datasets }
}
