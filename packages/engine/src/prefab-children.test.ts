// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { prefabInstanceRoot, resolvePrefabChildren } from './prefab-children.js'
import { loadScene, type PrefabJson, type SceneEntityJson, type SceneRegistry } from './scene.js'
import { makeGame, stepFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #362, ADR 0061: a prefab holds child entities, a flat list like a
// scene's; every instance spawns the whole group, and destroying it takes the
// group along.

useSpriteBatchTestEnvironment()

/** Records its entity's world position when it got ready, its tint, and when it was destroyed. */
class Probe extends Component {
  static override componentName = 'Probe'
  static log: string[] = []
  tint = 'steel'
  readyAt: number[] = []
  override onReady(): void {
    this.readyAt = this.entity.position.toArray()
  }
  override onDestroy(): void {
    Probe.log.push(this.entity.name)
  }
}

/** Moves its entity one unit along x per second. */
class Drift extends Component {
  static override componentName = 'Drift'
  override onUpdate(dt: number): void {
    this.entity.position.x += dt
  }
}

/** A knight holding a sword: an empty grip, with a blade and a guard under it. */
const KNIGHT: PrefabJson = {
  waicaPrefab: 1,
  type: 'character',
  components: [{ type: 'Drift' }],
  children: [
    { name: 'Blade', parent: 'Sword', position: [0, 1, 0], components: [{ type: 'Probe' }] },
    { name: 'Sword', position: [1, 0, 0] },
    { name: 'Guard', parent: 'Sword', position: [0, 0.25, 0], components: [{ type: 'Probe', props: { tint: 'brass' } }] },
  ],
}

const REGISTRY: SceneRegistry = { components: { Drift, Probe }, prefabs: { 'characters/knight': KNIGHT } }

function gameWith(entities: SceneEntityJson[], registry: SceneRegistry = REGISTRY): Game {
  const game = makeGame()
  loadScene(game, { waicaScene: 3, entities }, registry)
  return game
}

const at = (entity: Entity): number[] => entity.position.toArray().map((value) => Number(value.toFixed(9)))
const childNamed = (entity: Entity, name: string): Entity => defined(entity.children.find((child) => child.name === name), name)

describe('an instance of a prefab with children (ADR 0061)', () => {
  it('spawns the whole group: each child hangs from the one it names, or from the root, its transform local', () => {
    const game = gameWith([{ name: 'Knight West', prefab: 'characters/knight', position: [4, 2] }])
    const knight = defined(game.find('Knight West'))
    expect(game.entities.map((entity) => entity.name)).toEqual(['Knight West', 'Sword', 'Blade', 'Guard'])
    const sword = childNamed(knight, 'Sword')
    expect(sword.children.map((child) => child.name)).toEqual(['Blade', 'Guard'])
    expect([at(sword), at(childNamed(sword, 'Blade')), at(childNamed(sword, 'Guard'))]).toEqual([[5, 2, 0], [5, 3, 0], [5, 2.25, 0]])
    expect(childNamed(sword, 'Blade').local?.position.toArray()).toEqual([0, 1, 0])
  })

  it('attaches each child before its components get ready, so they see it where it hangs', () => {
    const game = gameWith([{ name: 'Knight', prefab: 'characters/knight', position: [4, 2] }])
    expect(defined(defined(game.find('Blade')).get(Probe)).readyAt).toEqual([5, 3, 0])
  })

  it('moves the group with its root', () => {
    const game = gameWith([{ name: 'Knight', prefab: 'characters/knight', position: [0, 0] }])
    for (let step = 0; step < 60; step += 1) stepFrame(game)
    expect(at(defined(game.find('Blade')))[0]).toBeCloseTo(2, 6)
  })

  it('spawns a group per instance, each child named as its prefab names it', () => {
    const game = gameWith([
      { name: 'Knight West', prefab: 'characters/knight', position: [0, 0] },
      { name: 'Knight East', prefab: 'characters/knight', position: [10, 0] },
    ])
    const east = defined(game.find('Knight East'))
    expect(game.entities.filter((entity) => entity.name === 'Blade')).toHaveLength(2)
    expect(at(childNamed(childNamed(east, 'Sword'), 'Blade'))).toEqual([11, 1, 0])
  })

})

describe('an instance of a prefab with children in a scene (ADR 0061)', () => {
  it('keeps a scene child of the instance hanging from it beside the prefab’s children', () => {
    const game = gameWith([
      { name: 'Banner', parent: 'Knight', position: [0, 3] },
      { name: 'Knight', prefab: 'characters/knight', position: [4, 2] },
    ])
    expect(defined(game.find('Knight')).children.map((child) => child.name)).toEqual(['Banner', 'Sword'])
    expect(at(defined(game.find('Banner')))).toEqual([4, 5, 0])
  })

  it('spawns the scene’s own entries first, so a name an entry shares with a prefab’s child finds the entry', () => {
    const game = gameWith([
      { name: 'Knight', prefab: 'characters/knight', position: [4, 2] },
      { name: 'Sword', position: [-9, 0], components: [{ type: 'Probe', props: { tint: 'rack' } }] },
    ])
    expect(game.entities.map((entity) => entity.name)).toEqual(['Knight', 'Sword', 'Sword', 'Blade', 'Guard'])
    expect(defined(game.find('Sword')).get(Probe)?.tint).toBe('rack')
    expect(prefabInstanceRoot(defined(game.find('Sword')))).toBeNull()
  })
})

describe('child overrides (ADR 0061)', () => {
  it('reach a child’s props on one instance and leave the others as the prefab has them', () => {
    const game = gameWith([
      { name: 'Knight Gate', prefab: 'characters/knight', childOverrides: { Blade: { Probe: { tint: 'gold' } } } },
      { name: 'Knight West', prefab: 'characters/knight' },
    ])
    const tint = (knight: string, child: string) => {
      const sword = childNamed(defined(game.find(knight)), 'Sword')
      return defined(childNamed(sword, child).get(Probe)).tint
    }
    expect([tint('Knight Gate', 'Blade'), tint('Knight Gate', 'Guard'), tint('Knight West', 'Blade')]).toEqual(['gold', 'brass', 'steel'])
  })

  it('reach the first of a name several children share, as a parent does', () => {
    const twins: PrefabJson = { ...KNIGHT, children: [{ name: 'Gem', components: [{ type: 'Probe' }] }, { name: 'Gem', components: [{ type: 'Probe' }] }] }
    const resolved = resolvePrefabChildren({ prefab: 'objects/twins', childOverrides: { Gem: { Probe: { tint: 'ruby' } } } }, { 'objects/twins': twins })
    expect(resolved.map((child) => child.components?.[0]?.props)).toEqual([{ tint: 'ruby' }, {}])
  })

  it('leave the prefab as it was', () => {
    const before = JSON.stringify(KNIGHT)
    resolvePrefabChildren({ prefab: 'characters/knight', childOverrides: { Blade: { Probe: { tint: 'gold' } } } }, REGISTRY.prefabs)
    expect(JSON.stringify(KNIGHT)).toBe(before)
  })
})

describe('game.spawnPrefab of a prefab with children (ADR 0061)', () => {
  it('spawns the group, and destroying the root despawns it, children first', () => {
    const game = gameWith([])
    const knight = defined(game.spawnPrefab('characters/knight', { position: [2, 0] }))
    expect(game.entities.map((entity) => entity.name)).toEqual(['Knight', 'Sword', 'Blade', 'Guard'])
    Probe.log = []
    knight.destroy()
    expect(Probe.log).toEqual(['Blade', 'Guard'])
    expect(game.entities).toEqual([])
  })

  it('hangs the group from a parent it is given', () => {
    const game = gameWith([{ name: 'Wagon', position: [10, 0] }])
    const knight = defined(game.spawnPrefab('characters/knight', { parent: defined(game.find('Wagon')), position: [0, 1] }))
    expect(at(childNamed(knight, 'Sword'))).toEqual([11, 1, 0])
  })
})

describe('prefabInstanceRoot', () => {
  it('names the instance each prefab child was spawned under, and nothing for any other entity', () => {
    const game = gameWith([{ name: 'Knight', prefab: 'characters/knight' }, { name: 'Lamp', parent: 'Knight' }])
    const knight = defined(game.find('Knight'))
    const roots = Object.fromEntries(game.entities.map((entity) => [entity.name, prefabInstanceRoot(entity)?.name ?? null]))
    expect(roots).toEqual({ Knight: null, Sword: 'Knight', Blade: 'Knight', Guard: 'Knight', Lamp: null })
    expect(prefabInstanceRoot(defined(game.find('Blade')))).toBe(knight)
  })
})

describe('a prefab child whose parent cannot be followed', () => {
  it('hangs from the prefab’s root, with a warning naming the prefab', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken: PrefabJson = {
      waicaPrefab: 1,
      type: 'object',
      components: [],
      children: [
        { name: 'Lost', parent: 'Nobody', position: [1, 0] },
        { name: 'A', parent: 'B' },
        { name: 'B', parent: 'A' },
      ],
    }
    const game = gameWith([{ name: 'Crate', prefab: 'objects/broken', position: [5, 0] }], { ...REGISTRY, prefabs: { 'objects/broken': broken } })
    expect(defined(game.find('Crate')).children.map((child) => child.name)).toEqual(['Lost', 'A', 'B'])
    expect(at(defined(game.find('Lost')))).toEqual([6, 0, 0])
    expect(warn.mock.calls.map((call): unknown => call[0])).toEqual([
      '[waica] Prefab "objects/broken": Child "Lost" hangs from "Nobody", which no child of the prefab is named; it hangs from the prefab\'s root.',
      '[waica] Prefab "objects/broken": Child "A" hangs from itself through A → B → A; it hangs from the prefab\'s root.',
      '[waica] Prefab "objects/broken": Child "B" hangs from itself through A → B → A; it hangs from the prefab\'s root.',
    ])
    warn.mockRestore()
  })

  it('is skipped when it has no name, and a children field that is no list holds none', () => {
    const odd = { waicaPrefab: 1, type: 'object', components: [], children: [{ position: [1, 0] }, { name: 'Kept' }] } as unknown as PrefabJson
    const listless = { waicaPrefab: 1, type: 'object', components: [], children: { name: 'Kept' } } as unknown as PrefabJson
    const game = gameWith([{ name: 'Odd', prefab: 'objects/odd' }, { name: 'Listless', prefab: 'objects/listless' }], { ...REGISTRY, prefabs: { 'objects/odd': odd, 'objects/listless': listless } })
    expect(game.entities.map((entity) => entity.name)).toEqual(['Odd', 'Listless', 'Kept'])
  })
})

describe('a malformed prefab child (review of PR #371)', () => {
  it('is skipped when its name is empty, as validate_project says', () => {
    const blank = { waicaPrefab: 1, type: 'object', components: [], children: [{ name: '', components: [{ type: 'Probe' }] }, { name: 'Kept' }] } satisfies PrefabJson
    const game = gameWith([{ name: 'Blank', prefab: 'objects/blank' }], { ...REGISTRY, prefabs: { 'objects/blank': blank } })
    expect(game.entities.map((entity) => entity.name)).toEqual(['Blank', 'Kept'])
  })

  it('keeps the components it can add, and the scene loads, when some are no components', () => {
    const gem = { waicaPrefab: 1, type: 'object', components: [], children: [{ name: 'Gem', components: [null, 5, { props: {} }, { type: 'Probe', props: 7 }] }] } as unknown as PrefabJson
    const game = gameWith([{ name: 'Ring', prefab: 'objects/ring' }, { name: 'After' }], { ...REGISTRY, prefabs: { 'objects/ring': gem } })
    const probe = defined(defined(game.find('Gem')).get(Probe))
    expect([defined(game.find('Gem')).components.length, probe.tint, game.find('After') !== undefined]).toEqual([1, 'steel', true])
  })

  it('warns once per prefab, however many instances spawn it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken = { waicaPrefab: 1, type: 'object', components: [], children: [{ name: 'Lost', parent: 'Nobody' }] } satisfies PrefabJson
    const game = gameWith([{ name: 'First', prefab: 'objects/broken' }, { name: 'Second', prefab: 'objects/broken' }], { ...REGISTRY, prefabs: { 'objects/broken': broken } })
    game.spawnPrefab('objects/broken')
    game.spawnPrefab('objects/broken')
    expect(game.entities.filter((entity) => entity.name === 'Lost')).toHaveLength(4)
    expect(warn.mock.calls.map((call): unknown => call[0])).toEqual([
      '[waica] Prefab "objects/broken": Child "Lost" hangs from "Nobody", which no child of the prefab is named; it hangs from the prefab\'s root.',
    ])
    warn.mockRestore()
  })
})

describe('a prefab child that names a prefab', () => {
  it('holds its own components alone: a child is no instance of another prefab', () => {
    const nested = { waicaPrefab: 1, type: 'object', components: [], children: [{ name: 'Rider', prefab: 'characters/knight', components: [{ type: 'Probe' }] }] } as unknown as PrefabJson
    const game = gameWith([{ name: 'Horse', prefab: 'objects/horse' }], { ...REGISTRY, prefabs: { ...REGISTRY.prefabs, 'objects/horse': nested } })
    const rider = defined(game.find('Rider'))
    expect([rider.components.length, rider.has(Probe), rider.has(Drift), rider.children.length]).toEqual([1, true, false, 0])
  })
})
