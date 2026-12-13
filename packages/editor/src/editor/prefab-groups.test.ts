// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A real Game builds a three.js renderer; happy-dom has no GPU, so the mock
// targets the engine's own copy of three (see viewport-scene-swap.test.tsx).
vi.mock(
  new URL('../../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Game, loadScene, type PrefabJson } from '@waica/engine'
import { defined } from '../../../engine/src/test-support'
import { setPrefabChildProp } from './prefab-commands'
import { prefabGroup, selectableEntity } from './prefab-groups'

// Issue #362, ADR 0061: a prefab's children are no scene entries, so the
// editor selects, frames and boxes them through the instance they spawn with.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const KNIGHT: PrefabJson = {
  waicaPrefab: 1,
  type: 'character',
  components: [],
  children: [
    { name: 'Sword', position: [1, 0] },
    { name: 'Blade', parent: 'Sword', position: [0, 1], components: [{ type: 'Tint', props: { color: 'steel' } }] },
  ],
}

function knights(): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas })
  loadScene(game, {
    waicaScene: 3,
    entities: [
      { name: 'Knight West', prefab: 'characters/knight' },
      { name: 'Knight East', prefab: 'characters/knight', position: [8, 0] },
      { name: 'Wall' },
      { name: 'Banner', parent: 'Knight West' },
    ],
  }, { components: {}, prefabs: { 'characters/knight': KNIGHT } })
  return game
}

describe('a prefab instance as the editor selects it', () => {
  it('selects the instance for a click on any of its prefab’s children, and an entry for itself', () => {
    const game = knights()
    const west = defined(game.find('Knight West'))
    const blades = game.entities.filter((entity) => entity.name === 'Blade')
    expect(blades.map((blade) => selectableEntity(blade).name)).toEqual(['Knight West', 'Knight East'])
    expect(selectableEntity(west)).toBe(west)
    expect(selectableEntity(defined(game.find('Wall'))).name).toBe('Wall')
  })

  it('groups an instance with its own children alone, for its box and its framing', () => {
    const game = knights()
    const names = (entity: string): string[] => prefabGroup(defined(game.find(entity))).map((each) => each.name)
    expect(names('Knight East')).toEqual(['Knight East', 'Sword', 'Blade'])
    expect(prefabGroup(defined(game.find('Knight East'))).every((each) => selectableEntity(each).name === 'Knight East')).toBe(true)
    expect(names('Wall')).toEqual(['Wall'])
    // A scene entry hanging from the instance is an entry of its own, selected on its own.
    expect(names('Knight West')).toEqual(['Knight West', 'Sword', 'Blade'])
    defined(game.find('Knight West')).destroy()
    expect(game.entities.filter((entity) => entity.name === 'Blade')).toHaveLength(1)
  })
})

describe('applying a child override to its prefab', () => {
  it('sets the prop on the first child of that name and leaves the rest of the prefab as it is', () => {
    const next = setPrefabChildProp(KNIGHT, { child: 'Blade', componentType: 'Tint', key: 'color' }, 'gold')
    expect(next.children?.[1]?.components).toEqual([{ type: 'Tint', props: { color: 'gold' } }])
    expect(next.children?.[0]).toBe(KNIGHT.children?.[0])
    expect(KNIGHT.children?.[1]?.components?.[0]?.props).toEqual({ color: 'steel' })
  })

  it('changes nothing for a child or a component the prefab does not have', () => {
    expect(setPrefabChildProp(KNIGHT, { child: 'Shield', componentType: 'Tint', key: 'color' }, 'gold')).toBe(KNIGHT)
    expect(setPrefabChildProp(KNIGHT, { child: 'Sword', componentType: 'Tint', key: 'color' }, 'gold').children?.[0]?.components).toEqual([])
  })
})
