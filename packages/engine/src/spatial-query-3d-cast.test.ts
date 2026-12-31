// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import { Collider } from './components/collider.js'
import { RigidBody } from './components/rigid-body.js'
import type { CastVolume3d, RayHit3d } from './index.js'
import { loadScene } from './scene.js'
import type { SceneEntityJson } from './scene.js'
import type { EntityWith } from './spatial-query.js'
import { ready3dGame, registryOf, use3dTestEnvironment } from './test-game-3d.js'
import { table } from './physics-3d/test-compound-collider.js'
import { modelledFixture, solidOf } from './physics-3d/test-model-collider.js'
import { FLOOR, physicsFixture } from './test-physics-3d.js'
import { defined } from './test-support.js'

// Issue #208: game.query.cast sweeps a box or a sphere through the solid colliders.

use3dTestEnvironment()

class Tagged extends Component {
  static override componentName = 'Tagged'
}

const DOWN = { x: 0, y: -1, z: 0 }

/** A 1 × 0.02 × 1 slab at height `y`, the footprint a navigation probe sweeps down. */
const slab = (x: number, y: number, z: number): CastVolume3d => ({ shape: 'box', center: { x, y, z }, size: { x: 1, y: 0.02, z: 1 } })

function block(name: string, at: [number, number, number], size: [number, number, number] = [1, 1, 1]): SceneEntityJson {
  return { name, position: at, components: [{ type: 'Collider', props: { size } }] }
}

/** The 2 × 0.2 × 2 shelf a test's `where` or `with` picks out by its Tagged component. */
const SHELF: SceneEntityJson = { name: 'Shelf', position: [0, 1, 0], components: [{ type: 'Collider', props: { size: [2, 0.2, 2] } }, { type: 'Tagged' }] }

describe('game.query.cast in a 3D scene (issue #208)', () => {
  it('meets the highest solid under a swept box, with its entity, distance, point and normal', async () => {
    const { game } = await physicsFixture([FLOOR, block('Ledge', [0.8, 0.25, 0], [1, 0.5, 1])])

    const hit = game.query.cast(slab(0, 3.01, 0), DOWN, 5)

    // The slab's footprint reaches x 0.5, over the ledge's west edge at 0.3: the ledge's top (0.5) stops it first.
    expect(hit?.entity.name).toBe('Ledge')
    expect(hit?.collider).toBe(game.find('Ledge')?.get(Collider))
    expect(hit?.distance).toBeCloseTo(2.5, 4)
    expect(hit?.point.y).toBeCloseTo(0.5, 4)
    expect(hit?.normal.y).toBeCloseTo(1, 4)
  })

  it('sweeps a sphere, measuring in world units whatever the length of the direction', async () => {
    const { game } = await physicsFixture([FLOOR])

    const hit = game.query.cast({ shape: 'sphere', center: { x: 0, y: 4, z: 0 }, radius: 0.5 }, { x: 0, y: -10, z: 0 }, 10)

    expect(hit?.entity.name).toBe('Floor')
    expect(hit?.distance).toBeCloseTo(3.5, 4)
  })

  it('meets a collider it starts inside at distance 0', async () => {
    const { game } = await physicsFixture([FLOOR, block('Pillar', [0, 2, 0], [1, 4, 1])])

    const hit = game.query.cast(slab(0, 2, 0), DOWN, 5)

    expect(hit?.entity.name).toBe('Pillar')
    expect(hit?.distance).toBe(0)
  })

  it('passes through sensors and stops short of maxDistance with nothing in reach', async () => {
    const trigger: SceneEntityJson = { name: 'Trigger', position: [0, 1, 0], components: [{ type: 'Collider', props: { sensor: true, size: [3, 1, 3] } }] }
    const { game } = await physicsFixture([FLOOR, trigger])

    expect(game.query.cast(slab(0, 3, 0), DOWN, 5)?.entity.name).toBe('Floor')
    expect(game.query.cast(slab(0, 3, 0), DOWN, 2)).toBeNull()
  })

})

describe('game.query.cast on the shapes that are not a box (issue #466)', () => {
  const size: [number, number, number] = [2, 2, 2]

  it.each(['cylinder', 'mesh', 'hull'] as const)('a sweep from outside meets a %s where it meets a box', async (shape) => {
    const box = await modelledFixture([solidOf('box', { name: 'Solid', position: [0, 1, 0], size })])
    const other = await modelledFixture([solidOf(shape, { name: 'Solid', position: [0, 1, 0], size })])
    const ball: CastVolume3d = { shape: 'sphere', center: { x: -6, y: 1, z: 0 }, radius: 0.5 }

    for (const [volume, direction] of [[slab(0.2, 4, 0.1), DOWN], [ball, { x: 1, y: 0, z: 0 }]] as const) {
      const expected = defined(box.game.query.cast(volume, direction, 20))
      const hit = defined(other.game.query.cast(volume, direction, 20))
      expect(hit.distance).toBeCloseTo(expected.distance, 3)
      for (const axis of ['x', 'y', 'z'] as const) expect(hit.normal[axis]).toBeCloseTo(expected.normal[axis], 3)
    }
    expect(other.game.query.cast(slab(4, 4, 0), DOWN, 20)).toBeNull()
  })
})

describe('game.query.cast on an entity of several shapes (issue #472)', () => {
  it('meets the nearest of its shapes, an extra one too, and is past them all when `where` turns it down', async () => {
    const { game } = await physicsFixture([FLOOR, table('Table')])
    const ball: CastVolume3d = { shape: 'sphere', center: { x: -5, y: 0.4, z: 0.9 }, radius: 0.1 }
    const asked: string[] = []

    const onTop = game.query.cast(slab(0.5, 4, 0.5), DOWN, 6)
    expect([onTop?.entity.name, onTop?.distance]).toEqual(['Table', expect.closeTo(4 - 0.01 - 1.1, 3)])
    const leg = game.query.cast(ball, { x: 1, y: 0, z: 0 }, 10)
    expect([leg?.entity.name, leg?.distance]).toEqual(['Table', expect.closeTo(4 - 0.1, 3)])
    const past = game.query.cast(slab(0.5, 4, 0.5), DOWN, 6, { where: (entity) => asked.push(entity.name) > 0 && entity.name !== 'Table' })
    expect(past?.entity.name).toBe('Floor')
    expect(asked).toEqual(['Table', 'Floor'])
  })
})

describe('game.query.cast filters (issue #208)', () => {
  it('reads only the fixed level with `without: [RigidBody]`, and skips what `where` turns down', async () => {
    const crate: SceneEntityJson = {
      name: 'Crate',
      position: [0, 2, 0],
      components: [{ type: 'Collider' }, { type: 'RigidBody', props: { type: 'dynamic', gravityScale: 0 } }],
    }
    const { game } = await physicsFixture([FLOOR, SHELF, crate], { components: { Tagged } })

    expect(game.query.cast(slab(0, 4, 0), DOWN, 6)?.entity.name).toBe('Crate')
    expect(game.query.cast(slab(0, 4, 0), DOWN, 6, { without: [RigidBody] })?.entity.name).toBe('Shelf')
    const past = game.query.cast(slab(0, 4, 0), DOWN, 6, { without: [RigidBody], where: (entity) => !entity.has(Tagged) })
    expect(past?.entity.name).toBe('Floor')
    expect(past?.distance).toBeCloseTo(3.99, 4)
  })

  it('narrows the entity type through `with` and a guard', async () => {
    const { game } = await physicsFixture([FLOOR, SHELF], { components: { Tagged } })

    const tagged = game.query.cast(slab(0, 4, 0), DOWN, 6, { with: [Tagged] as const })
    const tag: Tagged | undefined = tagged?.entity.get(Tagged)
    const guarded: RayHit3d<EntityWith<readonly [typeof Tagged]>> | null = game.query.cast(slab(0, 4, 0), DOWN, 6, {
      where: (entity): entity is EntityWith<readonly [typeof Tagged]> => entity.has(Tagged),
    })

    expect(tag).toBeInstanceOf(Tagged)
    expect(guarded?.entity.name).toBe('Shelf')
  })

})

describe('game.query.cast outside a ready 3D scene (issue #208)', () => {
  it('answers null for a volume, direction or distance it cannot sweep', async () => {
    const { game } = await physicsFixture([FLOOR])
    const bad: unknown = { shape: 'box', center: { x: 0, y: 2, z: 0 }, size: { x: 0, y: 1, z: 1 } }

    expect(game.query.cast(bad as CastVolume3d, DOWN, 5)).toBeNull()
    expect(game.query.cast(slab(0, 2, 0), { x: 0, y: 0, z: 0 }, 5)).toBeNull()
    expect(game.query.cast(slab(0, 2, 0), DOWN, -1)).toBeNull()
    expect(game.query.cast(slab(0, 2, 0), DOWN, Number.POSITIVE_INFINITY)).toBeNull()
  })

  it('throws in a 2D scene, naming the space', async () => {
    const { game } = await ready3dGame()
    loadScene(game, { waicaScene: 3, entities: [] }, registryOf({}))

    expect(() => game.query.cast(slab(0, 2, 0), DOWN, 5)).toThrow(/game\.query\.cast: the 3D form needs a 3d scene, and the live scene is 2d/)
  })

  it('answers null while the physics module loads', async () => {
    const { game } = await physicsFixture([FLOOR], { settle: false, game: { physics: () => new Promise(() => {}) } })

    expect(defined(game.find('Floor')).has(Collider)).toBe(true)
    expect(game.query.cast(slab(0, 2, 0), DOWN, 5)).toBeNull()
  })
})
