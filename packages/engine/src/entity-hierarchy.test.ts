// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import { applyTransformJson, authoredTransform } from './entity-transform.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { loadScene, type SceneEntityJson, type SceneRegistry } from './scene.js'
import { makeGame, renderFrame, stepFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #299, ADR 0050: an entity hangs from another; its position stays its
// world one, resolved from its parent's and its local transform.

useSpriteBatchTestEnvironment()

/** Moves its entity by `velocity` every Simulation Step, as a motor or a MovingPlatform would. */
class Drift extends Component {
  static override componentName = 'Drift'
  velocity = { x: 0, y: 0 }
  override onUpdate(dt: number): void {
    this.entity.position.x += this.velocity.x * dt
    this.entity.position.y += this.velocity.y * dt
  }
}

/** Records where its entity stood when it got ready, and when its entity was destroyed. */
class Probe extends Component {
  static override componentName = 'Probe'
  static log: string[] = []
  readyAt: number[] = []
  override onReady(): void {
    this.readyAt = this.entity.position.toArray()
  }
  override onDestroy(): void {
    Probe.log.push(this.entity.name)
  }
}

const REGISTRY: SceneRegistry = { components: { Drift, Probe } }

function gameWith(entities: SceneEntityJson[]): Game {
  const game = makeGame()
  loadScene(game, { waicaScene: 3, entities }, REGISTRY)
  return game
}

const at = (game: Game, name: string): number[] => defined(game.find(name), name).position.toArray().map((value) => Number(value.toFixed(9)))
const entity = (game: Game, name: string): Entity => defined(game.find(name), name)

describe('a scene child (ADR 0050)', () => {
  it('declares its transform in its parent’s frame and reads its world position', () => {
    const game = gameWith([
      { name: 'Shuttle', position: [4, 2] },
      { name: 'Lamp', parent: 'Shuttle', position: [0, 1] },
    ])
    const lamp = entity(game, 'Lamp')
    expect(lamp.parent).toBe(entity(game, 'Shuttle'))
    expect(entity(game, 'Shuttle').children).toEqual([lamp])
    expect(at(game, 'Lamp')).toEqual([4, 3, 0])
    expect(lamp.local?.position.toArray()).toEqual([0, 1, 0])
  })

  it('is attached before its components are added, so they get ready where it hangs', () => {
    const game = gameWith([
      { name: 'Lamp', parent: 'Shuttle', position: [0, 1], components: [{ type: 'Probe' }] },
      { name: 'Shuttle', position: [4, 2] },
    ])
    expect(defined(entity(game, 'Lamp').get(Probe)).readyAt).toEqual([4, 3, 0])
    // Listed after its child, the parent spawned first.
    expect(game.entities.map((e) => e.name)).toEqual(['Shuttle', 'Lamp'])
  })

})

describe('a child follows its parent', () => {
  it('in the same Simulation Step, whatever their order', () => {
    for (const childFirst of [false, true]) {
      const shuttle: SceneEntityJson = { name: 'Shuttle', components: [{ type: 'Drift', props: { velocity: { x: 6, y: 0 } } }] }
      const lamp: SceneEntityJson = { name: 'Lamp', ...(childFirst ? {} : { parent: 'Shuttle' }), position: [0, 1] }
      const game = gameWith(childFirst ? [lamp, shuttle] : [shuttle, lamp])
      // Attached at runtime, the child updates before its parent.
      if (childFirst) entity(game, 'Lamp').attach(entity(game, 'Shuttle'))
      expect(game.entities[0]?.name).toBe(childFirst ? 'Lamp' : 'Shuttle')
      stepFrame(game)
      expect(at(game, 'Lamp')).toEqual([0.1, 1, 0])
      stepFrame(game)
      expect(at(game, 'Lamp')).toEqual([0.2, 1, 0])
    }
  })

  it('turning and scaling with it', () => {
    const game = gameWith([
      { name: 'Arm', position: [1, 1], rotation: [0, 0, 90], scale: [2, 2, 2] },
      { name: 'Hand', parent: 'Arm', position: [1, 0], scale: [0.5, 0.5, 0.5] },
    ])
    expect(at(game, 'Hand')).toEqual([1, 3, 0])
    expect(entity(game, 'Hand').scale.toArray().map((v) => Number(v.toFixed(9)))).toEqual([1, 1, 1])
    expect(entity(game, 'Hand').node.rotation.z).toBeCloseTo(Math.PI / 2, 9)
  })

  it('down a chain: a grandchild follows its parent, which follows its own', () => {
    const game = gameWith([
      { name: 'Ship', components: [{ type: 'Drift', props: { velocity: { x: 0, y: 6 } } }] },
      { name: 'Deck', parent: 'Ship', position: [2, 0] },
      { name: 'Mast', parent: 'Deck', position: [0, 3] },
    ])
    stepFrame(game)
    expect(at(game, 'Mast')).toEqual([2, 3.1, 0])
  })

})

describe('a child that moves on its own', () => {
  it('keeps a move its own script makes, as a change of its local transform, and still rides its parent', () => {
    const game = gameWith([
      { name: 'Shuttle', components: [{ type: 'Drift', props: { velocity: { x: 6, y: 0 } } }] },
      { name: 'Guard', parent: 'Shuttle', position: [0, 1], components: [{ type: 'Drift', props: { velocity: { x: 0, y: 6 } } }] },
    ])
    stepFrame(game)
    expect(at(game, 'Guard')).toEqual([0.1, 1.1, 0])
    expect(defined(entity(game, 'Guard').local).position.toArray().map((v) => Number(v.toFixed(9)))).toEqual([0, 1.1, 0])
  })

  it('lets a script move it through its local transform', () => {
    const game = gameWith([{ name: 'Shuttle', position: [4, 0] }, { name: 'Lamp', parent: 'Shuttle' }])
    defined(entity(game, 'Lamp').local).position.set(0, 2, 0)
    stepFrame(game)
    expect(at(game, 'Lamp')).toEqual([4, 2, 0])
  })

  it('follows a parent moved outside any Simulation Step by the next frame drawn (the editor’s drag)', () => {
    const game = gameWith([{ name: 'Shuttle' }, { name: 'Lamp', parent: 'Shuttle', position: [0, 1] }])
    game.simulate = false
    entity(game, 'Shuttle').position.x = 5
    renderFrame(game)
    expect(at(game, 'Lamp')).toEqual([5, 1, 0])
  })

  it('resolves the same way on every run', () => {
    const run = (): number[][] => {
      const game = gameWith([
        { name: 'Arm', components: [{ type: 'Drift', props: { velocity: { x: 0.7, y: -0.3 } } }], rotation: [0, 0, 30] },
        { name: 'Hand', parent: 'Arm', position: [1.3, 0.2] },
        { name: 'Ring', parent: 'Hand', position: [0.1, 0.1], components: [{ type: 'Drift', props: { velocity: { x: 0.05, y: 0 } } }] },
      ])
      for (let i = 0; i < 120; i += 1) stepFrame(game)
      return game.entities.map((e) => e.position.toArray())
    }
    expect(run()).toEqual(run())
  })
})

describe('attach and detach at runtime', () => {
  it('keeps the entity where it is by default, and places it by its local transform with keep: local', () => {
    const game = gameWith([{ name: 'Shuttle', position: [4, 2] }, { name: 'Crate', position: [5, 2] }, { name: 'Lamp', position: [0, 1] }])
    expect(entity(game, 'Crate').attach(entity(game, 'Shuttle'))).toBe(true)
    expect(at(game, 'Crate')).toEqual([5, 2, 0])
    expect(defined(entity(game, 'Crate').local).position.toArray()).toEqual([1, 0, 0])
    entity(game, 'Lamp').attach(entity(game, 'Shuttle'), { keep: 'local' })
    expect(at(game, 'Lamp')).toEqual([4, 3, 0])
  })

  it('detaches where it stands, a root again', () => {
    const game = gameWith([{ name: 'Shuttle', position: [4, 2] }, { name: 'Lamp', parent: 'Shuttle', position: [0, 1] }])
    const lamp = entity(game, 'Lamp')
    lamp.detach()
    expect(lamp.parent).toBeNull()
    expect(lamp.local).toBeNull()
    expect(entity(game, 'Shuttle').children).toEqual([])
    entity(game, 'Shuttle').position.x = 9
    stepFrame(game)
    expect(at(game, 'Lamp')).toEqual([4, 3, 0])
  })

  it('moves from one parent to another', () => {
    const game = gameWith([{ name: 'A', position: [1, 0] }, { name: 'B', position: [10, 0] }, { name: 'C', parent: 'A', position: [0, 1] }])
    const c = entity(game, 'C')
    c.attach(entity(game, 'B'))
    expect(entity(game, 'A').children).toEqual([])
    expect(entity(game, 'B').children).toEqual([c])
    expect(at(game, 'C')).toEqual([1, 1, 0])
  })

})

describe('attach refuses', () => {
  it('a cycle, a destroyed entity and another Game’s, and says why', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = gameWith([{ name: 'A' }, { name: 'B', parent: 'A' }, { name: 'Gone' }])
    const [a, b, gone] = [entity(game, 'A'), entity(game, 'B'), entity(game, 'Gone')]
    gone.destroy()
    const other = gameWith([{ name: 'Elsewhere' }])
    expect(a.attach(a)).toBe(false)
    expect(a.attach(b)).toBe(false)
    expect(a.attach(gone)).toBe(false)
    expect(gone.attach(a)).toBe(false)
    expect(a.attach(entity(other, 'Elsewhere'))).toBe(false)
    expect(a.parent).toBeNull()
    expect(warn.mock.calls).toEqual([
      ['[waica] cannot attach "A" to "A": the entity would hang from itself'],
      ['[waica] cannot attach "A" to "B": the entity would hang from itself'],
      ['[waica] cannot attach "A" to "Gone": the parent was destroyed'],
      ['[waica] cannot attach "Gone" to "A": it was destroyed'],
      ['[waica] cannot attach "A" to "Elsewhere": the parent belongs to another Game'],
    ])
  })
})

describe('destroying a parent', () => {
  it('destroys its children first, then its own components hear of it', () => {
    Probe.log = []
    const game = gameWith([
      { name: 'Ship', components: [{ type: 'Probe' }] },
      { name: 'Deck', parent: 'Ship', components: [{ type: 'Probe' }] },
      { name: 'Mast', parent: 'Deck', components: [{ type: 'Probe' }] },
      { name: 'Buoy', components: [{ type: 'Probe' }] },
    ])
    entity(game, 'Ship').destroy()
    expect(Probe.log).toEqual(['Mast', 'Deck', 'Ship'])
    expect(game.entities.map((e) => e.name)).toEqual(['Buoy'])
  })

  it('leaves a child detached before it alive', () => {
    const game = gameWith([{ name: 'Enemy', position: [3, 0] }, { name: 'Sword', parent: 'Enemy', position: [1, 0] }])
    const sword = entity(game, 'Sword')
    sword.detach()
    entity(game, 'Enemy').destroy()
    expect(sword.alive).toBe(true)
    expect(at(game, 'Sword')).toEqual([4, 0, 0])
  })

})

describe('destroying a child or a scene', () => {
  it('a destroyed child leaves its parent’s children', () => {
    const game = gameWith([{ name: 'Shuttle' }, { name: 'Coin', parent: 'Shuttle' }, { name: 'Lamp', parent: 'Shuttle' }])
    entity(game, 'Coin').destroy()
    expect(entity(game, 'Shuttle').children.map((e) => e.name)).toEqual(['Lamp'])
  })

  it('a scene swap destroys every child with its scene', () => {
    Probe.log = []
    const game = gameWith([{ name: 'Shuttle', components: [{ type: 'Probe' }] }, { name: 'Lamp', parent: 'Shuttle', components: [{ type: 'Probe' }] }])
    loadScene(game, { waicaScene: 3, entities: [{ name: 'Next' }] }, REGISTRY)
    expect(Probe.log).toEqual(['Lamp', 'Shuttle'])
    expect(game.entities.map((e) => e.name)).toEqual(['Next'])
  })
})

describe('scene nesting that cannot be followed', () => {
  it('spawns an entity whose parent is missing, or on a cycle, as a root and warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = gameWith([
      { name: 'Lamp', parent: 'Nobody', position: [1, 1] },
      { name: 'A', parent: 'B' },
      { name: 'B', parent: 'A' },
    ])
    expect(game.entities.map((e) => [e.name, e.parent?.name ?? null])).toEqual([['Lamp', null], ['A', null], ['B', null]])
    expect(at(game, 'Lamp')).toEqual([1, 1, 0])
    expect(warn).toHaveBeenCalledTimes(3)
  })
})

describe('spawnPrefab with a parent', () => {
  it('hangs the spawn from it, its position in the parent’s frame, before its components get ready', () => {
    const game = makeGame()
    const registry: SceneRegistry = { ...REGISTRY, prefabs: { 'props/lamp': { waicaPrefab: 1, type: 'object', components: [{ type: 'Probe' }] } } }
    loadScene(game, { waicaScene: 3, entities: [{ name: 'Shuttle', position: [4, 2] }] }, registry)
    const lamp = defined(game.spawnPrefab('props/lamp', { parent: entity(game, 'Shuttle'), position: [0, 1] }))
    expect(lamp.parent?.name).toBe('Shuttle')
    expect(defined(lamp.get(Probe)).readyAt).toEqual([4, 3, 0])
  })
})

describe('a child’s rotation', () => {
  it('is its parent’s turned by its own', () => {
    const game = gameWith([{ name: 'Turret', rotation: [0, 0, 45] }, { name: 'Barrel', parent: 'Turret', rotation: [0, 0, 45] }])
    const expected = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2))
    expect(entity(game, 'Barrel').node.quaternion.angleTo(expected)).toBeCloseTo(0, 6)
  })
})

describe('a child’s declared transform', () => {
  it('is applied to its local transform, placing it at once (the inspector’s live edit)', () => {
    const game = gameWith([{ name: 'Shuttle', position: [4, 2] }, { name: 'Lamp', parent: 'Shuttle', position: [0, 1] }])
    applyTransformJson(entity(game, 'Lamp'), { position: [1, 1] })
    expect(at(game, 'Lamp')).toEqual([5, 3, 0])
  })

  it('reads back as its local transform, a root’s as its world one (what the editor writes after a drag)', () => {
    const game = gameWith([
      { name: 'Turret', position: [4, 2], rotation: [0, 0, 90] },
      { name: 'Barrel', parent: 'Turret', position: [1, 0] },
    ])
    const barrel = entity(game, 'Barrel')
    barrel.position.set(4, 4, 0)
    const local = authoredTransform(barrel)
    expect(local.position.map((v) => Number(v.toFixed(9)))).toEqual([2, 0, 0])
    expect(local.rotation.map((v) => Number(v.toFixed(9)) + 0)).toEqual([0, 0, 0])
    expect(local.scale.map((v) => Number(v.toFixed(9)))).toEqual([1, 1, 1])
    expect(authoredTransform(entity(game, 'Turret'))).toEqual({ position: [4, 2, 0], rotation: [0, 0, 90], scale: [1, 1, 1] })
  })
})
