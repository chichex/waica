import type { Game } from './game.js'
import { spriteBatchesOf } from './sprite-batches.js'

/** Unloads the live scene, if there is one, for another to take its place. */
function leaveScene(game: Game): void {
  if (!game.registry) {
    // unloadScene() would otherwise be skipped on a Game's first load
    // (F11), leaving a scene-scoped timer/tween created before it — a boot
    // clock, say — to survive this load and die only at the next one
    // instead, and a time scale to slow this scene down. Do that slice of
    // unloadScene()'s work directly; there is no scene, UI or audio yet for
    // the rest of it to touch (ADR 0017, CA-4).
    game.time.cancelSceneScoped()
    game.time.scale = 1
    return
  }
  const batches = spriteBatchesOf(game)
  batches?.beginReplacement()
  game.surroundings3d.beginReplacement()
  game.unloadScene()
  batches?.endUnloading()
}

/**
 * Puts the scene that `enter` spawns in the place of the live one. What the
 * old one had on the GPU waits for the new one, which may show it too (issues
 * #410 and #488). If either throws, nothing is left to wait for: it is freed
 * before the error goes on.
 */
export function replaceScene(game: Game, enter: () => void): void {
  try {
    leaveScene(game)
    enter()
  } catch (error: unknown) {
    spriteBatchesOf(game)?.abandonReplacement()
    game.surroundings3d.endReplacement()
    throw error
  }
}
