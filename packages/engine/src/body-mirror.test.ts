// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type { CollisionBody } from './collision-shape.js'
import { Component } from './component.js'
import { AnimatedSprite } from './components/animated-sprite.js'
import { DynamicBody } from './components/dynamic-body.js'
import { Hitbox } from './components/hitbox.js'
import { Solid } from './components/solid.js'
import type { Entity } from './entity.js'
import { isMirrored } from './entity-mirror.js'
import type { Game } from './game.js'
import { loadScene, type SceneComponentJson, type SceneEntityJson } from './scene.js'
import type { SolidBodyOptions } from './solid-slope.js'
import { makeGame, REGISTRY, stepFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #378, ADR 0062: a 2D body reads its x offset and its polygon in its
// entity's mirror, the one its sprite draws with and its children hang in
// (ADR 0060): a negative world x scale or a Clip Target drawn flipped, not both.

useSpriteBatchTestEnvironment()

/** Records each Hitbox overlap its entity is told about. */
class Struck extends Component {
  static override componentName = 'Struck'
  readonly by: string[] = []
  override onCollide(other: Entity): void {
    this.by.push(other.name)
  }
}

/** A unit-square body that moving Solids carry, the way a platformer motor opts in (ADR 0042). */
class Rider extends Component {
  static override componentName = 'Rider'
  getSolidRider(): SolidBodyOptions {
    return { entity: this.entity, body: (): CollisionBody => ({ x: this.entity.position.x, y: this.entity.position.y, width: 1, height: 1, shape: 'rectangle' }) }
  }
}

const SPRITE: SceneComponentJson = { type: 'AnimatedSprite', props: { clips: { 'walk-e': { frames: [0], fps: 1 } } } }
/** A right triangle: its right angle at the bottom right, so it rises to the right. */
const RAMP = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]]

function gameWith(entities: SceneEntityJson[]): Game {
  const game = makeGame()
  loadScene(game, { waicaScene: 3, entities }, { components: { ...REGISTRY.components, Hitbox, Solid, DynamicBody, Struck, Rider } })
  return game
}

const entity = (game: Game, name: string): Entity => defined(game.find(name), name)
const flip = (game: Game, name: string, value: boolean): void => defined(entity(game, name).get(AnimatedSprite)).setFlipX(value)
const names = (entities: readonly Entity[]): string[] => entities.map(({ name }) => name)
/** Who holds the point, by name. */
const at = (game: Game, x: number, y: number): string[] => names(game.query.point(x, y))

describe('a Hitbox on a 2D entity that turns (ADR 0062)', () => {
  const hero: SceneEntityJson = { name: 'Hero', position: [5, 0], components: [SPRITE, { type: 'Hitbox', props: { width: 0.4, height: 0.4, offsetX: 0.5 } }] }

  it('crosses to the side its sprite faces when its Clip Target draws flipped, and comes back', () => {
    const game = gameWith([hero])
    expect([at(game, 5.5, 0), at(game, 4.5, 0)]).toEqual([['Hero'], []])
    flip(game, 'Hero', true)
    expect([at(game, 5.5, 0), at(game, 4.5, 0)]).toEqual([[], ['Hero']])
    flip(game, 'Hero', false)
    expect([at(game, 5.5, 0), at(game, 4.5, 0)]).toEqual([['Hero'], []])
  })

  it('crosses under a negative x scale, the platformer motor’s turn, and a flip under it cancels it', () => {
    const game = gameWith([hero])
    entity(game, 'Hero').scale.set(-1, 1, 1)
    expect([isMirrored(entity(game, 'Hero')), at(game, 4.5, 0)]).toEqual([true, ['Hero']])
    flip(game, 'Hero', true)
    expect([isMirrored(entity(game, 'Hero')), at(game, 5.5, 0)]).toEqual([false, ['Hero']])
  })

})

describe('what else of a Hitbox mirrors with its entity (ADR 0062)', () => {
  it('mirrors its polygon’s points across its entity’s origin', () => {
    const game = gameWith([{ name: 'Wedge', components: [{ type: 'Hitbox', props: { shape: 'polygon', width: 2, height: 2, points: RAMP } }] }])
    expect([at(game, 0.5, -0.25), at(game, -0.5, -0.25)]).toEqual([['Wedge'], []])
    entity(game, 'Wedge').scale.set(-1, 1, 1)
    expect([at(game, 0.5, -0.25), at(game, -0.5, -0.25)]).toEqual([[], ['Wedge']])
  })

  it('strikes what stands on the side it turned to', () => {
    const game = gameWith([
      { name: 'Hero', position: [5, 0], components: [SPRITE, { type: 'Hitbox', props: { width: 0.5, height: 0.5, offsetX: 0.75 } }] },
      { name: 'Dummy', position: [4.25, 0], components: [{ type: 'Hitbox', props: { width: 0.5, height: 0.5 } }, { type: 'Struck' }] },
    ])
    stepFrame(game)
    const struck = defined(entity(game, 'Dummy').get(Struck))
    expect(struck.by).toEqual([])
    flip(game, 'Hero', true)
    stepFrame(game)
    expect(struck.by).toEqual(['Hero'])
  })

  it('on a child of a flipped parent, crosses with the child’s mirrored frame', () => {
    const game = gameWith([
      { name: 'Hero', position: [5, 0], components: [SPRITE] },
      { name: 'Sword', parent: 'Hero', position: [0.5, 0], components: [{ type: 'Hitbox', props: { width: 0.2, height: 0.2, offsetX: 0.25 } }] },
    ])
    expect(at(game, 5.75, 0)).toEqual(['Sword'])
    flip(game, 'Hero', true)
    stepFrame(game)
    expect([at(game, 5.75, 0), at(game, 4.25, 0)]).toEqual([[], ['Sword']])
  })
})

describe('a Solid on a mirrored 2D entity (ADR 0062)', () => {
  it('mirrors a ramp placed with a negative x scale, so it rises to the left as it is drawn', () => {
    const game = gameWith([
      { name: 'Ramp', components: [{ type: 'Solid', props: { shape: 'polygon', width: 4, height: 2, points: RAMP } }] },
      { name: 'Mirrored', position: [10, 0], scale: [-1, 1, 1], components: [{ type: 'Solid', props: { shape: 'polygon', width: 4, height: 2, points: RAMP } }] },
    ])
    const groundAt = (x: number): number | undefined => game.query.ray(x, 5, 0, -1, 10)?.point.y
    expect([groundAt(1.5), groundAt(-1.5)]).toEqual([0.75, -0.75])
    expect([groundAt(11.5), groundAt(8.5)]).toEqual([-0.75, 0.75])
  })

  it('mirrors its offset, and its bounds with it', () => {
    const game = gameWith([{ name: 'Block', scale: [-1, 1, 1], components: [{ type: 'Solid', props: { width: 1, height: 1, offsetX: 1 } }] }])
    const solid = defined(entity(game, 'Block').get(Solid))
    expect([solid.left, solid.right]).toEqual([-1.5, -0.5])
  })

  it('on a child of a flipped parent, crosses through moveSolid with what stands on it', () => {
    const game = gameWith([
      { name: 'Hero', components: [SPRITE] },
      { name: 'Shield', parent: 'Hero', position: [0.5, 0], components: [{ type: 'Solid', props: { width: 1, height: 0.5, offsetX: 0.5 } }] },
      { name: 'Bird', position: [1, 0.75], components: [{ type: 'Rider' }] },
    ])
    stepFrame(game)
    expect(entity(game, 'Bird').position.x).toBeCloseTo(1, 9)
    flip(game, 'Hero', true)
    stepFrame(game)
    // The box went from x 0.5..1.5 to -1.5..-0.5, and took the bird along the whole way.
    expect(defined(entity(game, 'Shield').get(Solid)).left).toBeCloseTo(-1.5, 9)
    expect(entity(game, 'Bird').position.x).toBeCloseTo(-1, 9)
    expect(entity(game, 'Bird').position.y).toBeCloseTo(0.75, 9)
  })
})

describe('a DynamicBody on a mirrored 2D entity (ADR 0062)', () => {
  it('stops at a wall by the edge of its mirrored box', () => {
    const body = { type: 'DynamicBody', props: { width: 0.5, height: 0.5, offsetX: 0.5, vx: -60 } }
    const game = gameWith([
      { name: 'Wall', position: [-3, 0], components: [{ type: 'Solid', props: { width: 1, height: 4 } }] },
      { name: 'Ahead', position: [0, 0], components: [body] },
      { name: 'Behind', position: [0, 10], components: [body] },
      { name: 'Far wall', position: [-3, 10], components: [{ type: 'Solid', props: { width: 1, height: 4 } }] },
    ])
    entity(game, 'Behind').scale.set(-1, 1, 1)
    for (let step = 0; step < 6; step++) stepFrame(game)
    // Its box's left edge rests on the wall's right face, at -2.5: x + 0.25 unmirrored, x - 0.75 mirrored.
    expect(entity(game, 'Ahead').position.x).toBeCloseTo(-2.75, 5)
    expect(entity(game, 'Behind').position.x).toBeCloseTo(-1.75, 5)
  })

  it('turned into a wall, comes out of it on its next update, as a body spawned inside one does', () => {
    const game = gameWith([
      { name: 'Wall', position: [-1, 0], components: [{ type: 'Solid', props: { width: 1, height: 4 } }] },
      { name: 'Crate', components: [{ type: 'DynamicBody', props: { width: 0.5, height: 0.5, offsetX: 0.5 } }] },
    ])
    stepFrame(game)
    expect(entity(game, 'Crate').position.x).toBe(0)
    // Mirrored, its box spans -0.75..-0.25: a quarter into the wall, whose right face is at -0.5.
    entity(game, 'Crate').scale.set(-1, 1, 1)
    stepFrame(game)
    expect(entity(game, 'Crate').position.x).toBeCloseTo(0.25, 5)
  })
})
