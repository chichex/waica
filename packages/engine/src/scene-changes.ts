// The changes of scene by name of a Game (ADR 0011): the catalog, the one queued for the next frame and, for a 3D scene
// asked for compiled, the wait until it can be shown (ADR 0089).
import { MAX_CHAINED_HOPS } from './fixed-step.js'
import { nextTask } from './frame-passes.js'
import type { SceneCatalog } from './game-options.js'
import type { Game } from './game.js'
import { reportRejection } from './report-rejection.js'
import { loadScene, registryEntry } from './scene.js'

/** What only the Game can tell or do for a change of scene: it drives its own frames. */
export interface SceneChangeHost {
  /** Whether a frame is under way: a change asked for then waits for the next one. */
  readonly isMidFrame: () => boolean
  /** Compiles and draws the live scene aside from the canvas, until `isLive` is false. */
  readonly compileAhead: (isLive: () => boolean) => Promise<void>
}

/** Whoever waits for a change of scene: told once, of one of the three. */
interface Waiter {
  readonly loaded: () => void
  readonly failed: (error: unknown) => void
  /** It was queued, and something else came first. */
  readonly dropped: () => void
}

interface QueuedChange {
  readonly apply: () => void
  readonly dropped: (() => void) | undefined
}

/** Ends the wait for a scene: true, it can be drawn; false, something else came first. */
type Release = (shown: boolean) => void

export class SceneChanges {
  /** Host-registered scenes by name. Session-scoped. */
  catalog: SceneCatalog | null = null
  /** The live scene's name (its catalog key), or null with no scene loaded. */
  name: string | null = null
  /** The change asked for mid-frame, applied at the next frame's start. */
  private queued: QueuedChange | null = null
  /** Ends the wait for the live scene; null while none waits to be shown. */
  private release: Release | null = null
  /** How many changes were applied: one applied while another loads, from an `onReady`, wins over it. */
  private applied = 0
  private disposed = false

  constructor(
    private readonly game: Game,
    private readonly host: SceneChangeHost,
  ) {}

  /** Whether the live scene waits to be shown: it is neither drawn nor simulated. */
  get waiting(): boolean {
    return this.release !== null
  }

  /** `game.loadSceneByName`. */
  load(name: string): boolean {
    return this.change(name)
  }

  /** `game.loadSceneCompiled`. */
  loadCompiled(name: string): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false)
    return new Promise((resolve, reject) => {
      const took = this.change(name, {
        loaded: () => this.hold(resolve),
        failed: (error) => reject(error instanceof Error ? error : new Error(String(error), { cause: error })),
        dropped: () => resolve(false),
      })
      if (!took) resolve(false)
    })
  }

  /**
   * Applies what was queued, and what that queued in turn: a load from the incoming scene's `onReady` queues again, and a
   * frame with no step never reaches the per-step flush. Capped like the state machine's chained transitions, so a
   * cycle of scenes cannot hang the frame.
   */
  flush(): void {
    for (let hops = 0; hops < MAX_CHAINED_HOPS && this.queued; hops += 1) {
      const { apply } = this.queued
      this.queued = null
      apply()
    }
  }

  /** The live scene goes: its wait ends, and what was queued would bring a scene back. */
  leave(): void {
    this.end(false)
    this.drop()
  }

  dispose(): void {
    this.disposed = true
    this.leave()
  }

  private change(name: string, waiter?: Waiter): boolean {
    const catalog = this.catalog
    const json = catalog ? registryEntry(catalog.scenes, name) : undefined
    if (!catalog || !json) {
      console.warn(`[waica] unknown scene: "${name}"`)
      return false
    }
    const apply = (): void => {
      const turn = ++this.applied
      try {
        loadScene(this.game, json, catalog.registry)
      } catch (error: unknown) {
        if (!waiter) throw error
        waiter.failed(error)
        return
      }
      // Another change, `unloadScene()` or `dispose()` came from an `onReady` while this one loaded, and won.
      if (waiter && (turn !== this.applied || this.disposed || this.game.registry === null)) {
        waiter.dropped()
        return
      }
      this.name = name
      // Held before the event: whoever hears it finds the scene already waiting, and may change it again.
      waiter?.loaded()
      this.announce(name, waiter)
    }
    return this.applyOrQueue(name, { apply, dropped: waiter?.dropped })
  }

  /** A listener that throws is reported to who changed the scene, but not to who waits for it: the scene still shows. */
  private announce(name: string, waiter: Waiter | undefined): void {
    try {
      this.game.events.emit('sceneLoaded', name)
    } catch (error: unknown) {
      if (!waiter) throw error
      console.error('[waica] a sceneLoaded listener failed', error)
    }
  }

  private applyOrQueue(name: string, change: QueuedChange): boolean {
    if (!this.host.isMidFrame()) {
      // Authoritative: dropping the queue is the point. A swap a transition enqueued earlier would otherwise flush on the
      // next frame and silently undo this load, reporting success for a scene the caller never got.
      this.drop()
      change.apply()
      return true
    }
    if (this.queued) {
      // Two transitions resolving in the same collision dispatch: the one the simulation reached first wins, and the
      // loser is told. Last-write-wins would drop the player in the other door's destination with no signal.
      console.warn(`[waica] a scene swap is already queued this frame; ignoring "${name}"`)
      return false
    }
    this.queued = change
    return true
  }

  private drop(): void {
    const { queued } = this
    this.queued = null
    queued?.dropped?.()
  }

  /** Only a 3D scene waits: a 2D one can be drawn at once. */
  private hold(release: Release): void {
    if (this.game.space !== '3d') {
      release(true)
      return
    }
    this.release = release
    reportRejection(this.prepare(release), 'compiling the scene ahead')
  }

  /** Never rejects, and always ends the wait it was given, unless something else already did. */
  private async prepare(release: Release): Promise<void> {
    const isLive = (): boolean => this.release === release
    try {
      await this.game.ready()
      await this.game.assets.ready()
      // In a task of its own: a large level takes as long to build again as it took to build (ADR 0070).
      if (await nextTask(isLive)) this.game.physics.orderBodies()
      if (await nextTask(isLive)) await this.host.compileAhead(isLive)
    } catch (error: unknown) {
      if (isLive()) console.warn('[waica] could not compile the scene ahead; it shows as it is', error)
    } finally {
      // A task for the browser to deliver the input it still holds of the wait, which `end` drops.
      if (await nextTask(isLive)) this.end(true)
    }
  }

  private end(shown: boolean): void {
    const { release } = this
    if (!release) return
    this.release = null
    this.dropInput()
    release(shown)
  }

  /**
   * Drops what the player did while the scene could not be seen, whatever ended the wait, taking it as a step does:
   * what is still held stays held, and not as just pressed.
   */
  private dropInput(): void {
    const { input, pointer } = this.game
    // A finger that is down goes on looking, and gives no click as it lifts.
    pointer.cancelTap()
    pointer.takePending()
    input.pollGamepad()
    pointer.applyTouchLook(input)
    input.pollMouse()
    input.endFrame()
  }
}
