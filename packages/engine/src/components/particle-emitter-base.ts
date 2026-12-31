import { Component, type ParamSpec } from '../component.js'
import type { ParticleBatchBase, ParticleBatchBaseOptions } from '../particle-batch-base.js'
import type { ParticleSpawn } from '../particle-pool.js'
import { spriteBatchesOf } from '../sprite-batches.js'

export type ParticleSpace = 'world' | 'local'
export type ParticleOverflow = 'recycle-oldest' | 'drop-new'
export type ParticleDestroyMode = 'clear' | 'drain'
export type ParticleBlend = 'normal' | 'additive'

/** The params every emitter declares alike before its vectors, whose axes depend on the scene space. */
export const EMISSION_PARAMS = {
  rate: { label: 'Rate', min: 0 },
  emitting: { label: 'Emitting' },
  lifetime: { label: 'Lifetime', min: 0 },
} satisfies Record<string, ParamSpec>

/** The params every emitter declares alike after its vectors. */
export const PARTICLE_PARAMS = {
  space: { label: 'Space', options: ['world', 'local'] },
  seed: { label: 'Seed', step: 1 },
  capacity: { label: 'Capacity', min: 1, step: 1 },
  overflow: { label: 'Overflow', options: ['recycle-oldest', 'drop-new'] },
  destroyMode: { label: 'On destroy', options: ['clear', 'drain'] },
  width: { label: 'Width', min: 0 },
  height: { label: 'Height', min: 0 },
  startScale: { label: 'Start scale', min: 0 },
  endScale: { label: 'End scale', min: 0 },
  startColor: { label: 'Start color', kind: 'color' },
  endColor: { label: 'End color', kind: 'color' },
  startAlpha: { label: 'Start alpha', min: 0, max: 1 },
  endAlpha: { label: 'End alpha', min: 0, max: 1 },
  texture: { label: 'Texture', kind: 'texture' },
} satisfies Record<string, ParamSpec>

/** What the 2D and the 3D emitter are alike in: their fields, how they emit and how they end. Each brings its batch. */
export abstract class ParticleEmitterBase<Batch extends ParticleBatchBase> extends Component {
  rate = 0
  emitting = true
  lifetime = 1
  abstract positionSpread: number[]
  abstract velocity: number[]
  abstract velocitySpread: number[]
  abstract gravity: number[]
  space: ParticleSpace = 'world'
  private _seed = 1
  get seed(): number {
    return this._seed
  }
  set seed(value: number) {
    const next = Number.isFinite(value) ? Math.trunc(value) >>> 0 : 1
    if (next === this._seed) return
    this._seed = next
    this._batch?.setSeed(next)
  }
  private _capacity = 256
  get capacity(): number {
    return this._capacity
  }
  set capacity(value: number) {
    const next = Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 256
    if (next === this._capacity) return
    this._capacity = next
    this._batch?.resize(next)
  }
  overflow: ParticleOverflow = 'recycle-oldest'
  destroyMode: ParticleDestroyMode = 'clear'
  width = 1
  height = 1
  startScale = 1
  endScale = 1
  startColor = 0xffffff
  endColor = 0xffffff
  startAlpha = 1
  endAlpha = 0
  private _texture = ''
  get texture(): string {
    return this._texture
  }
  set texture(value: string) {
    const next = typeof value === 'string' ? value : ''
    if (next === this._texture) return
    this._texture = next
    this.showTexture()
  }
  private _blend: ParticleBlend = 'normal'
  get blend(): ParticleBlend {
    return this._blend
  }
  set blend(value: ParticleBlend) {
    const next = value === 'additive' ? 'additive' : 'normal'
    if (next === this._blend) return
    this._blend = next
    this._batch?.setBlend(next)
  }

  protected _batch?: Batch
  /** The Game Time of the last Simulation Step that moved the particles. */
  private _movedAt = 0
  private _emissionRemainder = 0
  private _destroyed = false

  get active(): number {
    return this._batch?.active ?? 0
  }

  override onUpdate(dt: number): void {
    if (this._destroyed) return
    this.advanceParticles(dt)
    this._movedAt = this.game.time.now
    if (!this.emitting) return
    const rate = Number.isFinite(this.rate) ? Math.max(0, this.rate) : 0
    if (rate === 0) return
    this._emissionRemainder += rate * dt
    const count = Math.floor(this._emissionRemainder)
    if (count === 0) return
    this._emissionRemainder -= count
    this.emit(count)
  }

  /** Emits a burst immediately and returns how many particles from it remain active. */
  emit(value: number): number {
    if (this._destroyed || !this._batch) return 0
    return this._batch.emit(value, this.overflow, this.spawnConfig())
  }

  override inspectState(): { active: number; capacity: number; emitting: boolean } {
    return { active: this.active, capacity: this.capacity, emitting: this.emitting }
  }

  override onDestroy(): void {
    this._destroyed = true
    const batch = this._batch
    this._batch = undefined
    if (!batch) return
    if (this.destroyMode === 'drain' && batch.active > 0) this.drain(batch)
    else batch.dispose()
  }

  /** @internal Shows the particles `behind` seconds before the last Simulation Step, around where the entity is drawn: a frame between two steps. */
  abstract syncDrawn(behind: number): void

  /** Whether the particles moved in the last Simulation Step: a frame between two steps draws those that did not where they stand. */
  protected get movedInLastStep(): boolean {
    return this._movedAt === this.game.time.now
  }

  /** Moves the live particles one Simulation Step on. */
  protected abstract advanceParticles(dt: number): void

  /** Hands a batch that still has particles over to the scene, once the entity is gone. */
  protected abstract drain(batch: Batch): void

  /** What the batch of either space is built with. */
  protected batchOptions(): ParticleBatchBaseOptions {
    return { capacity: this.capacity, seed: this.seed, blend: this.blend, batches: spriteBatchesOf(this.game) }
  }

  /** Starts emitting into `batch`, drawn in the scene. */
  protected mount(batch: Batch): void {
    this._batch = batch
    this.showTexture()
    this.game.scene.add(batch.mesh)
    this._emissionRemainder = 0
    this._destroyed = false
  }

  /** Puts the authored texture on the particles, filtered like a default Sprite's. */
  protected showTexture(): void {
    this._batch?.setTexture(this.texture, false)
  }

  /** What the particles emitted now start with. */
  protected spawnConfig(): ParticleSpawn {
    return {
      origin: this.entity.position.toArray(),
      positionSpread: this.positionSpread,
      velocity: this.velocity,
      velocitySpread: this.velocitySpread,
      gravity: this.gravity,
      space: this.space,
      lifetime: this.lifetime,
      width: this.width,
      height: this.height,
      startScale: this.startScale,
      endScale: this.endScale,
      startColor: this.startColor,
      endColor: this.endColor,
      startAlpha: this.startAlpha,
      endAlpha: this.endAlpha,
    }
  }
}
