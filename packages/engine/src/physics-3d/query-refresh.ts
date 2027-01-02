import type { RapierWorld } from './rapier-module.js'

/** One is enough in practice; the rest bound a world that is empty for another reason (every shape disabled). */
const MAX_REFRESH_STEPS = 4
const EVERYWHERE = { x: 1e9, y: 1e9, z: 1e9 }
const ORIGIN = { x: 0, y: 0, z: 0 }

/** Whether the structure queries read holds none of the world's shapes: it is away (see `refreshWorldQueries`). */
function queriesBlind(world: RapierWorld): boolean {
  if (world.colliders.len() === 0) return false
  let blind = true
  world.collidersWithAabbIntersectingAabb(ORIGIN, EVERYWHERE, () => (blind = false))
  return blind
}

/**
 * Makes ray casts, shape queries and the character controller see the bodies
 * created, removed or moved since the last step: Rapier only updates the
 * structure they read inside `step()`, so a body spawned this frame would be
 * invisible (a character would fall through a floor spawned with it). A step
 * of zero seconds updates it and moves nothing.
 *
 * Rapier 0.21 may hand that structure to an optimisation pass inside the
 * step and only take it back in a later one: a step of zero seconds returns
 * before that, and every query finds nothing until then. Another such step
 * takes it back, so step again while the world looks empty.
 *
 * `step` is the world's own, with whatever its contacts are filtered by: a
 * step of zero seconds computes contacts too.
 */
export function refreshWorldQueries(world: RapierWorld, step: () => void): void {
  const timestep = world.timestep
  world.timestep = 0
  step()
  for (let again = 0; again < MAX_REFRESH_STEPS && queriesBlind(world); again++) step()
  world.timestep = timestep
}
