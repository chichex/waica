import type { Game } from '../game.js'
import { defaultSaveBackend, type SaveBackend } from './save-backend.js'
import { isSaveSlot, parseSave, SAVE_FORMAT, type SaveFile, type SaveMigration, type SaveValue } from './save-file.js'
import { captureEntities, restoreEntities } from './saved-entities.js'

/** How a Game saves (ADR 0034); every field is optional. */
export interface SaveOptions {
  /**
   * Where saves are kept. Absent: memory in a Run Session, the desktop
   * shell's save folder in an exported app, `localStorage` on the web.
   */
  backend?: SaveBackend
  /**
   * Keeps this game's saves apart from other games' on the same web origin
   * (itch.io serves every HTML game from one). Default `'default'`; a new
   * Project's main.ts passes its name.
   */
  namespace?: string
  /** The game's save version, a whole number from 1: bump it when an update changes what a save holds. Default 1. */
  version?: number
  /**
   * Upgrades an older save one version at a time: `migrations[n]` takes a
   * version-n save to n + 1. A missing step leaves the save as it was.
   */
  migrations?: Readonly<Record<number, SaveMigration>>
}

/** The slot `autosave()`, and `save()` or `load()` without a slot, use. */
export const AUTOSAVE_SLOT = 'auto'

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * Save and load (ADR 0034), session-scoped like the stats. A Save holds the
 * live scene's name, every stat, `data` and the state of each component that
 * keeps some (`saveState`/`restoreState`); a Save Slot holds one Save. No
 * method rejects: a failure warns and answers `false` or `null`.
 */
export class Saves {
  /**
   * Game-defined progress a stat cannot hold (a list of opened doors, a quest
   * log), as JSON. Saved with everything else; a load replaces it.
   */
  data: Record<string, SaveValue> = {}
  /** The save version this build writes and reads up to. */
  readonly version: number
  private readonly backend: SaveBackend
  private readonly migrations: Readonly<Record<number, SaveMigration>>
  /** Every backend operation, one at a time and in call order: a load after a save reads what it wrote. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly game: Game,
    options: SaveOptions = {},
  ) {
    const { version = 1 } = options
    if (!Number.isInteger(version) || version < 1) throw new RangeError(`saves: version must be a whole number from 1; got ${String(version)}`)
    this.version = version
    this.migrations = options.migrations ?? {}
    this.backend = options.backend ?? defaultSaveBackend(options.namespace ?? 'default')
  }

  /** The Game as a Save, now: synchronous, so it is exactly the state of the Simulation Step it is called in. */
  capture(): SaveFile {
    return {
      waicaSave: SAVE_FORMAT,
      version: this.version,
      savedAt: new Date().toISOString(),
      scene: this.game.sceneName,
      stats: Object.fromEntries(this.game.stats.entries()),
      data: structuredClone(this.data),
      entities: captureEntities(this.game.entities),
    }
  }

  /**
   * Puts a Save back: loads its scene fresh (as `loadSceneByName`, so during
   * a Simulation Step the swap waits for the next frame), then sets the
   * stats (declared values first, then the saved ones), replaces `data` and
   * hands each saved component its state. False, changing nothing, when the
   * Game does not know the scene.
   */
  apply(save: SaveFile): boolean {
    const restore = (): void => {
      this.game.stats.reset()
      for (const [name, value] of Object.entries(save.stats)) this.game.stats.set(name, value)
      this.data = structuredClone(save.data)
      restoreEntities(this.game.entities, save.entities)
      // A restored component may have moved what an orbit camera follows: frame it again.
      this.game.placeSceneCamera()
    }
    if (save.scene === null) {
      restore()
      return true
    }
    return this.game.loadSceneByName(save.scene, restore)
  }

  /** Captures the Game and writes it to `slot`. Resolves whether the write succeeded. */
  save(slot: string = AUTOSAVE_SLOT): Promise<boolean> {
    if (!this.validSlot(slot)) return Promise.resolve(false)
    let text: string
    try {
      text = JSON.stringify(this.capture())
    } catch (error) {
      // `data` holding something JSON cannot (a function, a cycle) is the game's bug: report it, keep running.
      console.warn(`[waica] saves: could not save to "${slot}": ${messageOf(error)}`)
      return Promise.resolve(false)
    }
    return this.enqueue(`save to "${slot}"`, false, async () => {
      await this.backend.write(slot, text)
      return true
    })
  }

  /** Saves to the autosave slot without waiting: a failed write is a console warning. */
  autosave(): void {
    // save() never rejects: its failures are already a warning and a false.
    this.save(AUTOSAVE_SLOT).catch(() => {})
  }

  /**
   * Reads `slot` and applies it. False when the slot is empty or its save
   * cannot be used (not a save, a newer version, an unknown scene).
   */
  async load(slot: string = AUTOSAVE_SLOT): Promise<boolean> {
    const save = await this.read(slot)
    return save !== null && this.apply(save)
  }

  /** The Save in `slot`, migrated to this build's version, without applying it; null when there is none it can use. */
  read(slot: string = AUTOSAVE_SLOT): Promise<SaveFile | null> {
    if (!this.validSlot(slot)) return Promise.resolve(null)
    return this.enqueue(`read "${slot}"`, null, async () => {
      const text = await this.backend.read(slot)
      if (text === null) return null
      const parsed = parseSave(text, { version: this.version, migrations: this.migrations })
      if (parsed.ok) return parsed.save
      console.warn(`[waica] saves: the save in "${slot}" cannot be loaded: ${parsed.reason}`)
      return null
    })
  }

  /** The slots that hold a save, sorted. */
  slots(): Promise<string[]> {
    return this.enqueue('list the slots', [], async () => (await this.backend.slots()).filter(isSaveSlot).sort())
  }

  /** Empties `slot`. Resolves whether it could. */
  delete(slot: string): Promise<boolean> {
    if (!this.validSlot(slot)) return Promise.resolve(false)
    return this.enqueue(`delete "${slot}"`, false, async () => {
      await this.backend.remove(slot)
      return true
    })
  }

  /** Takes `unknown`: a game written in JavaScript can pass anything. */
  private validSlot(slot: unknown): boolean {
    if (isSaveSlot(slot)) return true
    console.warn(`[waica] saves: "${String(slot)}" is not a save slot (1 to 64 lowercase letters, digits, - and _)`)
    return false
  }

  /** Runs `operation` after every earlier one settled; a rejection becomes a warning and `fallback`. */
  private enqueue<T>(what: string, fallback: T, operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation).catch((error: unknown) => {
      console.warn(`[waica] saves: could not ${what}: ${messageOf(error)}`)
      return fallback
    })
    this.queue = result
    return result
  }
}
