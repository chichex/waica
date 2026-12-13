// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { AnimatedSprite } from './components/animated-sprite.js'
import { Hitbox } from './components/hitbox.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { loadScene, type SceneEntityJson, type SceneRenderJson } from './scene.js'
import { makeGame, REGISTRY, stepFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #385, ADR 0063: in an isometric scene the screen's mirror swaps the
// two logical axes, so a mirrored parent (its Clip Target drawn flipped, or
// a negative x scale) puts a child at its local position swapped, on the
// other side of the screen, while the child's rotation and scale keep the
// screen mirror its art draws with. Logical (0.5, -0.5) is one unit east of
// the parent on screen; its swap, (-0.5, 0.5), is one unit west.

useSpriteBatchTestEnvironment()

const SPRITE = { type: 'AnimatedSprite', props: { clips: { 'walk-e': { frames: [0], fps: 1 } } } }
const HERO: SceneEntityJson = { name: 'Hero', position: [4, 2], components: [SPRITE] }
const SWORD: SceneEntityJson = { name: 'Sword', parent: 'Hero', position: [0.5, -0.5], components: [SPRITE] }

function isometricGame(entities: SceneEntityJson[], render: SceneRenderJson = { projection: 'isometric' }): Game {
  const game = makeGame()
  loadScene(game, { waicaScene: 3, render, entities }, { components: { ...REGISTRY.components, Hitbox } })
  return game
}

const entity = (game: Game, name: string): Entity => defined(game.find(name), name)
const round = (values: readonly number[]): number[] => values.map((value) => Number(value.toFixed(6)) || 0)
/** Its logical world position. */
const at = (game: Game, name: string): number[] => round(entity(game, name).position.toArray())
/** Where it draws on screen from the hero: its node's render position less the hero's. */
const onScreen = (game: Game, name: string): number[] => {
  const { node } = entity(game, name)
  const hero = entity(game, 'Hero').node
  return round([node.position.x - hero.position.x, node.position.y - hero.position.y])
}
const localPosition = (game: Game, name: string): number[] => round(defined(entity(game, name).local).position.toArray())
const flip = (game: Game, name: string, value: boolean): void => defined(entity(game, name).get(AnimatedSprite)).setFlipX(value)
/** Its rotation about z, in degrees. */
const turn = (game: Game, name: string): number => Number(THREE.MathUtils.radToDeg(entity(game, name).node.rotation.z).toFixed(4)) || 0

/** Whether what `name` draws is mirrored on screen: the sign of its sprite quad's world matrix. */
function drawnMirrored(game: Game, name: string): boolean {
  const quad = defined(entity(game, name).node.children[0], `${name}'s quad`)
  quad.updateWorldMatrix(true, false)
  return quad.matrixWorld.determinant() < 0
}

/** Each way a 2D parent turns (ADR 0062): its Clip Target's flip, or a negative x scale. */
const TURNS: Array<[string, (game: Game, mirrored: boolean) => void]> = [
  ['its sprite flips', (game, mirrored) => flip(game, 'Hero', mirrored)],
  ['its x scale is negative', (game, mirrored) => entity(game, 'Hero').scale.set(mirrored ? -1 : 1, 1, 1)],
]

describe.each(TURNS)('a child in an isometric scene, of a parent whose %s (ADR 0063)', (_, mirror) => {
  it('crosses to the other side of the screen and draws mirrored, then comes back', () => {
    const game = isometricGame([HERO, SWORD])
    stepFrame(game)
    expect([at(game, 'Sword'), onScreen(game, 'Sword'), drawnMirrored(game, 'Sword')]).toEqual([[4.5, 1.5, 0], [1, 0], false])
    mirror(game, true)
    stepFrame(game)
    // (-0.5, -0.5), the logical x negated, would draw half a unit above the hero instead (y is up on screen).
    expect([at(game, 'Sword'), onScreen(game, 'Sword'), drawnMirrored(game, 'Sword')]).toEqual([[3.5, 2.5, 0], [-1, 0], true])
    expect(round(entity(game, 'Sword').scale.toArray())).toEqual([-1, 1, 1])
    mirror(game, false)
    stepFrame(game)
    expect([at(game, 'Sword'), onScreen(game, 'Sword'), drawnMirrored(game, 'Sword')]).toEqual([[4.5, 1.5, 0], [1, 0], false])
  })

  it('keeps its local transform, and its rotation keeps the screen’s mirror', () => {
    const game = isometricGame([HERO, { ...SWORD, rotation: [0, 0, 30] }])
    mirror(game, true)
    stepFrame(game)
    expect(localPosition(game, 'Sword')).toEqual([0.5, -0.5, 0])
    // Its art turns about the screen's own axes: a blade raised 30° toward the hero's front stays raised toward its new front.
    expect(turn(game, 'Sword')).toBe(-30)
  })

  it('takes its own children across with it: the whole arm draws mirrored on screen', () => {
    const arm: SceneEntityJson[] = [HERO, { name: 'Arm', parent: 'Hero', position: [1, 0] }, { name: 'Hand', parent: 'Arm', position: [0.5, 0.25] }]
    const game = isometricGame(arm)
    stepFrame(game)
    const facingEast = [onScreen(game, 'Arm'), onScreen(game, 'Hand')]
    mirror(game, true)
    stepFrame(game)
    expect([onScreen(game, 'Arm'), onScreen(game, 'Hand')]).toEqual(facingEast.map(([x = 0, y]) => [0 - x, y]))
    expect([at(game, 'Arm'), at(game, 'Hand')]).toEqual([[4, 3, 0], [4.25, 3.5, 0]])
  })

  it('takes a turned child’s own children across too: each stands at the mirror image of where it stood', () => {
    const arm: SceneEntityJson[] = [HERO, { name: 'Arm', parent: 'Hero', position: [1, 0], rotation: [0, 0, 90] }, { name: 'Hand', parent: 'Arm', position: [1, 0.5] }]
    const game = isometricGame(arm)
    stepFrame(game)
    expect([at(game, 'Arm'), at(game, 'Hand')]).toEqual([[5, 2, 0], [4.5, 3, 0]])
    mirror(game, true)
    stepFrame(game)
    // The swap of each logical offset from the hero: (1, 0) -> (0, 1) and (0.5, 1) -> (1, 0.5).
    expect([at(game, 'Arm'), at(game, 'Hand')]).toEqual([[4, 3, 0], [5, 2.5, 0]])
  })
})

describe('a child of an isometric parent that turns both ways at once', () => {
  it('stays where it was: a flip and a negative x scale cancel', () => {
    const game = isometricGame([HERO, SWORD])
    flip(game, 'Hero', true)
    entity(game, 'Hero').scale.set(-1, 1, 1)
    stepFrame(game)
    expect([at(game, 'Sword'), onScreen(game, 'Sword')]).toEqual([[4.5, 1.5, 0], [1, 0]])
  })
})

describe('reading a child’s local pose back from where it stands, under a mirrored isometric parent', () => {
  it('reads a script’s write in the mirrored frame, swapped, and crosses back with its parent', () => {
    const game = isometricGame([HERO, SWORD])
    flip(game, 'Hero', true)
    stepFrame(game)
    // One unit west of the hero on screen, half a unit down.
    entity(game, 'Sword').position.set(3, 2, 0)
    stepFrame(game)
    expect([localPosition(game, 'Sword'), onScreen(game, 'Sword')]).toEqual([[0, -1, 0], [-1, 0.5]])
    flip(game, 'Hero', false)
    stepFrame(game)
    expect([at(game, 'Sword'), onScreen(game, 'Sword')]).toEqual([[4, 1, 0], [1, 0.5]])
  })

  it('reads a write made in the step its parent turns in the frame from before, so it crosses over with the turn', () => {
    const game = isometricGame([HERO, SWORD])
    flip(game, 'Hero', true)
    entity(game, 'Sword').position.set(5, 2, 0)
    stepFrame(game)
    expect([localPosition(game, 'Sword'), at(game, 'Sword')]).toEqual([[1, 0, 0], [4, 3, 0]])
  })

  it('keeps an entity attached where it stands, its local position swapped', () => {
    const game = isometricGame([{ ...HERO, scale: [-1, 1, 1] }, { name: 'Crate', position: [3, 2] }])
    const crate = entity(game, 'Crate')
    expect(crate.attach(entity(game, 'Hero'))).toBe(true)
    expect([at(game, 'Crate'), localPosition(game, 'Crate')]).toEqual([[3, 2, 0], [0, -1, 0]])
    entity(game, 'Hero').scale.set(1, 1, 1)
    stepFrame(game)
    expect(at(game, 'Crate')).toEqual([4, 1, 0])
  })
})

describe('a child’s body under a mirrored isometric parent (ADR 0062)', () => {
  it('turns to the side of the screen its child crossed to', () => {
    const hitbox = { type: 'Hitbox', props: { width: 0.1, height: 0.1, offsetX: 0.25, offsetY: -0.25 } }
    const game = isometricGame([HERO, { ...SWORD, components: [SPRITE, hitbox] }])
    const struck = (x: number, y: number): string[] => game.query.point(x, y).map(({ name }) => name)
    // One and a half units east of the hero on screen.
    expect(struck(4.75, 1.25)).toEqual(['Sword'])
    flip(game, 'Hero', true)
    stepFrame(game)
    // One and a half units west.
    expect([struck(3.25, 2.75), struck(4.75, 1.25)]).toEqual([['Sword'], []])
  })
})

// PR #387's review: a frame mirrors when it reflects the screen's plane, its
// in-plane determinant negative, whatever three's decomposition reads as its
// x scale. Two negative scales make a half turn, no mirror, and a negative y
// scale mirrors across the screen's horizontal axis at every depth.
describe('what makes an isometric frame mirror its children (ADR 0063)', () => {
  it('reads two negative scales as the half turn they are: the child stands where a 180° rotation puts it', () => {
    const turned = isometricGame([{ ...HERO, rotation: [0, 0, 180] }, SWORD])
    const scaled = isometricGame([{ ...HERO, scale: [-1, -1, 1] }, SWORD])
    const flippedUpsideDown = isometricGame([{ ...HERO, scale: [1, -1, 1] }, SWORD])
    flip(flippedUpsideDown, 'Hero', true)
    for (const game of [turned, scaled, flippedUpsideDown]) stepFrame(game)
    expect([turned, scaled, flippedUpsideDown].map((game) => [at(game, 'Sword'), onScreen(game, 'Sword')])).toEqual([
      [[3.5, 2.5, 0], [-1, 0]],
      [[3.5, 2.5, 0], [-1, 0]],
      [[3.5, 2.5, 0], [-1, 0]],
    ])
  })

  it('mirrors its children across the screen’s horizontal axis under a negative y scale, at every depth', () => {
    const arm: SceneEntityJson[] = [HERO, { name: 'Arm', parent: 'Hero', position: [1, 0] }, { name: 'Hand', parent: 'Arm', position: [0.5, 0.25] }]
    const game = isometricGame(arm)
    stepFrame(game)
    const upright = [onScreen(game, 'Arm'), onScreen(game, 'Hand')]
    entity(game, 'Hero').scale.set(1, -1, 1)
    stepFrame(game)
    expect([onScreen(game, 'Arm'), onScreen(game, 'Hand')]).toEqual(upright.map(([x, y = 0]) => [x, 0 - y]))
    expect([at(game, 'Arm'), at(game, 'Hand')]).toEqual([[4, 1, 0], [3.75, 0.5, 0]])
  })

  it('leaves a 3D scene’s frame as it was: a negative x scale negates the x axis, an isometric projection or not', () => {
    const game = isometricGame(
      [{ ...HERO, position: [4, 2, 0], scale: [-1, 1, 1], components: [] }, { ...SWORD, position: [0.5, -0.5, 0], components: [] }],
      { space: '3d', projection: 'isometric' },
    )
    expect([game.projection, at(game, 'Sword')]).toEqual([null, [3.5, 1.5, 0]])
  })
})
