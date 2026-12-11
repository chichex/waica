import type { Game, SaveValue } from '@waica/engine'

/**
 * Where a Collectible that stays collected is recorded (issue #300, ADR
 * 0037): `game.saves.data.collected`, one list of entity names per scene
 * name, e.g. `{ "main": ["Coin-1", "Coin-4"] }`. It is session progress like
 * any other `data`, so it is saved, loaded and seen by a scene entered again.
 * Only a scene loaded by name (`game.loadSceneByName`) has one.
 */
export const COLLECTED_KEY = 'collected'

type SaveRecord = { [key: string]: SaveValue }

const isRecord = (value: SaveValue | undefined): value is SaveRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The names recorded in `scene`; anything else a game wrote there is ignored. */
function namesIn(game: Game, scene: string): string[] {
  const record = game.saves.data[COLLECTED_KEY]
  const names = isRecord(record) ? record[scene] : undefined
  return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : []
}

/** Whether the entity named `name` was collected in the live scene, this session or in the Save it loaded. */
export function wasCollected(game: Game, name: string): boolean {
  const scene = game.sceneName
  return scene !== null && namesIn(game, scene).includes(name)
}

/** Records the entity named `name` as collected in the live scene, once. */
export function recordCollected(game: Game, name: string): void {
  const scene = game.sceneName
  if (scene === null) return
  const names = namesIn(game, scene)
  if (names.includes(name)) return
  const record = game.saves.data[COLLECTED_KEY]
  game.saves.data[COLLECTED_KEY] = { ...(isRecord(record) ? record : {}), [scene]: [...names, name] }
}
