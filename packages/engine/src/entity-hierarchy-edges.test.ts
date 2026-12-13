// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Game } from './game.js'
import { loadScene, spawnFromJson, type SceneEntityJson, type SceneRegistry } from './scene.js'
import { makeGame, renderFrame, stepFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #299 (ADR 0050), review of PR #332: what the hierarchy does with
// input it cannot follow and with a parent that collapses to scale 0.

useSpriteBatchTestEnvironment()
afterEach(() => {
  vi.restoreAllMocks()
})

const REGISTRY: SceneRegistry = { components: {} }

function gameWith(entities: SceneEntityJson[]): Game {
  const game = makeGame()
  loadScene(game, { waicaScene: 3, entities }, REGISTRY)
  return game
}

const at = (game: Game, name: string): number[] => defined(game.find(name), name).position.toArray().map((value) => Number(value.toFixed(9)))
const finite = (values: readonly number[]): boolean => values.every((value) => Number.isFinite(value))

describe('a bone the scene names badly', () => {
  it('hangs the child from its parent itself and warns, instead of throwing in loadScene', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    // Scene JSON is external data: a bone may be any JSON value.
    const sword = { name: 'Sword', parent: 'Hero', bone: 5, position: [1, 0] } as unknown as SceneEntityJson
    const game = gameWith([{ name: 'Hero', position: [4, 2] }, sword])
    const live = defined(game.find('Sword'))
    expect([live.parent?.name, live.bone]).toEqual(['Hero', null])
    stepFrame(game)
    expect(live.position.toArray()).toEqual([5, 2, 0])
    expect(warn).toHaveBeenCalledWith('[waica] "Sword" names the bone 5, which is not a node name; it hangs from "Hero" itself')
  })
})

describe('spawnFromJson with a parent it cannot find', () => {
  it('spawns a root and warns, as loadScene does', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = gameWith([])
    const lamp = spawnFromJson(game, { name: 'Lamp', parent: 'Shutle', position: [1, 1] }, REGISTRY)
    expect(lamp.parent).toBeNull()
    expect(warn).toHaveBeenCalledWith('[waica] Entity "Lamp" hangs from "Shutle", which no live entity is named; it spawns as a root.')
  })
})

describe('a parent collapsed to scale 0', () => {
  // three's Matrix4.invert gives the zero matrix for a singular frame, and decompose a unit pose for it: never NaN.
  it('gives a child attached to it a finite local transform', () => {
    const game = gameWith([{ name: 'Cart', position: [2, 0] }, { name: 'Lamp', position: [5, 1] }])
    const cart = defined(game.find('Cart'))
    const lamp = defined(game.find('Lamp'))
    cart.node.scale.set(0, 1, 1)
    lamp.attach(cart)
    const local = defined(lamp.local)
    expect(finite([...local.position.toArray(), ...local.quaternion.toArray(), ...local.scale.toArray()])).toBe(true)
  })

  it('keeps its child finite while collapsed, and puts it back where it hung once it grows again', () => {
    const game = gameWith([{ name: 'Cart', position: [2, 0] }, { name: 'Lamp', parent: 'Cart', position: [0, 3] }])
    const cart = defined(game.find('Cart'))
    const lamp = defined(game.find('Lamp'))
    cart.node.scale.set(0, 0, 1)
    renderFrame(game)
    expect(finite([...lamp.position.toArray(), ...lamp.node.quaternion.toArray()])).toBe(true)
    cart.node.scale.set(1, 1, 1)
    renderFrame(game)
    expect(lamp.position.toArray()).toEqual([2, 3, 0])
    expect(defined(lamp.local).position.toArray()).toEqual([0, 3, 0])
  })
})

describe('a bone that appears after a runtime attach', () => {
  it('keeps the child where it stood when the bone appears, then follows the bone', () => {
    const game = gameWith([{ name: 'Hero', position: [4, 0] }, { name: 'Sword', position: [5, 1] }])
    const hero = defined(game.find('Hero'))
    defined(game.find('Sword')).attach(hero, { bone: 'hand' })
    renderFrame(game)
    expect(at(game, 'Sword')).toEqual([5, 1, 0])
    // As a Model's glTF arrives: the bone shows up under the parent's node, named as three's loader names a node.
    const hand = new THREE.Object3D()
    hand.name = 'hand'
    hand.userData.name = 'hand'
    hand.position.set(0, 2, 0)
    hero.node.add(hand)
    renderFrame(game)
    expect(at(game, 'Sword')).toEqual([5, 1, 0])
    hand.position.set(0, 3, 0)
    renderFrame(game)
    expect(at(game, 'Sword')).toEqual([5, 2, 0])
  })
})
