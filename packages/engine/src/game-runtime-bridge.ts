import type { Game } from './game.js'
import type { RuntimeBridgeHost } from './runtime-bridge.js'
import { RuntimeInspector } from './runtime-inspection.js'

/** The Runtime Bridge operations only the Game can run: they drive its own frame loop. */
export type GameBridgeLoop = Pick<RuntimeBridgeHost, 'step' | 'resume' | 'pause'>

/**
 * What the Runtime Bridge drives on `game`: stepping and playback through
 * `loop`, and everything else through the Game's public API — Actions, the
 * Pointer, scenes, assets, the Render Backend and the Runtime Snapshot.
 */
export function gameRuntimeBridgeHost(game: Game, loop: GameBridgeLoop): RuntimeBridgeHost {
  const inspector = new RuntimeInspector(game)
  return {
    ...loop,
    injectAction: (action, operation, value) => game.input.injectAction(action, operation, value),
    look: (dx, dy) => game.input.injectLook(dx, dy),
    availableActions: () => game.input.availableActions(),
    heldActions: () => game.input.heldActions(),
    actionValues: () => game.input.actionValues(),
    inspect: (metadata, filters) => inspector.snapshot(metadata, filters),
    click: (x, y) => {
      game.pointer.injectClick(x, y)
    },
    loadScene: (name) => game.loadSceneByName(name),
    availableScenes: () => game.availableScenes,
    assets: () => game.assets.status,
    backend: () => game.backend,
  }
}
