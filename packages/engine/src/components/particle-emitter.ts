import type { ComponentSpace, ParamSpec } from '../component.js'
import { ParticleBatch, type ParticleRenderContext } from '../particle-batch.js'
import type { YSortBatchParticipant, YSortEntry } from '../render-sort.js'
import { sceneDrainsOf } from '../scene-drains.js'
import { setEmissive } from '../render-layers.js'
import { EMISSION_PARAMS, PARTICLE_PARAMS, ParticleEmitterBase } from './particle-emitter-base.js'

export type ParticleVector = [number, number]

/** A fixed-capacity source of short-lived, batched 2D particles. */
export class ParticleEmitter extends ParticleEmitterBase<ParticleBatch> implements YSortBatchParticipant {
  static override componentName = 'ParticleEmitter'
  static override space: ComponentSpace = '2d'
  static override displayName = 'Particle Emitter'
  static override params = {
    ...EMISSION_PARAMS,
    positionSpread: { label: 'Position spread', kind: 'vector2' },
    velocity: { label: 'Velocity', kind: 'vector2' },
    velocitySpread: { label: 'Velocity spread', kind: 'vector2' },
    gravity: { label: 'Gravity', kind: 'vector2' },
    ...PARTICLE_PARAMS,
    pixelArt: { label: 'Pixel art' },
    blend: { label: 'Blend', options: ['normal', 'additive'] },
    layer: { label: 'Layer', step: 1 },
    emissive: { label: 'Emissive' },
  } satisfies Record<string, ParamSpec>

  override positionSpread: ParticleVector = [0, 0]
  override velocity: ParticleVector = [0, 0]
  override velocitySpread: ParticleVector = [0, 0]
  override gravity: ParticleVector = [0, 0]
  private _pixelArt = false
  get pixelArt(): boolean {
    return this._pixelArt
  }
  set pixelArt(value: boolean) {
    const next = value === true
    if (next === this._pixelArt) return
    this._pixelArt = next
    this.showTexture()
  }
  private _layer = 0
  get layer(): number {
    return this._layer
  }
  set layer(value: number) {
    const next = Number.isFinite(value) ? value : 0
    if (next === this._layer) return
    this._layer = next
    this._batch?.setLayer(next)
    this._batch?.sync(this.renderContext())
  }

  // Emissive (issue #78 CA-10): never darkened by the light-map.
  private _emissive = false
  get emissive(): boolean {
    return this._emissive
  }
  set emissive(value: boolean) {
    this._emissive = value === true
    if (this._batch) setEmissive(this._batch.mesh, this._emissive)
  }

  private _unsubscribeRenderSync?: () => void
  /** The Game Time of the last Simulation Step that moved the particles. */
  private _movedAt = 0

  override onReady(): void {
    const batch = new ParticleBatch({ ...this.batchOptions(), layer: this.layer })
    setEmissive(batch.mesh, this._emissive)
    this.mount(batch)
    batch.sync(this.renderContext())
    this._unsubscribeRenderSync = this.game.onUpdate(() => this._batch?.sync(this.renderContext()))
  }

  override emit(value: number): number {
    const accepted = super.emit(value)
    this._batch?.sync(this.renderContext())
    return accepted
  }

  /** @internal Shows the particles `behind` seconds before the last Simulation Step, around where the entity is drawn: a frame between two steps. */
  syncDrawn(behind: number): void {
    this._batch?.sync({ ...this.renderContext(), behind })
  }

  ySortEntries(): readonly YSortEntry[] {
    return this._batch?.ySortEntries() ?? []
  }

  setSortZ(z: number): void {
    this._batch?.setSortZ(z)
  }

  setSortZs(values: readonly number[]): void {
    this._batch?.setSortZs(values)
  }

  override onDestroy(): void {
    this._unsubscribeRenderSync?.()
    this._unsubscribeRenderSync = undefined
    super.onDestroy()
  }

  protected override advanceParticles(dt: number): void {
    this._batch?.advance(dt, this.renderContext())
    this._movedAt = this.game.time.now
  }

  protected override drain(batch: ParticleBatch): void {
    batch.detach(this.renderContext())
    sceneDrainsOf(this.game).add(batch, this._movedAt === this.game.time.now)
  }

  protected override showTexture(): void {
    this._batch?.setTexture(this.texture, this.pixelArt)
  }

  private renderContext(): ParticleRenderContext {
    return {
      owner: [this.entity.position.x, this.entity.position.y],
      projection: this.game.projection,
    }
  }
}
