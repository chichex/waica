import type { SceneEntityJson, SceneJson } from '@waica/engine'
import { describe, expect, it } from 'vitest'
import { descendantNames, entityDepths, prefabChildRows, sceneBranches, parentCandidates, setEntityBone, setEntityParent } from './nesting'
import { deleteFolder, removeEntities, removeEntity, renameEntity } from './ops'

// Issue #299, ADR 0050: the scene stays a flat list where a child names its
// parent; the editor indents it, edits the link and keeps what hangs together.

const scene = (entities: SceneJson['entities']): SceneJson => ({ waicaScene: 3, entities })

const SHIP = scene([
  { name: 'Ship', position: [4, 2] },
  { name: 'Deck', parent: 'Ship', position: [0, 1] },
  { name: 'Mast', parent: 'Deck', position: [1, 0] },
  { name: 'Buoy', position: [10, 0] },
])

describe('reading the nesting', () => {
  it('gives each entity its depth, a root 0', () => {
    const depths = entityDepths(SHIP)
    expect(SHIP.entities.map((entity) => depths.get(entity))).toEqual([0, 1, 2, 0])
  })

  it('lists what hangs from an entity, at any depth', () => {
    expect(descendantNames(SHIP, 'Ship')).toEqual(['Deck', 'Mast'])
    expect(descendantNames(SHIP, 'Buoy')).toEqual([])
  })

  it('offers as parents every other entity with a name of its own, except what hangs from it', () => {
    expect(parentCandidates(SHIP, 'Deck')).toEqual(['Ship', 'Buoy'])
    expect(parentCandidates(scene([{ name: 'A' }, { name: 'Coin' }, { name: 'Coin' }]), 'A')).toEqual([])
  })
})

describe('setEntityParent', () => {
  it('hangs an entity where it stands, its position in the parent’s frame, right after the parent’s subtree', () => {
    const next = setEntityParent(SHIP, 'Buoy', 'Deck')
    expect(next.entities.map((entity) => entity.name)).toEqual(['Ship', 'Deck', 'Mast', 'Buoy'])
    expect(next.entities[3]).toEqual({ name: 'Buoy', parent: 'Deck', position: [6, -3] })
  })

  it('makes a child a root where it stands', () => {
    const next = setEntityParent(SHIP, 'Mast', null)
    expect(next.entities[2]).toEqual({ name: 'Mast', position: [5, 3] })
  })

  it('takes the parent’s turn and scale into account, and carries what hangs from the entity along', () => {
    const turned = scene([
      { name: 'Turret', position: [0, 0, 0], rotation: [0, 0, 90], scale: [2, 2, 2] },
      { name: 'Barrel', position: [0, 4, 0] },
      { name: 'Muzzle', parent: 'Barrel', position: [0, 1, 0] },
    ])
    const next = setEntityParent(turned, 'Barrel', 'Turret')
    expect(next.entities.find((entity) => entity.name === 'Barrel')).toEqual({
      name: 'Barrel', parent: 'Turret', position: [2, 0, 0], rotation: [0, 0, -90], scale: [0.5, 0.5, 0.5],
    })
    expect(next.entities.find((entity) => entity.name === 'Muzzle')).toEqual(turned.entities[2])
  })

  it('joins the parent’s folder and drops a bone', () => {
    const next = setEntityParent(scene([{ name: 'Cart', folder: 'props' }, { name: 'Sword', parent: 'Hero', bone: 'hand' }, { name: 'Hero' }]), 'Sword', 'Cart')
    expect(next.entities[1]).toEqual({ name: 'Sword', parent: 'Cart', folder: 'props', position: [0, 0] })
  })

  it('refuses a parent that hangs from the entity, the entity itself and an unknown name', () => {
    expect(setEntityParent(SHIP, 'Ship', 'Mast')).toBe(SHIP)
    expect(setEntityParent(SHIP, 'Ship', 'Ship')).toBe(SHIP)
    expect(setEntityParent(SHIP, 'Ship', 'Nobody')).toBe(SHIP)
    expect(setEntityParent(SHIP, 'Nobody', 'Ship')).toBe(SHIP)
  })
})

// Review of PR #332: a drop on the current parent, and a parent collapsed to scale 0.
describe('setEntityParent at its edges', () => {
  it('changes nothing when the parent asked for is the current one: the bone, folder, transform and order stay', () => {
    const held = scene([{ name: 'Hero', position: [1, 2, 3] }, { name: 'Buoy' }, { name: 'Sword', parent: 'Hero', bone: 'handslot.r', position: [0.1234, 0, 0], rotation: [0, 33.3333, 0] }])
    expect(setEntityParent(held, 'Sword', 'Hero')).toBe(held)
    expect(setEntityParent(held, 'Buoy', null)).toBe(held)
  })

  it('writes finite numbers when the new parent is collapsed to scale 0', () => {
    const collapsed = scene([{ name: 'Cart', position: [2, 0, 0], scale: [0, 1, 1] }, { name: 'Lamp', position: [5, 1, 0] }])
    const lamp = setEntityParent(collapsed, 'Lamp', 'Cart').entities.find((entity) => entity.name === 'Lamp')
    expect(JSON.stringify(lamp)).not.toMatch(/null|NaN/)
    expect(lamp?.parent).toBe('Cart')
  })
})

// Issue #385, ADR 0063: in an isometric scene a mirrored parent's frame
// swaps where its children stand, so the editor keeps an entity where it
// stands the way the engine places it. Logical (-1, 0) from the parent is
// west of it on screen; the swap of (0, -1) is (-1, 0).
describe('setEntityParent in an isometric scene', () => {
  const isometric = (entities: SceneJson['entities']): SceneJson => ({ waicaScene: 3, render: { projection: 'isometric' }, entities })

  it('reads a position under a parent placed mirrored with its logical axes swapped', () => {
    const placed = isometric([{ name: 'Hero', position: [4, 2], scale: [-1, 1, 1] }, { name: 'Crate', position: [3, 2] }])
    expect(setEntityParent(placed, 'Crate', 'Hero').entities[1]).toEqual({ name: 'Crate', parent: 'Hero', position: [0, -1], scale: [-1, 1, 1] })
    // A flat scene negates the logical x instead.
    expect(setEntityParent(scene(placed.entities), 'Crate', 'Hero').entities[1]).toEqual({ name: 'Crate', parent: 'Hero', position: [1, 0], scale: [-1, 1, 1] })
  })

  it('keeps a child of a mirrored parent where the engine places it when it detaches, at any depth', () => {
    const held = isometric([
      { name: 'Hero', position: [4, 2], scale: [-1, 1, 1] },
      { name: 'Arm', parent: 'Hero', position: [1, 0] },
      { name: 'Hand', parent: 'Arm', position: [0.5, 0.25] },
    ])
    expect(setEntityParent(held, 'Arm', null).entities[1]).toEqual({ name: 'Arm', position: [4, 3], scale: [-1, 1, 1] })
    expect(setEntityParent(held, 'Hand', null).entities[2]).toEqual({ name: 'Hand', position: [4.25, 3.5], scale: [-1, 1, 1] })
  })

  it('reads a parent mirrored by its own parent as mirrored', () => {
    const held = isometric([
      { name: 'Hero', position: [4, 2], scale: [-1, 1, 1] },
      { name: 'Arm', parent: 'Hero', position: [1, 0] },
      { name: 'Ring', position: [4, 4] },
    ])
    expect(setEntityParent(held, 'Ring', 'Arm').entities[2]).toEqual({ name: 'Ring', parent: 'Arm', position: [1, 0], scale: [-1, 1, 1] })
  })

  // PR #387's review: a frame mirrors when its in-plane determinant is negative, as the engine reads it.
  it('reads two negative scales as a half turn, no mirror, and a negative y scale as a mirror at every depth', () => {
    const held = isometric([
      { name: 'Wheel', position: [4, 2], scale: [-1, -1, 1] },
      { name: 'Crate', position: [3.5, 2.5] },
      { name: 'Raft', position: [4, 2], scale: [1, -1, 1] },
      { name: 'Oar', parent: 'Raft', position: [1, 0] },
      { name: 'Blade', parent: 'Oar', position: [0.5, 0.25] },
    ])
    const find = (next: SceneJson, name: string): SceneEntityJson | undefined => next.entities.find((entity) => entity.name === name)
    expect(find(setEntityParent(held, 'Crate', 'Wheel'), 'Crate')).toEqual({ name: 'Crate', parent: 'Wheel', position: [0.5, -0.5], rotation: [0, 0, -180] })
    // Where the engine places them under the Raft's mirror across the screen's horizontal axis.
    expect(find(setEntityParent(held, 'Oar', null), 'Oar')).toMatchObject({ position: [4, 1] })
    expect(find(setEntityParent(held, 'Blade', null), 'Blade')).toMatchObject({ position: [3.75, 0.5] })
  })
})

describe('the scene ops a parent touches', () => {
  it('a bone is set on a child and cleared, never on a root', () => {
    const withBone = setEntityBone(SHIP, 'Deck', 'hand.r')
    expect(withBone.entities[1]).toEqual({ name: 'Deck', parent: 'Ship', position: [0, 1], bone: 'hand.r' })
    expect(setEntityBone(withBone, 'Deck', null).entities[1]).toEqual(SHIP.entities[1])
    expect(setEntityBone(SHIP, 'Ship', 'hand').entities[0]).toEqual(SHIP.entities[0])
  })

  it('a rename keeps the children hanging from the renamed entity', () => {
    const next = renameEntity(SHIP, 'Deck', 'Hull')
    expect(next.entities.map((entity) => [entity.name, entity.parent])).toEqual([['Ship', undefined], ['Hull', 'Ship'], ['Mast', 'Hull'], ['Buoy', undefined]])
  })

  it('deleting an entity deletes what hangs from it, as destroying it does, and so does deleting its folder', () => {
    expect(removeEntities(SHIP, ['Deck']).entities.map((entity) => entity.name)).toEqual(['Ship', 'Buoy'])
    const foldered = scene([{ name: 'Cart', folder: 'props' }, { name: 'Crate', parent: 'Cart' }, { name: 'Hero' }])
    expect(deleteFolder({ ...foldered, folders: ['props'] }, 'props')).toEqual({ waicaScene: 3, entities: [{ name: 'Hero' }] })
  })

  it('deleting a folder keeps an entity outside it that shares a member’s name', () => {
    const twins = scene([{ name: 'Coin', folder: 'loot' }, { name: 'Coin', position: [5, 0] }, { name: 'Glint', parent: 'Coin' }])
    expect(deleteFolder({ ...twins, folders: ['loot'] }, 'loot').entities).toEqual([{ name: 'Coin', position: [5, 0] }])
  })

  it('deleting one entity by removeEntity takes what hangs from it too', () => {
    expect(removeEntity(SHIP, 'Ship').entities.map((entity) => entity.name)).toEqual(['Buoy'])
  })
})

describe('sceneBranches', () => {
  it('lists each child under its parent, whatever the file order, indented by depth', () => {
    const shuffled = scene([{ name: 'Mast', parent: 'Deck' }, { name: 'Buoy' }, { name: 'Deck', parent: 'Ship' }, { name: 'Ship' }])
    const branches = sceneBranches(shuffled)(shuffled.entities)
    expect([...branches.values()].map((rows) => rows.map(({ entity, depth }) => `${entity.name}:${depth}`))).toEqual([
      ['Buoy:0'],
      ['Ship:0', 'Deck:1', 'Mast:2'],
    ])
  })

  it('heads a branch with a child whose parent is listed elsewhere, at its own depth', () => {
    const foldered = scene([{ name: 'Ship' }, { name: 'Deck', parent: 'Ship', folder: 'parts' }])
    const folder = foldered.entities.filter((entity) => entity.folder === 'parts')
    expect([...sceneBranches(foldered)(folder).values()].flat().map(({ entity, depth }) => [entity.name, depth])).toEqual([['Deck', 1]])
  })
})

describe('a prefab’s children, as the explorer lists them (issue #362, ADR 0061)', () => {
  it('puts each child under the one it hangs from, a child that names none (or a parent no child is named) under the root', () => {
    const rows = prefabChildRows({
      children: [{ name: 'Blade', parent: 'Sword' }, { name: 'Sword', bone: 'handslot.r' }, { name: 'Gem', parent: 'Blade' }, { name: 'Lost', parent: 'Nobody' }, { name: 'Guard', parent: 'Sword' }],
    })
    expect(rows.map(({ child, depth }) => [child.name, depth])).toEqual([['Sword', 0], ['Blade', 1], ['Gem', 2], ['Guard', 1], ['Lost', 0]])
  })

  it('lists none for a prefab without children, or none at all', () => {
    expect(prefabChildRows({})).toEqual([])
    expect(prefabChildRows(undefined)).toEqual([])
  })
})
