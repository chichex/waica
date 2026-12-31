import { dispatchCollisions as dispatchHitboxCollisions } from './collision-dispatch.js'
import { Animator } from './components/animator.js'
import type { Game } from './game.js'
import { dispatchBodyContacts } from './physics-3d/body-contacts.js'
import { dispatchSensorCollisions } from './physics-3d/sensor-dispatch.js'
import { resolveTransforms } from './transform-resolve.js'

/**
 * What a Simulation Step does after every component's `onUpdate` (issue #159
 * CA-10), in this order: the children are placed where their parents' updates
 * left them (ADR 0050), body-backed root motion uses their final facing,
 * then the 3D physics step (one `world.step()` of the live
 * scene's Rapier world, a no-op in a 2D scene or while the module loads) and
 * the children placed again where it left their parents, the solid contacts
 * it produced, the 2D Hitbox triggers, and the 3D sensor triggers. Kept out of
 * `game.ts`, which is at the file-size tier.
 */
export function runSimulationPhases(game: Game): void {
  resolveTransforms(game, true)
  applyBodyRootMotion(game)
  const world = game.physics.step()
  if (world) {
    resolveTransforms(game, true)
    dispatchBodyContacts(game, world)
  }
  dispatchHitboxCollisions(game)
  if (world && game.physics.world === world) dispatchSensorCollisions(game, world)
}

function applyBodyRootMotion(game: Game): void {
  if (game.space !== '3d') return
  for (const entity of game.entities) {
    for (const component of entity.components) if (component instanceof Animator) component.applyBodyRootMotion()
  }
}
