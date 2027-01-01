import type { Game } from '../game.js'
import type { StatValue } from '../stats.js'
import { defaultSaveBackend, type SaveBackend } from './save-backend.js'
import { isSaveSlot, parseSave, SAVE_FORMAT, type SaveFile, type SaveMigration, type SaveValue } from './save-file.js'
import { captureEntities, restoreEntities } from './saved-entities.js'

/** How a Game saves (ADR 0037); every field is optional. */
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
 * Save and load (ADR 0037), session-scoped like the stats. A Save holds the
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
   * Puts a Save back. Its progress goes in first: every stat back to its
   * declared value, then the saved ones, and `data` replaced. Then its scene
   * loads fresh, as `loadSceneByName` (during a Simulation Step the swap
   * waits for the next frame), so each component's onReady sees the Save's
   * progress, as when a scene is entered during play; then each saved
   * component gets its state. A Save with no scene keeps the live one.
   * False, changing nothing, when the scene does not load (the Game does not
   * know it, or a swap already won this frame). A throw from a stat listener
   * or the scene load puts the previous progress back too and is rethrown
   * (the scene may have changed if loading it threw); `load()` turns it into
   * a warning and false.
   */
  apply(save: SaveFile): boolean {
    const before = { stats: Object.fromEntries(this.game.stats.entries()), data: this.data }
    let stopWaiting = (): void => {}
    let kept = false
    try {
      this.putProgress(save.stats, structuredClone(save.data))
      if (save.scene === null) {
        this.game.physics.world?.recoverRagdolls()
        this.restoreEntities(save)
        kept = true
        return kept
      }
      const scene = save.scene
      // The next scene the Game loads is this one, unless a load that drops the queued swap gets there first.
      stopWaiting = this.game.events.on('sceneLoaded', (name) => {
        stopWaiting()
        if (name === scene) this.restoreEntities(save)
      })
      kept = this.game.loadSceneByName(scene)
      return kept
    } finally {
      // Refused or thrown: nothing waits for the scene, and the previous progress is back (a throw goes on up).
      if (!kept) {
        stopWaiting()
        this.putProgressBack(before)
      }
    }
  }

  /** Captures the Game and writes it to `slot`. Resolves whether the write succeeded. */
  save(slot: string = AUTOSAVE_SLOT): Promise<boolean> {
    if (!this.validSlot(slot)) return Promise.resolve(false)
    const text = this.captureText(slot)
    if (text === null) return Promise.resolve(false)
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
   * cannot be used (not a save, a newer version, an unknown scene, or no
   * scene while none is live: taken with no scene loaded by name, it has
   * nothing to go onto at a boot), or putting it back threw (a warning says
   * why).
   */
  async load(slot: string = AUTOSAVE_SLOT): Promise<boolean> {
    const save = await this.read(slot)
    if (save === null) return false
    // The Game's registry is a live scene's (loadScene sets it, unloadScene clears it), named or not.
    if (save.scene === null && this.game.registry === null) {
      console.warn(`[waica] saves: the save in "${slot}" has no scene, and none is live to put it on`)
      return false
    }
    try {
      return this.apply(save)
    } catch (error) {
      // A stat listener or the scene load threw: the game's bug, reported, and the caller boots as without a Save.
      console.warn(`[waica] saves: could not load "${slot}": ${messageOf(error)}`)
      return false
    }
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

  /** Hands each saved component its state, once every entity of the scene is ready. */
  private restoreEntities(save: SaveFile): void {
    restoreEntities(this.game.entities, save.entities)
    // A component restores more than its own entity (a checkpoint sends the player to it): each one is drawn where it is now.
    for (const entity of this.game.entities) entity.markTeleport()
    // A restored component may have moved what an orbit camera follows: frame it again.
    this.game.placeSceneCamera()
  }

  /**
   * The session's progress: `data`, then the stats (declared values first,
   * then `stats`). Every value goes in even when a stat listener throws, since
   * a stat changes before its listeners hear it; the first throw is rethrown.
   */
  private putProgress(stats: Record<string, StatValue>, data: Record<string, SaveValue>): void {
    this.data = data
    const failures: unknown[] = []
    const change = (put: () => void): void => {
      try {
        put()
      } catch (error) {
        failures.push(error)
      }
    }
    change(() => this.game.stats.reset())
    for (const [name, value] of Object.entries(stats)) change(() => this.game.stats.set(name, value))
    if (failures.length > 0) throw failures[0]
  }

  /** The progress taken before a load that did not happen, back in place. */
  private putProgressBack(before: { stats: Record<string, StatValue>; data: Record<string, SaveValue> }): void {
    try {
      this.putProgress(before.stats, before.data)
    } catch {
      // The listener that broke the load, throwing again: every value is back all the same, and the first throw is the one reported.
    }
  }

  /** The Game as the text `save()` writes, or null (with a warning) when JSON cannot hold it or a load would refuse it. */
  private captureText(slot: string): string | null {
    let text: string
    try {
      text = JSON.stringify(this.capture())
    } catch (error) {
      // `data` holding something JSON cannot (a function, a cycle) is the game's bug: report it, keep running.
      console.warn(`[waica] saves: could not save to "${slot}": ${messageOf(error)}`)
      return null
    }
    // Read back as a load would: JSON writes a NaN or Infinity stat as null, and a Save no load takes must not replace the slot's.
    const readBack = parseSave(text, { version: this.version, migrations: {} })
    if (readBack.ok) return text
    console.warn(`[waica] saves: could not save to "${slot}": ${readBack.reason}`)
    return null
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
