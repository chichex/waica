import { Component, Entity, Hitbox, Solid, type Game } from '@waica/engine'
import { describe, expect, it } from 'vitest'
import { resolveChaserAxis } from './chaser-2d-body'
import { meleeArea2d } from './melee-area-2d'

// Issue #378, ADR 0062: what reads a 2D Hitbox's place reads it mirrored
// with its entity, as trigger dispatch and the Spatial Query do.

/** A Clip Target drawn flipped, as a StateMachine leaves a character facing west (ADR 0060). */
class FlippedClips extends Component {
  readonly clipNames: readonly string[] = []
  readonly clipFinished = false
  readonly flipX = true
  play(): void {}
}

function world() {
  const entities: Entity[] = []
  const game = { entities, applyParamOverrides: () => {} } as unknown as Game
  const spawn = (name: string, x: number): Entity => {
    const entity = new Entity(game, name)
    entity.position.set(x, 0, 0)
    entities.push(entity)
    return entity
  }
  return { spawn }
}

describe('meleeArea2d on an attacker that turned (ADR 0062)', () => {
  it('swings from its Hitbox where the Hitbox stands mirrored', () => {
    const { spawn } = world()
    const facingEast = spawn('East', 0)
    facingEast.add(Hitbox, { width: 0.8, height: 0.8, offsetX: 0.5 })
    const facingWest = spawn('West', 0)
    facingWest.add(Hitbox, { width: 0.8, height: 0.8, offsetX: 0.5 })
    facingWest.scale.set(-1, 1, 1)
    const extent = { range: 1, width: 1 }

    expect(meleeArea2d(facingEast, { x: 1, y: 0 }, extent).x).toBe(1)
    // Its Hitbox stands at -0.5 once it faces west, and the blow lands half its range further on.
    expect(meleeArea2d(facingWest, { x: -1, y: 0 }, extent).x).toBe(-1)
  })
})

describe('a 2D Chaser’s body on an entity that turned (ADR 0062)', () => {
  it('meets a wall with its Hitbox where the Hitbox stands mirrored', () => {
    const { spawn } = world()
    spawn('Wall', -3).add(Solid, { width: 1, height: 4 })
    const chaser = spawn('Chaser', 0)
    chaser.add(Hitbox, { width: 0.5, height: 0.5, offsetX: 0.5 })
    chaser.add(FlippedClips)

    chaser.position.x = -5
    expect(resolveChaserAxis(chaser, 'x', 0)).toBe(true)
    // Its box's left edge rests on the wall's right face (-2.5), at x - 0.75 when mirrored.
    expect(chaser.position.x).toBeCloseTo(-1.75, 5)
  })
})
