// The game's saves in the shell's main process (issue #300, ADR 0037): one
// file per Save Slot, `<slot>.json`, in the app's user-data folder. Slot
// names and texts arrive from the page, so they are checked here as well as
// in the engine. Staged beside main.js: node: builtins only.
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** The engine's Save Slot rule (isSaveSlot): lowercase, so two slots never share a file on a case-insensitive disk. */
const SLOT = /^[a-z0-9][a-z0-9_-]{0,63}$/
/** Device names Windows reserves whatever the extension: `nul.json` there is the NUL device, never a file. */
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/
const EXTENSION = '.json'

const isSlot = (slot: unknown): slot is string => typeof slot === 'string' && SLOT.test(slot) && !WINDOWS_DEVICE.test(slot)

/**
 * The largest save the shell writes. It bounds one write, not the folder:
 * slots have no count limit, and the only page that reaches the bridge is the
 * game's own (app://game/).
 */
export const MAX_SAVE_BYTES = 8 * 1024 * 1024

/** What the IPC handlers call; every argument is unchecked page data. */
export interface SaveFolder {
  /** The folder the files live in. */
  readonly dir: string
  read(slot: unknown): Promise<string | null>
  write(slot: unknown, text: unknown): Promise<void>
  remove(slot: unknown): Promise<void>
  slots(): Promise<string[]>
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

function slotFile(dir: string, slot: unknown): string {
  if (!isSlot(slot)) throw new Error(`"${String(slot)}" is not a save slot`)
  return path.join(dir, `${slot}${EXTENSION}`)
}

/** Writes beside the file, then renames over it: a crash mid-write leaves the previous save whole. */
async function replaceFile(file: string, text: string): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, text, 'utf8')
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

/** The save folder at `dir`, created on the first write. */
export function saveFolder(dir: string): SaveFolder {
  return {
    dir,
    read: async (slot) => {
      try {
        return await readFile(slotFile(dir, slot), 'utf8')
      } catch (error) {
        if (isMissing(error)) return null
        throw error
      }
    },
    write: async (slot, text) => {
      const file = slotFile(dir, slot)
      if (typeof text !== 'string') throw new Error('a save is text')
      const bytes = Buffer.byteLength(text, 'utf8')
      if (bytes > MAX_SAVE_BYTES) throw new Error(`a save may hold up to ${MAX_SAVE_BYTES} bytes; this one holds ${bytes}`)
      await mkdir(dir, { recursive: true })
      await replaceFile(file, text)
    },
    remove: async (slot) => {
      await rm(slotFile(dir, slot), { force: true })
    },
    slots: async () => {
      let names: string[]
      try {
        names = await readdir(dir)
      } catch (error) {
        if (isMissing(error)) return []
        throw error
      }
      return names.filter((name) => name.endsWith(EXTENSION)).map((name) => name.slice(0, -EXTENSION.length)).filter(isSlot)
    },
  }
}
