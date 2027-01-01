import * as THREE from 'three/webgpu'
import { ParticleBatchBase, type ParticleBatchBaseOptions } from './particle-batch-base.js'
import { particleValueAt, type ParticlePoint } from './particle-pool.js'
import { refreshParticleSortBounds } from './particle-sort-bounds.js'
import type { SceneDrain } from './scene-drains.js'

const ORIGIN: ParticlePoint = { x: 0, y: 0, z: 0 }

/**
 * The particles of a 3D emitter: quads that face the camera of each drawn
 * frame. What stands in front hides them, and they write no depth, so they
 * never cut each other: among themselves they are drawn back to front.
 */
export class ParticleBatch3D extends ParticleBatchBase implements SceneDrain {
  // The camera's axes in the world, and of the quad being written its center and half its sides: the same vectors for all of them.
  private readonly right = new THREE.Vector3()
  private readonly up = new THREE.Vector3()
  private readonly backward = new THREE.Vector3()
  private readonly center = new THREE.Vector3()
  private readonly halfAcross = new THREE.Vector3()
  private readonly halfUp = new THREE.Vector3()
  /** Seconds before the last Simulation Step the next `face` shows the particles at. */
  private behind = 0
  /** What the last `face` showed them at, for a turn to another camera of the same frame. */
  private shown = 0

  constructor(options: ParticleBatchBaseOptions) {
    super(options, { axes: 3, depthWrite: false })
  }

  advance(dt: number): void {
    this.pool.advance(dt)
  }

  /** Leaves the particles that follow `owner` in the world, where they are. */
  detach(owner: ParticlePoint): void {
    this.pool.detach(owner)
  }

  advanceDrain(dt: number): boolean {
    this.advance(dt)
    return this.active > 0
  }

  /** Shows the next frame `behind` seconds before the last Simulation Step: `face`, which knows the camera, writes it. */
  syncDrawn(behind: number): void {
    this.behind = behind
  }

  /** Writes every quad for a frame drawn from `camera`, whose world matrix is current; `owner` is where the entity is drawn. */
  face(camera: THREE.Camera, owner: ParticlePoint = ORIGIN): void {
    this.shown = this.behind
    this.behind = 0
    this.turn(camera, owner)
  }

  /** Turns the quads to another camera of the same frame, leaving each particle where the last `face` showed it. */
  turn(camera: THREE.Camera, owner: ParticlePoint = ORIGIN): void {
    this.showActive()
    if (this.active === 0) return
    camera.matrixWorld.extractBasis(this.right, this.up, this.backward)
    const positions = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute
    const colors = this.mesh.geometry.getAttribute('color') as THREE.BufferAttribute
    for (let slot = 0; slot < this.active; slot += 1) {
      this.placeCenter(slot, owner, this.shown)
      this.readLife(slot)
      this.writeCorners(positions, slot)
      this.writeColor(colors, slot)
    }
    refreshParticleSortBounds(this.mesh.geometry, this.active, 0)
    positions.needsUpdate = true
    colors.needsUpdate = true
    // Added light comes out the same in any order.
    this.sortIndices(this.material.blending !== THREE.AdditiveBlending)
  }

  /** The particle's place in the world, and its depth: along the view, not to the camera's point, because the quads are parallel to the screen. */
  private placeCenter(slot: number, owner: ParticlePoint, behind: number): void {
    const { x, y, z, vx, vy, vz, age, local, sortZ } = this.pool.arrays
    // One emitted in the last step has not moved yet: it shows where it came out.
    const since = particleValueAt(age, slot) > 0 ? behind : 0
    this.center.set(
      particleValueAt(x, slot) - particleValueAt(vx, slot) * since,
      particleValueAt(y, slot) - particleValueAt(vy, slot) * since,
      particleValueAt(z, slot) - particleValueAt(vz, slot) * since,
    )
    if (local[slot] === 1) this.center.add(owner)
    // Growing toward the camera, so the farthest quad sorts first.
    sortZ[slot] = this.center.dot(this.backward)
  }

  /** The quad's corners around its center, in the order of its UVs. */
  private writeCorners(positions: THREE.BufferAttribute, slot: number): void {
    const { center, halfAcross: across, halfUp: up } = this
    across.copy(this.right).multiplyScalar(this.life.halfWidth)
    up.copy(this.up).multiplyScalar(this.life.halfHeight)
    const vertex = slot * 4
    positions.setXYZ(vertex, center.x - across.x - up.x, center.y - across.y - up.y, center.z - across.z - up.z)
    positions.setXYZ(vertex + 1, center.x + across.x - up.x, center.y + across.y - up.y, center.z + across.z - up.z)
    positions.setXYZ(vertex + 2, center.x + across.x + up.x, center.y + across.y + up.y, center.z + across.z + up.z)
    positions.setXYZ(vertex + 3, center.x - across.x + up.x, center.y - across.y + up.y, center.z - across.z + up.z)
  }
}
