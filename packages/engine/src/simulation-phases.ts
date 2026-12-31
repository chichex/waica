import { dispatchCollisions as dispatchHitboxCollisions } from './collision-dispatch.js'
import { Animator } from './components/animator.js'
import type { EntityUpdateSchedules } from './entity-update-schedules.js'
import { SIMULATION_STEP } from './fixed-step.js'
import type { Game } from './game.js'
import { dispatchBodyContacts } from './physics-3d/body-contacts.js'
import { dispatchSensorCollisions } from './physics-3d/sensor-dispatch.js'
import type { SceneRegistry } from './scene.js'
import { resolveTransforms } from './transform-resolve.js'

/**
 * After every component's `onUpdate`, places the children where their parents' updates
 * left them (ADR 0050), applies body-backed root travel and adds root turns to their facing, runs the
 * 3D physics step (one `world.step()` of the live scene's Rapier world, a no-op in a 2D
 * scene or while the module loads), places the children again, and dispatches solid
 * contacts, 2D Hitbox triggers, and 3D sensor triggers. Kept out of
 * `game.ts`, which is at the file-size tier.
 */
export function runSimulationPhases(game: Game): void {
  resolveTransforms(game, true)
  if (applyPendingRootMotion(game)) resolveTransforms(game, true)
  const world = game.physics.step()
  if (world) {
    resolveTransforms(game, true)
    dispatchBodyContacts(game, world)
  }
  dispatchHitboxCollisions(game)
  if (world && game.physics.world === world) dispatchSensorCollisions(game, world)
}

function applyPendingRootMotion(game: Game): boolean {
  if (game.space !== '3d') return false
  let turned = false
  for (const entity of game.entities) {
    for (const component of entity.components) {
      if (component instanceof Animator && component.applyPendingRootMotion()) turned = true
    }
  }
  // Children, including attached sensors, must see the new facing before physics.
  return turned
}

interface StepTail {
  components?: SceneRegistry['components']
  finish: () => void
}

/** Component and host updates share one Route search budget without changing their order. */
export function runSimulationStep(game: Game, schedules: EntityUpdateSchedules, { components, finish }: StepTail): void {
  if (game.physics.world) game.physics.routes.begin()
  try {
    for (const entity of [...game.entities]) {
      for (const component of schedules.of(entity, components) ?? []) component.onUpdate?.(SIMULATION_STEP)
    }
    runSimulationPhases(game)
    finish()
    const world = game.physics.world
    if (world) game.physics.routes.resolve(world, game.entities)
  } finally {
    game.physics.routes.end()
  }
}
