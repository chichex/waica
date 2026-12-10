import { isDesktopBridge } from '../platform/desktop-platform-backend.js'
import { activeRuntimeBridgeHook } from '../runtime-bridge.js'
import { isSaveSlot } from './save-file.js'

/**
 * Where a Game's saves are kept (ADR 0037): one text per Save Slot. The
 * engine hands it only valid slot names and calls it one operation at a time,
 * in order. Every method may reject; `game.saves` turns a rejection into a
 * warning and a `false` or `null` answer.
 */
export interface SaveBackend {
  /** The slot's text, or null when the slot is empty. */
  read(slot: string): Promise<string | null>
  /** Replaces the slot's text, whole: a reader never sees half of it. */
  write(slot: string, text: string): Promise<void>
  /** Empties the slot; an empty slot stays empty. */
  remove(slot: string): Promise<void>
  /** Every slot that holds a save, in any order. */
  slots(): Promise<string[]>
}

/** Saves that last as long as this object: a project's own tests, the editor's Play, a Run Session. */
export class MemorySaveBackend implements SaveBackend {
  private readonly texts = new Map<string, string>()

  read(slot: string): Promise<string | null> {
    return Promise.resolve(this.texts.get(slot) ?? null)
  }

  write(slot: string, text: string): Promise<void> {
    this.texts.set(slot, text)
    return Promise.resolve()
  }

  remove(slot: string): Promise<void> {
    this.texts.delete(slot)
    return Promise.resolve()
  }

  slots(): Promise<string[]> {
    return Promise.resolve([...this.texts.keys()])
  }
}

/** A synchronous Storage call as a promise: a throw (a full quota, storage disabled mid-session) becomes a rejection. */
function settle<T>(call: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(call())
  })
}

/**
 * Saves in the browser's Web Storage (`localStorage` on the web), one key per
 * slot under `waica-save:<namespace>:`, so games that share an origin (every
 * HTML game on itch.io does) keep their saves apart.
 */
export class WebStorageSaveBackend implements SaveBackend {
  private readonly prefix: string

  constructor(
    private readonly storage: Storage,
    namespace: string,
  ) {
    this.prefix = `waica-save:${namespace}:`
  }

  read(slot: string): Promise<string | null> {
    return settle(() => this.storage.getItem(this.prefix + slot))
  }

  write(slot: string, text: string): Promise<void> {
    return settle(() => this.storage.setItem(this.prefix + slot, text))
  }

  remove(slot: string): Promise<void> {
    return settle(() => this.storage.removeItem(this.prefix + slot))
  }

  slots(): Promise<string[]> {
    return settle(() => {
      const found: string[] = []
      for (let index = 0; index < this.storage.length; index += 1) {
        const key = this.storage.key(index)
        if (key?.startsWith(this.prefix)) found.push(key.slice(this.prefix.length))
      }
      return found
    })
  }
}

/**
 * The desktop shell's save folder, reached over the preload bridge (ADR
 * 0037). What the bridge answers is page-reachable data, so only a string (or
 * null) counts as a read and only valid slot names as slots.
 */
export class DesktopSaveBackend implements SaveBackend {
  constructor(private readonly shell: SaveBackend) {}

  async read(slot: string): Promise<string | null> {
    const text: unknown = await this.shell.read(slot)
    return typeof text === 'string' ? text : null
  }

  async write(slot: string, text: string): Promise<void> {
    await this.shell.write(slot, text)
  }

  async remove(slot: string): Promise<void> {
    await this.shell.remove(slot)
  }

  async slots(): Promise<string[]> {
    const slots: unknown = await this.shell.slots()
    return Array.isArray(slots) ? slots.filter(isSaveSlot) : []
  }
}

/** `localStorage`, or null where the page cannot reach it (storage disabled, a sandboxed iframe, no DOM). */
function webStorage(): Storage | null {
  try {
    // Reading it throws a SecurityError where the browser blocks storage.
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/**
 * The host's saves (ADR 0037): memory in a Run Session, so every page it
 * loads starts with none; the desktop shell's save folder when the shell's
 * bridge offers one; `localStorage` under `namespace` on the web; memory,
 * with a warning, where the browser refuses storage.
 */
export function defaultSaveBackend(namespace: string): SaveBackend {
  if (activeRuntimeBridgeHook()) return new MemorySaveBackend()
  const bridge: unknown = Reflect.get(globalThis, 'waicaDesktop')
  if (isDesktopBridge(bridge) && bridge.saves) return new DesktopSaveBackend(bridge.saves)
  const storage = webStorage()
  if (storage) return new WebStorageSaveBackend(storage, namespace)
  console.warn('[waica] the browser offers no storage: saves last only until the page closes')
  return new MemorySaveBackend()
}
