// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { collisionBody, mirroredLayout, type BodyLayout } from './collision-body.js'
import { AnimatedSprite } from './components/animated-sprite.js'
import { Hitbox } from './components/hitbox.js'
import { Solid } from './components/solid.js'
import { Tilemap } from './components/tilemap.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { loadScene, type SceneComponentJson, type SceneEntityJson } from './scene.js'
import { makeGame, REGISTRY, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #378, ADR 0062, PR #384's review: a body mirrors the way its art
// does, along the screen's x axis. In an isometric scene that mirror swaps
// the two logical axes. A body that a mirror leaves as it is never reads
// its entity's mirror, and a Tilemap's Solids stay on its grid.

useSpriteBatchTestEnvironment()

const SPRITE: SceneComponentJson = { type: 'AnimatedSprite', props: { clips: { 'walk-e': { frames: [0], fps: 1 } } } }
/** A right triangle: its right angle at the bottom right. */
const RAMP: Array<[number, number]> = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]]

function gameWith(entities: SceneEntityJson[], projection?: 'isometric'): Game {
  const game = makeGame()
  loadScene(
    game,
    { waicaScene: 3, ...(projection ? { render: { projection } } : {}), entities },
    { components: { ...REGISTRY.components, Hitbox, Solid, Tilemap } },
  )
  return game
}

const entity = (game: Game, name: string): Entity => defined(game.find(name), name)
const at = (game: Game, x: number, y: number): string[] => game.query.point(x, y).map(({ name }) => name)

describe('a body on a mirrored entity in an isometric scene', () => {
  it('turns to the screen side its art turns to: its logical offsets swap', () => {
    // Logical (0.5, -0.5) is one unit east of the hero on screen.
    const game = gameWith([{ name: 'Hero', components: [SPRITE, { type: 'Hitbox', props: { width: 0.2, height: 0.2, offsetX: 0.5, offsetY: -0.5 } }] }], 'isometric')
    expect(at(game, 0.5, -0.5)).toEqual(['Hero'])
    defined(entity(game, 'Hero').get(AnimatedSprite)).setFlipX(true)
    // One unit west on screen is logical (-0.5, 0.5); (-0.5, -0.5) would be below the hero.
    expect(at(game, -0.5, 0.5)).toEqual(['Hero'])
    expect(at(game, -0.5, -0.5)).toEqual([])
    expect(at(game, 0.5, -0.5)).toEqual([])
  })

  it('swaps its size and each polygon point with its offsets, under a negative x scale too', () => {
    const game = gameWith(
      [{ name: 'Wedge', scale: [-1, 1, 1], components: [{ type: 'Hitbox', props: { shape: 'polygon', width: 1, height: 0.5, offsetX: 0.25, points: RAMP } }] }],
      'isometric',
    )
    expect(collisionBody(defined(entity(game, 'Wedge').get(Hitbox)))).toEqual({
      x: 0,
      y: 0.25,
      width: 0.5,
      height: 1,
      shape: 'polygon',
      points: [[-0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]],
    })
  })
})

describe('a body a mirror leaves as it is', () => {
  const layout = (overrides: Partial<BodyLayout>): BodyLayout => ({ offsetX: 0, offsetY: 0, width: 1, height: 1, shape: 'rectangle', points: RAMP, ...overrides })

  it.each([
    ['a centered rectangle', null, layout({ width: 0.8, height: 0.6, offsetY: 0.3 })],
    ['a centered circle', null, layout({ shape: 'circle', width: 0.5, height: 0.7 })],
    ['an isometric square on the diagonal', 'isometric', layout({ offsetX: 0.4, offsetY: 0.4, width: 0.6, height: 0.6 })],
  ] as const)('%s reads the same mirrored', (_name, projection, body) => {
    expect(mirroredLayout(body, projection)).toEqual(body)
  })

  it('never looks for its entity’s Clip Target, which a box off its origin does', () => {
    const game = gameWith([
      { name: 'Centered', components: [SPRITE, { type: 'Hitbox', props: { width: 0.8, height: 0.6 } }] },
      { name: 'Off', components: [SPRITE, { type: 'Hitbox', props: { width: 0.8, height: 0.6, offsetX: 0.3 } }] },
    ])
    const [centered, off] = ['Centered', 'Off'].map((name) => defined(entity(game, name).get(Hitbox)))
    const looksCentered = vi.spyOn(defined(centered).entity.components, 'find')
    const looksOff = vi.spyOn(defined(off).entity.components, 'find')
    collisionBody(defined(centered))
    collisionBody(defined(off))
    expect(looksCentered).not.toHaveBeenCalled()
    expect(looksOff).toHaveBeenCalled()
  })
})

describe('a Tilemap’s Solids on an entity with a negative x scale', () => {
  it('stay on its grid, in the cells cellAt and cellBounds name', () => {
    const game = gameWith([
      { name: 'Ground', position: [1, 0], scale: [-1, 1, 1], components: [{ type: 'Tilemap', props: { mapWidth: 3, mapHeight: 1, cells: [1, 0, 0], solidTiles: [1] } }] },
    ])
    const tilemap = defined(entity(game, 'Ground').get(Tilemap))
    const [solid] = tilemap.solids()
    const cell = defined(tilemap.cellBounds(0, 0))
    expect([solid?.left, solid?.right, solid?.bottom, solid?.top]).toEqual([cell.left, cell.right, cell.bottom, cell.top])
    expect(tilemap.cellAt(cell.centerX, cell.centerY)).toMatchObject({ column: 0, row: 0 })
  })
})
