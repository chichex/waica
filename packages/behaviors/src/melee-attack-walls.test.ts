// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// @waica/engine resolves its own nested `three` copy, so the mock has to
// target that exact module, as navigation-grid.test.ts does.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Game, Hitbox, Solid, Tilemap, type Entity } from '@waica/engine'
import { Health } from './health'
import { MeleeAttack } from './melee-attack'

// Issue #413: who a 2D blow hurts, by the attacker's Hitbox mask, and the
// walls that stop it, over the engine's real queries. 3D is
// melee-attack-3d.test.ts.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

type Point = [x: number, y: number]

const games: Game[] = []

/** A real 2D Game, and what places fighters and walls in it. */
function arena() {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas })
  games.push(game)
  const place = (name: string, [x, y]: Point): Entity => {
    const entity = game.spawn(name)
    entity.position.set(x, y, 0)
    return entity
  }
  return {
    place,
    /** Someone with 3 health and a 0.6 wide Hitbox. */
    fighter: (name: string, at: Point, hitbox: Partial<Hitbox> = {}): Entity => {
      const entity = place(name, at)
      entity.add(Hitbox, { width: 0.6, height: 0.6, ...hitbox })
      entity.add(Health, { max: 3 })
      return entity
    },
    wall: (at: Point, solid: Partial<Solid> = {}): Solid => place('Wall', at).add(Solid, { width: 0.2, height: 1, ...solid }),
  }
}

/** The names of those a blow 3 long and 1 wide hurts, striking along `facing`. */
function strike(attacker: Entity, facing: string, blockedByWalls: boolean): string[] {
  const attack = attacker.get(MeleeAttack) ?? attacker.add(MeleeAttack, { range: 3 })
  attack.blockedByWalls = blockedByWalls
  return attack.strike(facing).map((entity) => entity.name)
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  for (const game of games.splice(0)) game.dispose()
  vi.unstubAllGlobals()
})

describe('MeleeAttack in 2D: who it hurts', () => {
  it('hurts only the layers its Hitbox mask names', () => {
    const { fighter } = arena()
    const orc = fighter('Orc', [0, 0], { layer: 'enemy', collidesWith: ['player'] })
    const ally = fighter('Ally', [1, 0], { layer: 'enemy' })
    fighter('Player', [2, 0], { layer: 'player' })

    expect(strike(orc, 'e', false)).toEqual(['Player'])
    expect(ally.get(Health)?.current).toBe(3)
  })

  it("hurts every layer with a '*' mask, and without a Hitbox", () => {
    const { fighter, place } = arena()
    const hero = fighter('Hero', [0, 0], { layer: 'player', collidesWith: ['*'] })
    const turret = place('Turret', [0, 0])
    fighter('Orc', [1, 0], { layer: 'enemy' })
    fighter('Villager', [2, 0], { layer: 'npc' })

    expect(strike(hero, 'e', false)).toEqual(['Orc', 'Villager'])
    expect(strike(turret, 'e', false)).toEqual(['Hero', 'Orc', 'Villager'])
  })
})

describe('MeleeAttack in 2D: a Solid in the way', () => {
  it('strikes through a Solid, unless blockedByWalls', () => {
    const { fighter, wall } = arena()
    const hero = fighter('Hero', [0, 0])
    const orc = fighter('Orc', [2, 0])
    wall([1, 0])

    expect(strike(hero, 'e', false)).toEqual(['Orc'])
    expect(strike(hero, 'e', true)).toEqual([])
    expect(orc.get(Health)?.current).toBe(2)
  })

  it('is not stopped by a Solid behind the target, nor by those of the two bodies', () => {
    const { fighter, wall } = arena()
    const hero = fighter('Hero', [0, 0])
    const orc = fighter('Orc', [2, 0])
    wall([2.5, 0])
    for (const body of [hero, orc]) body.add(Solid, { width: 0.6, height: 0.6 })

    expect(strike(hero, 'e', true)).toEqual(['Orc'])
  })

  it.each([
    ['is stopped by a Solid between two offset bodies', 2, []],
    ['is not stopped by a Solid between the transforms of two offset bodies', 0, ['Orc']],
  ])('%s', (_name, y, struck) => {
    const { fighter, wall } = arena()
    const offset = { offsetX: 0.5, offsetY: 2 }
    const hero = fighter('Hero', [0, 0], offset)
    fighter('Orc', [2, 0], offset)
    wall([1.5, y])

    expect(strike(hero, 'e', true)).toEqual(struck)
  })
})

describe('MeleeAttack in 2D: tiles and One-way Solids in the way', () => {
  it('is stopped by the solid cells of a Tilemap', () => {
    const { fighter, place } = arena()
    const hero = fighter('Hero', [0, 0])
    fighter('Orc', [2, 0])
    // Its one cell spans x 0.5 to 1.5 and y -0.5 to 0.5.
    place('Walls', [0.5, -0.5]).add(Tilemap, { mapWidth: 1, mapHeight: 1, cellSize: 1, cells: [1], solidTiles: [1] })

    expect(strike(hero, 'e', false)).toEqual(['Orc'])
    expect(strike(hero, 'e', true)).toEqual([])
  })

  it('strikes up through a One-way Solid, and is stopped by it coming down', () => {
    const { fighter, wall } = arena()
    const below = fighter('Below', [0, 0])
    const above = fighter('Above', [0, 2])
    wall([0, 1], { width: 3, height: 0.2, oneWay: true })

    expect(strike(below, 'n', true)).toEqual(['Above'])
    expect(strike(above, 's', true)).toEqual([])
  })
})
