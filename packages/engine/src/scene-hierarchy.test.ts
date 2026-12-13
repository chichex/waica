import { describe, expect, it } from 'vitest'
import { prefabChildHierarchy, sceneHierarchy, sceneSpawnOrder } from './scene-hierarchy.js'

// Issue #299, ADR 0050: a scene's nesting is a flat list of entities whose
// `parent` names another, read the same way by the loader and validate_project.

describe('sceneHierarchy', () => {
  it('finds each parent by name, roots having none', () => {
    const { parents, issues } = sceneHierarchy([{ name: 'Lamp', parent: 'Shuttle' }, { name: 'Shuttle' }, { name: 'Bulb', parent: 'Lamp' }])
    expect(parents).toEqual([1, null, 0])
    expect(issues).toEqual([])
  })

  it('reports a parent no entity is named, and leaves that entity a root', () => {
    const { parents, issues } = sceneHierarchy([{ name: 'Lamp', parent: 'Shutle' }, { name: 'Shuttle' }, { parent: 7 }])
    expect(parents).toEqual([null, null, null])
    expect(issues).toEqual([
      { index: 0, code: 'missing-parent', message: 'Entity "Lamp" hangs from "Shutle", which no entity of the scene is named; it spawns as a root.' },
      { index: 2, code: 'missing-parent', message: 'Entity "entity[2]" hangs from 7, which no entity of the scene is named; it spawns as a root.' },
    ])
  })

  it('reports a parent name several entities share, and takes the first', () => {
    const { parents, issues } = sceneHierarchy([{ name: 'Coin' }, { name: 'Coin' }, { name: 'Glow', parent: 'Coin' }])
    expect(parents).toEqual([null, null, 0])
    expect(issues).toEqual([
      { index: 2, code: 'ambiguous-parent', message: 'Entity "Glow" hangs from "Coin", a name 2 entities share; it hangs from the first.' },
    ])
  })

  it('makes every entity on a cycle a root, each reported, and keeps what hangs from the cycle', () => {
    const { parents, issues } = sceneHierarchy([
      { name: 'Tail', parent: 'A' },
      { name: 'A', parent: 'B' },
      { name: 'B', parent: 'A' },
      { name: 'Self', parent: 'Self' },
    ])
    expect(parents).toEqual([1, null, null, null])
    expect(issues.map(({ index, code }) => [index, code])).toEqual([[1, 'parent-cycle'], [2, 'parent-cycle'], [3, 'parent-cycle']])
    expect(issues[0]?.message).toBe('Entity "A" hangs from itself through A → B → A; it spawns as a root.')
    expect(issues[2]?.message).toBe('Entity "Self" hangs from itself through Self → Self; it spawns as a root.')
  })
})

describe('sceneSpawnOrder', () => {
  it('keeps the scene’s order, except that a parent spawns before its child', () => {
    expect(sceneSpawnOrder([null, null, 1])).toEqual([0, 1, 2])
    expect(sceneSpawnOrder([2, null, 3, null])).toEqual([3, 2, 0, 1])
  })
})

describe('prefabChildHierarchy (ADR 0061)', () => {
  it('reads a prefab’s children as a scene’s entities, a child that names no parent hanging from the root', () => {
    const { parents, issues } = prefabChildHierarchy([{ name: 'Blade', parent: 'Sword' }, { name: 'Sword' }, { name: 'Lost', parent: 'Nobody' }, { name: 'Gem' }, { name: 'Gem' }, { parent: 'Gem' }])
    expect(parents).toEqual([1, null, null, null, null, 3])
    expect(issues).toEqual([
      { index: 2, code: 'missing-parent', message: 'Child "Lost" hangs from "Nobody", which no child of the prefab is named; it hangs from the prefab\'s root.' },
      { index: 5, code: 'ambiguous-parent', message: 'Child "child[5]" hangs from "Gem", a name 2 children share; it hangs from the first.' },
    ])
  })

  it('hangs every child on a cycle from the root', () => {
    const { parents, issues } = prefabChildHierarchy([{ name: 'A', parent: 'B' }, { name: 'B', parent: 'A' }])
    expect(parents).toEqual([null, null])
    expect(issues[0]?.message).toBe('Child "A" hangs from itself through A → B → A; it hangs from the prefab\'s root.')
  })
})
