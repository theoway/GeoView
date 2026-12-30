import { rename } from 'node:fs/promises'

const LOCKED = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** Windows antivirus and indexing hold new files open for a moment, which makes a rename fail; try again. */
export async function renameWithRetry(from: string, to: string, attempts = 8): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      return await rename(from, to)
    } catch (e) {
      if (i === attempts || !LOCKED.has((e as NodeJS.ErrnoException).code ?? '')) throw e
      await new Promise((resolve) => setTimeout(resolve, 50 * i))
    }
  }
}
