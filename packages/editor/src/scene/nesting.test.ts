import type { SceneJson } from '@waica/engine'
import { describe, expect, it } from 'vitest'
import { descendantNames, entityDepths, nestedBranches, parentCandidates, setEntityBone, setEntityParent } from './nesting'
import { deleteFolder, removeEntities, renameEntity } from './ops'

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
})

describe('nestedBranches', () => {
  it('lists each child under its parent, whatever the file order, indented by depth', () => {
    const shuffled = scene([{ name: 'Mast', parent: 'Deck' }, { name: 'Buoy' }, { name: 'Deck', parent: 'Ship' }, { name: 'Ship' }])
    const branches = nestedBranches(shuffled, shuffled.entities)
    expect([...branches.values()].map((rows) => rows.map(({ entity, depth }) => `${entity.name}:${depth}`))).toEqual([
      ['Buoy:0'],
      ['Ship:0', 'Deck:1', 'Mast:2'],
    ])
  })

  it('heads a branch with a child whose parent is listed elsewhere, at its own depth', () => {
    const foldered = scene([{ name: 'Ship' }, { name: 'Deck', parent: 'Ship', folder: 'parts' }])
    const folder = foldered.entities.filter((entity) => entity.folder === 'parts')
    expect([...nestedBranches(foldered, folder).values()].flat().map(({ entity, depth }) => [entity.name, depth])).toEqual([['Deck', 1]])
  })
})
