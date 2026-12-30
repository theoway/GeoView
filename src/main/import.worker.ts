import { parentPort, workerData } from 'node:worker_threads'
import type { DatasetMeta } from '../shared/types'
import { importFile } from './importer'
import { ImportError } from './xlsx'

export type WorkerMessage =
  | { type: 'progress'; phase: string; fraction: number }
  | { type: 'done'; meta: DatasetMeta; alreadyImported: boolean }
  | { type: 'error'; message: string; detail?: string }

const { path, datasetsDir } = workerData as { path: string; datasetsDir: string }
const post = (m: WorkerMessage) => parentPort!.postMessage(m)

let last = 0
importFile(path, datasetsDir, (phase, fraction) => {
  const now = Date.now()
  if (now - last < 100 && fraction < 1) return
  last = now
  post({ type: 'progress', phase, fraction })
}).then(
  (r) => post({ type: 'done', ...r }),
  (e: NodeJS.ErrnoException) => {
    if (e instanceof ImportError) return post({ type: 'error', message: e.message })
    const locked = e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES'
    post({
      type: 'error',
      message: locked
        ? 'The file could not be opened. Close it in Excel and try again.'
        : 'The file could not be read. It may be damaged; open it in Excel, save it again as .xlsx and retry.',
      detail: e.stack
    })
  }
)
