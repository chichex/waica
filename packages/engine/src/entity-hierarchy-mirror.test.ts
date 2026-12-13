// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { installDirectionalAnimation } from './animation/directional.js'
import { Component } from './component.js'
import { AnimatedSprite } from './components/animated-sprite.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { loadScene, type SceneEntityJson } from './scene.js'
import { makeGame, REGISTRY, stepFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #361, ADR 0060: a 2D parent whose drawing is mirrored (its Clip
// Target's flipX, or a negative x scale) mirrors the frame its children hang
// in: their position, rotation and drawing, and their own children's.

useSpriteBatchTestEnvironment()
afterEach(() => installDirectionalAnimation(null))

/** Reports the facing a test sets, as a motor would, for the StateMachine's directional clips. */
class Facing extends Component {
  static override componentName = 'Facing'
  facing = 'e'
  getAnimationFacing(): string {
    return this.facing
  }
}

const SPRITE = { type: 'AnimatedSprite', props: { clips: { 'walk-e': { frames: [0], fps: 1 } } } }

function gameWith(entities: SceneEntityJson[]): Game {
  const game = makeGame()
  loadScene(game, { waicaScene: 3, entities }, { components: { ...REGISTRY.components, Facing } })
  return game
}

const entity = (game: Game, name: string): Entity => defined(game.find(name), name)
const round = (values: readonly number[]): number[] => values.map((value) => Number(value.toFixed(6)) || 0)
const at = (game: Game, name: string): number[] => round(entity(game, name).position.toArray())
const flip = (game: Game, name: string, value: boolean): void => defined(entity(game, name).get(AnimatedSprite)).setFlipX(value)
/** Its rotation about z, in degrees. */
const turn = (game: Game, name: string): number => Number(THREE.MathUtils.radToDeg(entity(game, name).node.rotation.z).toFixed(4)) || 0

/** Whether what `name` draws is mirrored on screen: the sign of its sprite quad's world matrix. */
function drawnMirrored(game: Game, name: string): boolean {
  const quad = defined(entity(game, name).node.children[0], `${name}'s quad`)
  quad.updateWorldMatrix(true, false)
  return quad.matrixWorld.determinant() < 0
}

describe('a 2D child of a parent whose sprite flips (ADR 0060)', () => {
  it('stands on the other side of its parent and draws mirrored, then comes back', () => {
    const game = gameWith([
      { name: 'Hero', position: [5, 0], components: [SPRITE] },
      { name: 'Sword', parent: 'Hero', position: [0.5, 0.2], components: [SPRITE] },
    ])
    expect([at(game, 'Sword'), drawnMirrored(game, 'Sword')]).toEqual([[5.5, 0.2, 0], false])
    flip(game, 'Hero', true)
    stepFrame(game)
    expect([at(game, 'Sword'), drawnMirrored(game, 'Sword')]).toEqual([[4.5, 0.2, 0], true])
    expect(round(entity(game, 'Sword').scale.toArray())).toEqual([-1, 1, 1])
    flip(game, 'Hero', false)
    stepFrame(game)
    expect([at(game, 'Sword'), drawnMirrored(game, 'Sword')]).toEqual([[5.5, 0.2, 0], false])
  })

  it('keeps its local transform: the mirror is its parent’s frame, not its own', () => {
    const game = gameWith([
      { name: 'Hero', position: [5, 0], components: [SPRITE] },
      { name: 'Sword', parent: 'Hero', position: [0.5, 0.2], rotation: [0, 0, 30] },
    ])
    flip(game, 'Hero', true)
    stepFrame(game)
    const local = defined(entity(game, 'Sword').local)
    expect(round([...local.position.toArray(), ...local.scale.toArray()])).toEqual([0.5, 0.2, 0, 1, 1, 1])
    // A blade raised 30° toward the hero's front is raised 30° toward its new front.
    expect(turn(game, 'Sword')).toBe(-30)
  })

  it('draws unmirrored when its own sprite is flipped too: the two mirrors cancel', () => {
    const game = gameWith([
      { name: 'Hero', position: [5, 0], components: [SPRITE] },
      { name: 'Shield', parent: 'Hero', position: [0.5, 0], components: [SPRITE] },
    ])
    flip(game, 'Shield', true)
    stepFrame(game)
    expect(drawnMirrored(game, 'Shield')).toBe(true)
    flip(game, 'Hero', true)
    stepFrame(game)
    expect([at(game, 'Shield'), drawnMirrored(game, 'Shield')]).toEqual([[4.5, 0, 0], false])
  })
})

describe('the mirror down a hierarchy (ADR 0060)', () => {
  it('takes its own children across with it, at every depth', () => {
    const game = gameWith([
      { name: 'Hero', position: [5, 0], components: [SPRITE] },
      { name: 'Arm', parent: 'Hero', position: [1, 0] },
      { name: 'Hand', parent: 'Arm', position: [0.5, 0.25] },
    ])
    flip(game, 'Hero', true)
    stepFrame(game)
    expect([at(game, 'Arm'), at(game, 'Hand')]).toEqual([[4, 0, 0], [3.5, 0.25, 0]])
  })

  it('mirrors its own children when its own sprite flips, across its own origin', () => {
    const game = gameWith([
      { name: 'Hero', position: [5, 0] },
      { name: 'Shield', parent: 'Hero', position: [1, 0], components: [SPRITE] },
      { name: 'Emblem', parent: 'Shield', position: [0.25, 0] },
    ])
    flip(game, 'Shield', true)
    stepFrame(game)
    expect([at(game, 'Shield'), at(game, 'Emblem')]).toEqual([[6, 0, 0], [5.75, 0, 0]])
  })
})

describe('a script’s write to a child of a parent that turns (ADR 0050’s rule)', () => {
  it('moves where a script writes it, in its parent’s mirrored frame', () => {
    const game = gameWith([
      { name: 'Hero', position: [5, 0], components: [SPRITE] },
      { name: 'Sword', parent: 'Hero', position: [0.5, 0] },
    ])
    flip(game, 'Hero', true)
    stepFrame(game)
    entity(game, 'Sword').position.x = 3
    stepFrame(game)
    expect(round(defined(entity(game, 'Sword').local).position.toArray())).toEqual([2, 0, 0])
    flip(game, 'Hero', false)
    stepFrame(game)
    expect(at(game, 'Sword')).toEqual([7, 0, 0])
  })

  it('reads a write made before the turn is placed in the frame its parent had, so it crosses over with the turn', () => {
    const game = gameWith([
      { name: 'Hero', position: [5, 0], components: [SPRITE] },
      { name: 'Sword', parent: 'Hero', position: [0.5, 0] },
    ])
    // Both land before the engine places the child again, as a State Machine's turn and a script in one step.
    flip(game, 'Hero', true)
    entity(game, 'Sword').position.x = 6
    stepFrame(game)
    expect([round(defined(entity(game, 'Sword').local).position.toArray()), at(game, 'Sword')]).toEqual([[1, 0, 0], [4, 0, 0]])
  })
})

describe('what turns a 2D parent (ADR 0060)', () => {
  it('turns in the step its parent’s StateMachine mirrors a directional clip', () => {
    installDirectionalAnimation({ directions: ['e', 'w'], fallbacks: { w: { dir: 'e', flip: true } }, contract: { required: ['walk'], fallbacks: {} } })
    const game = gameWith([
      { name: 'Hero', position: [5, 0], components: [SPRITE, { type: 'Facing' }, { type: 'StateMachine', props: { states: { walk: {} } } }] },
      { name: 'Sword', parent: 'Hero', position: [0.5, 0] },
    ])
    stepFrame(game)
    expect(at(game, 'Sword')).toEqual([5.5, 0, 0])
    defined(entity(game, 'Hero').get(Facing)).facing = 'w'
    stepFrame(game)
    expect(defined(entity(game, 'Hero').get(AnimatedSprite)).flipX).toBe(true)
    expect(at(game, 'Sword')).toEqual([4.5, 0, 0])
  })

  it('mirrors the same way under a parent turned by a negative x scale, as the platformer motor turns', () => {
    const game = gameWith([
      { name: 'Hero', position: [5, 0], components: [SPRITE] },
      { name: 'Sword', parent: 'Hero', position: [0.5, 0.2], components: [SPRITE] },
    ])
    entity(game, 'Hero').scale.set(-1, 1, 1)
    stepFrame(game)
    expect([at(game, 'Sword'), drawnMirrored(game, 'Sword')]).toEqual([[4.5, 0.2, 0], true])
  })
})
