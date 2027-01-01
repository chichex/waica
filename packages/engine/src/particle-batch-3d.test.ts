import * as THREE from 'three/webgpu'
import { expect, it } from 'vitest'
import type { ParticleBlend } from './components/particle-emitter-base.js'
import { particleCorner, particlePoints } from './components/test-particle-emitter.js'
import { ParticleBatch } from './particle-batch.js'
import { ParticleBatch3D } from './particle-batch-3d.js'
import type { ParticlePool, ParticleSpawn } from './particle-pool.js'
import { defined, match } from './test-support.js'

const SPAWN: ParticleSpawn = {
  origin: [0, 0, 0],
  positionSpread: [0, 0, 0],
  velocity: [0, 0, 0],
  velocitySpread: [0, 0, 0],
  gravity: [0, 0, 0],
  space: 'world',
  lifetime: 2,
  width: 2,
  height: 4,
  startScale: 1,
  endScale: 1,
  startColor: 0xffffff,
  endColor: 0xffffff,
  startAlpha: 1,
  endAlpha: 1,
}

function batchOf(blend: ParticleBlend = 'normal', capacity = 8): ParticleBatch3D {
  return new ParticleBatch3D({ capacity, seed: 1, blend, batches: undefined })
}

function emitAt(batch: ParticleBatch | ParticleBatch3D, origin: readonly number[], spawn: Partial<ParticleSpawn> = {}): void {
  batch.emit(1, 'recycle-oldest', { ...SPAWN, ...spawn, origin })
}

/** A camera at `position`, looking at the origin. */
function cameraAt(position: readonly [number, number, number]): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera()
  camera.position.set(...position)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  return camera
}

/** The slots in the order the index draws them. */
function drawnSlots(batch: ParticleBatch | ParticleBatch3D): number[] {
  const index = defined(batch.mesh.geometry.index)
  return Array.from({ length: batch.active }, (_, rank) => index.getX(rank * 6) / 4)
}

const poolOf = (batch: ParticleBatch | ParticleBatch3D): ParticlePool => (batch as unknown as { pool: ParticlePool }).pool

/** The slots in the order of the insertion sort the batches had before issue #453, by the same keys. */
function insertionOrder({ active, arrays: { sortZ, renderY, ordinal } }: ParticlePool): number[] {
  const at = (values: Float64Array, slot: number): number => defined(values[slot])
  const before = (left: number, right: number): boolean => {
    if (at(sortZ, left) !== at(sortZ, right)) return at(sortZ, left) < at(sortZ, right)
    if (at(renderY, left) !== at(renderY, right)) return at(renderY, left) > at(renderY, right)
    return at(ordinal, left) < at(ordinal, right)
  }
  const order: number[] = []
  for (let slot = 0; slot < active; slot += 1) {
    let rank = slot
    while (rank > 0 && before(slot, defined(order[rank - 1]))) rank -= 1
    order.splice(rank, 0, slot)
  }
  return order
}

/** Fills `batch` with 400 particles on 21 places, so most of them tie, a third of them dead: the slots no longer follow the order of birth. */
function fillWithTies(batch: ParticleBatch | ParticleBatch3D, advance: (dt: number) => void): void {
  for (let birth = 0; birth < 400; birth += 1) {
    emitAt(batch, [birth % 3, birth * 2 % 7, birth * 5 % 7], { lifetime: birth % 3 === 1 ? 1 : 10 })
  }
  advance(1)
  const births = [...poolOf(batch).arrays.ordinal.subarray(0, batch.active)]
  expect(births).toHaveLength(267)
  expect(births).not.toEqual([...births].sort((a, b) => a - b))
}

const near = (values: readonly number[]): unknown[] => values.map((value) => match.closeTo(value, 4))

it('draws from the farthest particle to the nearest one, and the other way round from the other side', () => {
  const batch = batchOf()
  for (const z of [0, -5, 3]) emitAt(batch, [0, 0, z])

  batch.face(cameraAt([0, 0, 10]))
  expect(drawnSlots(batch)).toEqual([1, 0, 2])
  batch.face(cameraAt([0, 0, -10]))
  expect(drawnSlots(batch)).toEqual([2, 0, 1])
})

it('orders by depth along the view, not by the distance to the camera', () => {
  const batch = batchOf()
  // The one at the side is the farther from the camera's point, and the nearer to its plane.
  emitAt(batch, [20, 0, 1])
  emitAt(batch, [0, 0, 0])

  batch.face(cameraAt([0, 0, 10]))
  expect(drawnSlots(batch)).toEqual([1, 0])
})

it('draws many particles in the order of the insertion sort it had, ties included, from any side (issue #453)', () => {
  const batch = batchOf('normal', 400)
  fillWithTies(batch, (dt) => batch.advance(dt))

  const orders = ([[0, 0, 10], [7, 5, -3]] as const).map((position) => {
    batch.face(cameraAt(position))
    expect(drawnSlots(batch)).toEqual(insertionOrder(poolOf(batch)))
    return drawnSlots(batch)
  })
  expect(orders[0]).not.toEqual(orders[1])
})

it.each([null, 'isometric'] as const)('draws the particles of a 2D batch in that order too, with projection %s (issue #453)', (projection) => {
  const flat = new ParticleBatch({ capacity: 400, seed: 1, blend: 'normal', batches: undefined, layer: 0 })
  fillWithTies(flat, (dt) => flat.advance(dt, { owner: [0, 0], projection }))

  expect(drawnSlots(flat)).toEqual(insertionOrder(poolOf(flat)))
})

it('draws additive particles as they are stored, every live one once, also after a sorted frame', () => {
  const batch = batchOf()
  for (const z of [0, -5, 3]) emitAt(batch, [0, 0, z])
  batch.face(cameraAt([0, 0, 10]))

  batch.setBlend('additive')
  batch.face(cameraAt([0, 0, 10]))
  expect(drawnSlots(batch)).toEqual([0, 1, 2])
})

it.each<readonly [number, number, number]>([[0, 0, 10], [7, 5, -3]])('faces the camera at %j, %j, %j, upright and at its size', (...position) => {
  const batch = batchOf()
  emitAt(batch, [1, 2, 3])
  const camera = cameraAt(position)
  batch.face(camera)

  const [bottomLeft, bottomRight, topRight] = [0, 1, 2].map((index) => particleCorner(batch.mesh, 0, index)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]
  const across = new THREE.Vector3(1, 0, 0).transformDirection(camera.matrixWorld)
  const upward = new THREE.Vector3(0, 1, 0).transformDirection(camera.matrixWorld)
  const gaze = camera.getWorldDirection(new THREE.Vector3())
  const uv = batch.mesh.geometry.getAttribute('uv')
  expect([0, 1, 2].map((index) => [uv.getX(index), uv.getY(index)])).toEqual([[0, 0], [1, 0], [1, 1]])
  expect(bottomRight.clone().sub(bottomLeft).toArray()).toEqual(near(across.multiplyScalar(SPAWN.width).toArray()))
  expect(topRight.clone().sub(bottomRight).toArray()).toEqual(near(upward.multiplyScalar(SPAWN.height).toArray()))
  expect(topRight.sub(bottomLeft).dot(gaze)).toBeCloseTo(0, 4)
  expect(particlePoints(batch.mesh)).toEqual([near([1, 2, 3])])
})

it('turns to another camera of the same frame without moving what face showed, behind the step or not (issue #553)', () => {
  const batch = batchOf()
  emitAt(batch, [0, 0, 0], { velocity: [4, 0, 0] })
  batch.advance(0.5)
  const [front, above] = [cameraAt([0, 0, 10]), cameraAt([0, 10, 1])]

  batch.syncDrawn(0.25)
  batch.face(front)
  expect(particlePoints(batch.mesh)).toEqual([near([1, 0, 0])])
  for (const camera of [above, front]) {
    batch.turn(camera)
    expect(particlePoints(batch.mesh)).toEqual([near([1, 0, 0])])
  }
  // The next frame with no delay of its own, as a redraw while paused, shows the step itself.
  batch.face(front)
  batch.turn(above)
  expect(particlePoints(batch.mesh)).toEqual([near([2, 0, 0])])
})

it('shows the middle of its size, color and alpha at the middle of its life', () => {
  const batch = batchOf()
  emitAt(batch, [0, 0, 0], { endScale: 3, startColor: 0x000000, endAlpha: 0 })
  batch.advance(1)
  batch.face(cameraAt([0, 0, 10]))

  const size = particleCorner(batch.mesh, 0, 2).sub(particleCorner(batch.mesh, 0, 0))
  expect(size.toArray()).toEqual(near([4, 8, 0]))
  const colors = batch.mesh.geometry.getAttribute('color')
  expect([colors.getX(0), colors.getY(0), colors.getZ(0), colors.getW(0)]).toEqual([0.5, 0.5, 0.5, 0.5])
})

it('writes a tint as the 2D batch does', () => {
  const tint: ParticleSpawn = { ...SPAWN, startColor: 0x808080, endColor: 0x204060 }
  const flat = new ParticleBatch({ capacity: 8, seed: 1, blend: 'normal', batches: undefined, layer: 0 })
  flat.emit(1, 'recycle-oldest', tint)
  flat.advance(0.5, { owner: [0, 0], projection: null })
  const batch = batchOf()
  batch.emit(1, 'recycle-oldest', tint)
  batch.advance(0.5)
  batch.face(cameraAt([0, 0, 10]))

  expect(batch.mesh.geometry.getAttribute('color').array).toEqual(flat.mesh.geometry.getAttribute('color').array)
})

it('is an unlit mesh that depth hides and that hides, shades and darkens nothing', () => {
  const batch = batchOf('additive')
  expect(batch.material).toBeInstanceOf(THREE.MeshBasicMaterial)
  expect(batch.material).toMatchObject({ depthTest: true, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending })
  expect(batch.mesh).toMatchObject({ castShadow: false, receiveShadow: false })
  batch.setBlend('normal')
  expect(batch.material.blending).toBe(THREE.NormalBlending)
})

it('marks its material to be built again at a change of blend, so it reaches the picture while the particles stand still', () => {
  const batch = batchOf()
  for (const blend of ['additive', 'normal'] as const) {
    const { version } = batch.material
    batch.setBlend(blend)
    expect(batch.material.version).toBeGreaterThan(version)
  }
})

it('draws nothing without a live particle, and is sorted among other objects by where its particles are', () => {
  const batch = batchOf()
  const camera = cameraAt([0, 0, 10])
  batch.face(camera)
  expect(batch.mesh.visible).toBe(false)

  emitAt(batch, [5, 0, -3])
  batch.face(camera)
  expect(batch.mesh.visible).toBe(true)
  expect(defined(batch.mesh.geometry.boundingSphere).center.toArray()).toEqual(near([5, 0, -3]))

  batch.advance(SPAWN.lifetime)
  batch.face(camera)
  expect(batch.mesh.visible).toBe(false)
})
