import type * as THREE from 'three/webgpu'
import { ParticleBatchBase, type ParticleBatchBaseOptions } from './particle-batch-base.js'
import { particleValueAt } from './particle-pool.js'
import { projectIsometric } from './projection.js'
import { refreshParticleSortBounds } from './particle-sort-bounds.js'
import type { YSortBatchParticipant, YSortEntry } from './render-sort.js'
import type { SceneDrain } from './scene-drains.js'

export interface ParticleRenderContext {
  owner: readonly [number, number]
  projection: 'isometric' | null
  /** Seconds before the last Simulation Step the particles are shown at; absent, that step exactly. */
  behind?: number
}

interface ParticleBatchOptions extends ParticleBatchBaseOptions {
  layer: number
}

interface SyncSlotOptions {
  positions: THREE.BufferAttribute
  colors: THREE.BufferAttribute
  slot: number
  context: ParticleRenderContext
}

/** The particles of a 2D emitter: upright quads in its layer band, each with a y-sort entry of its own. */
export class ParticleBatch extends ParticleBatchBase implements SceneDrain, YSortBatchParticipant {
  private _layer: number
  private drainProjection: 'isometric' | null = null

  constructor({ layer, ...options }: ParticleBatchOptions) {
    super(options, { axes: 2, depthWrite: true })
    this._layer = Number.isFinite(layer) ? layer : 0
  }

  get layer(): number {
    return this._layer
  }

  setLayer(layer: number): void {
    this._layer = Number.isFinite(layer) ? layer : 0
  }

  detach(context: ParticleRenderContext): void {
    this.pool.detach({ x: context.owner[0], y: context.owner[1], z: 0 })
    this.drainProjection = context.projection
    this.sync({ owner: [0, 0], projection: this.drainProjection })
  }

  advanceDrain(dt: number): boolean {
    this.advance(dt, { owner: [0, 0], projection: this.drainProjection })
    return this.active > 0
  }

  syncDrawn(behind: number): void {
    this.sync({ owner: [0, 0], projection: this.drainProjection, behind })
  }

  advance(dt: number, context: ParticleRenderContext): void {
    this.pool.advance(dt)
    this.sync(context)
  }

  sync(context: ParticleRenderContext): void {
    const positions = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute
    const colors = this.mesh.geometry.getAttribute('color') as THREE.BufferAttribute
    for (let slot = 0; slot < this.active; slot += 1) {
      this.syncSlot({ positions, colors, slot, context })
    }
    refreshParticleSortBounds(this.mesh.geometry, this.active, this._layer * 0.01)
    positions.needsUpdate = true
    colors.needsUpdate = true
    this.sortIndices()
    this.showActive()
  }

  ySortEntries(): readonly YSortEntry[] {
    this.sortEntrySlots()
    const { entrySlots, renderY } = this.pool.arrays
    return Array.from({ length: this.active }, (_, rank) => {
      const slot = particleValueAt(entrySlots, rank)
      return { layer: this._layer, y: particleValueAt(renderY, slot) }
    })
  }

  setSortZ(z: number): void {
    const positions = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute
    for (let slot = 0; slot < this.active; slot += 1) this.writeSortZ(positions, slot, z)
    refreshParticleSortBounds(this.mesh.geometry, this.active, this._layer * 0.01)
    positions.needsUpdate = true
    this.sortIndices()
  }

  setSortZs(values: readonly number[]): void {
    const positions = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute
    for (let rank = 0; rank < this.active; rank += 1) {
      const slot = particleValueAt(this.pool.arrays.entrySlots, rank)
      const z = values[rank]
      if (z === undefined) throw new Error(`ParticleBatch has no y-sort value for rank ${rank}`)
      this.writeSortZ(positions, slot, z)
    }
    refreshParticleSortBounds(this.mesh.geometry, this.active, this._layer * 0.01)
    positions.needsUpdate = true
    this.sortIndices()
  }

  private syncSlot({ positions, colors, slot, context }: SyncSlotOptions): void {
    const arrays = this.pool.arrays
    const local = arrays.local[slot] === 1
    // One emitted in the last step has not moved yet: it shows where it came out.
    const behind = particleValueAt(arrays.age, slot) > 0 ? context.behind ?? 0 : 0
    const logicalX = particleValueAt(arrays.x, slot) - particleValueAt(arrays.vx, slot) * behind + (local ? context.owner[0] : 0)
    const logicalY = particleValueAt(arrays.y, slot) - particleValueAt(arrays.vy, slot) * behind + (local ? context.owner[1] : 0)
    const center = context.projection === 'isometric' ? projectIsometric(logicalX, logicalY) : { x: logicalX, y: logicalY }
    const { progress, halfWidth, halfHeight } = this.lifeOf(slot)
    const vertex = slot * 4
    const z = this._layer * 0.01
    arrays.renderY[slot] = center.y
    arrays.sortZ[slot] = z
    positions.setXYZ(vertex, center.x - halfWidth, center.y - halfHeight, z)
    positions.setXYZ(vertex + 1, center.x + halfWidth, center.y - halfHeight, z)
    positions.setXYZ(vertex + 2, center.x + halfWidth, center.y + halfHeight, z)
    positions.setXYZ(vertex + 3, center.x - halfWidth, center.y + halfHeight, z)
    this.writeColor({ colors, vertex, slot, progress, arrays })
  }

  private writeSortZ(positions: THREE.BufferAttribute, slot: number, z: number): void {
    this.pool.arrays.sortZ[slot] = z
    const vertex = slot * 4
    for (let corner = 0; corner < 4; corner += 1) positions.setZ(vertex + corner, z)
  }

  private sortEntrySlots(): void {
    const { entrySlots, ordinal } = this.pool.arrays
    for (let slot = 0; slot < this.active; slot += 1) entrySlots[slot] = slot
    for (let rank = 1; rank < this.active; rank += 1) {
      const candidate = particleValueAt(entrySlots, rank)
      let cursor = rank - 1
      while (cursor >= 0) {
        const previous = particleValueAt(entrySlots, cursor)
        if (particleValueAt(ordinal, candidate) >= particleValueAt(ordinal, previous)) break
        entrySlots[cursor + 1] = previous
        cursor -= 1
      }
      entrySlots[cursor + 1] = candidate
    }
  }
}
