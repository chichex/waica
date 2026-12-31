import * as THREE from 'three/webgpu'
import type { ParticleBlend, ParticleOverflow } from './components/particle-emitter-base.js'
import { ParticlePool, particleValueAt, type ParticleSpawn } from './particle-pool.js'
import { TRANSPARENT_TEXEL_ALPHA } from './render-layers.js'
import { reportRejection } from './report-rejection.js'
import type { SpriteBatches, SpriteTextureHold } from './sprite-batches.js'

export interface ParticleBatchBaseOptions {
  capacity: number
  seed: number
  blend: ParticleBlend
  /** Where the particles get their texture, the one the Game's sprites of that image draw, and leave their material. */
  batches: SpriteBatches | undefined
}

/** What the scene space decides: the axes that are simulated, and whether a particle hides what is drawn after it. */
interface ParticleSpaceTraits {
  axes: 2 | 3
  depthWrite: boolean
}

/** How far through its life a particle is, from 0 to 1, and half of what it measures there. */
interface ParticleLife {
  progress: number
  halfWidth: number
  halfHeight: number
}

function createGeometry(capacity: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  const uvs = new Float32Array(capacity * 8)
  const indices = new Uint32Array(capacity * 6)
  for (let slot = 0; slot < capacity; slot += 1) {
    uvs.set([0, 0, 1, 0, 1, 1, 0, 1], slot * 8)
    const vertex = slot * 4
    indices.set([vertex, vertex + 1, vertex + 2, vertex, vertex + 2, vertex + 3], slot * 6)
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 12), 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(capacity * 16), 4))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.setDrawRange(0, 0)
  return geometry
}

function lerp(start: number, end: number, progress: number): number {
  return start + (end - start) * progress
}

function blendingOf(blend: ParticleBlend): THREE.Blending {
  return blend === 'additive' ? THREE.AdditiveBlending : THREE.NormalBlending
}

/**
 * Fixed Three resources around one dense CPU particle pool: one mesh of quads,
 * their material, texture, colors and draw order. Where each quad stands is
 * up to the batch of each scene space.
 */
export abstract class ParticleBatchBase {
  readonly material: THREE.MeshBasicMaterial
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>

  protected readonly pool: ParticlePool
  /** Of the particle being written: one object for all of them. */
  protected readonly life: ParticleLife = { progress: 0, halfWidth: 0, halfHeight: 0 }
  private readonly batches: SpriteBatches | undefined
  /** The shared texture on the material; none without a texture or once it failed. */
  private hold: SpriteTextureHold | undefined
  private disposed = false

  constructor({ capacity, seed, blend, batches }: ParticleBatchBaseOptions, { axes, depthWrite }: ParticleSpaceTraits) {
    this.pool = new ParticlePool(capacity, seed, axes)
    this.batches = batches
    this.material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      // alphaTest: see TRANSPARENT_TEXEL_ALPHA (an Emissive behind shows through transparent texels).
      transparent: true, alphaTest: TRANSPARENT_TEXEL_ALPHA, vertexColors: true,
      depthTest: true,
      depthWrite,
      blending: blendingOf(blend),
    })
    this.mesh = new THREE.Mesh(createGeometry(capacity), this.material)
    this.mesh.frustumCulled = false
  }

  get active(): number {
    return this.pool.active
  }

  setSeed(seed: number): void {
    this.pool.setSeed(seed)
  }

  setBlend(blend: ParticleBlend): void {
    this.material.blending = blendingOf(blend)
    this.material.needsUpdate = true
  }

  setTexture(uri: string, pixelArt: boolean): void {
    this.dropTexture()
    if (!uri || this.disposed) return
    const hold = this.batches?.hold({ texture: uri, pixelArt, shape: 'rectangle' })
    if (!hold) return
    this.hold = hold
    this.material.map = hold.texture
    if (!hold.settled) return
    // A failed image leaves the flat particles, unless another took its place meanwhile.
    reportRejection(hold.settled.then((outcome) => {
      if (outcome === 'failed' && this.hold === hold) this.dropTexture()
    }), 'particle texture settle')
  }

  resize(capacity: number): void {
    if (this.disposed || !this.pool.resize(capacity)) return
    const previous = this.mesh.geometry
    this.mesh.geometry = createGeometry(capacity)
    previous.dispose()
  }

  emit(value: number, overflow: ParticleOverflow, spawn: ParticleSpawn): number {
    if (this.disposed) return 0
    return this.pool.emit(value, overflow, spawn)
  }

  /** Drops every live particle, and draws none. */
  clear(): void {
    this.pool.clear()
    this.showActive()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.pool.clear()
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.dropTexture()
    this.batches?.retire(this.material)
  }

  /** Draws the live quads and no others. */
  protected showActive(): void {
    this.mesh.geometry.setDrawRange(0, this.active * 6)
    // WebGPURenderer issues a zero-count draw (WebGLRenderer skipped it):
    // an empty batch is not drawn at all.
    this.mesh.visible = this.active > 0
  }

  /** Reads into `life` the particle about to be written. */
  protected readLife(slot: number): void {
    const { arrays } = this.pool
    const progress = Math.min(1, Math.max(0,
      particleValueAt(arrays.age, slot) / particleValueAt(arrays.lifetime, slot),
    ))
    const scale = lerp(particleValueAt(arrays.startScale, slot), particleValueAt(arrays.endScale, slot), progress)
    this.life.progress = progress
    this.life.halfWidth = particleValueAt(arrays.width, slot) * scale / 2
    this.life.halfHeight = particleValueAt(arrays.height, slot) * scale / 2
  }

  /** Writes the color of the particle in `slot`, the one `life` was read for. */
  protected writeColor(colors: THREE.BufferAttribute, slot: number): void {
    const { arrays } = this.pool
    const { progress } = this.life
    const start = particleValueAt(arrays.startColor, slot)
    const end = particleValueAt(arrays.endColor, slot)
    const light = particleValueAt(arrays.intensity, slot)
    const red = lerp((start >>> 16) & 0xff, (end >>> 16) & 0xff, progress) / 255 * light
    const green = lerp((start >>> 8) & 0xff, (end >>> 8) & 0xff, progress) / 255 * light
    const blue = lerp(start & 0xff, end & 0xff, progress) / 255 * light
    const opacity = lerp(
      particleValueAt(arrays.startAlpha, slot),
      particleValueAt(arrays.endAlpha, slot),
      progress,
    )
    for (let corner = 0; corner < 4; corner += 1) {
      colors.setXYZW(slot * 4 + corner, red, green, blue, opacity)
    }
  }

  /** Writes the live quads' indices from the lowest `sortZ` up or, when their order changes nothing on screen, as they are stored. */
  protected sortIndices(isOrderVisible = true): void {
    const { order } = this.pool.arrays
    for (let slot = 0; slot < this.active; slot += 1) order[slot] = slot
    if (isOrderVisible) order.subarray(0, this.active).sort(this.compareSlots)
    const index = this.mesh.geometry.index
    if (!index) throw new Error('ParticleBatch geometry has no index')
    for (let rank = 0; rank < this.active; rank += 1) {
      const vertex = particleValueAt(order, rank) * 4
      index.setX(rank * 6, vertex)
      index.setX(rank * 6 + 1, vertex + 1)
      index.setX(rank * 6 + 2, vertex + 2)
      index.setX(rank * 6 + 3, vertex)
      index.setX(rank * 6 + 4, vertex + 2)
      index.setX(rank * 6 + 5, vertex + 3)
    }
    index.needsUpdate = true
  }

  /** Takes the texture off the material and gives it back. */
  private dropTexture(): void {
    this.material.map = null
    this.material.needsUpdate = true
    this.hold?.release()
    this.hold = undefined
  }

  /** Which of two slots is drawn first: no two particles share an ordinal, so there is a single order. */
  private readonly compareSlots = (left: number, right: number): number => {
    const { sortZ, renderY, ordinal } = this.pool.arrays
    const leftZ = particleValueAt(sortZ, left)
    const rightZ = particleValueAt(sortZ, right)
    if (leftZ !== rightZ) return leftZ < rightZ ? -1 : 1
    const leftY = particleValueAt(renderY, left)
    const rightY = particleValueAt(renderY, right)
    if (leftY !== rightY) return leftY > rightY ? -1 : 1
    return particleValueAt(ordinal, left) < particleValueAt(ordinal, right) ? -1 : 1
  }
}
