// The indoor room as a Project hands it to a Game (issue #435): its scene and
// the registry that scene loads with. main.ts plays them and the benchmark
// measures them (packages/bench/src/page/indoor-room.ts): one definition of the room.
import { ARCHETYPE } from '@waica/archetype-third-person'
import type { SceneJson, SceneRegistry } from '@waica/engine'

const sceneFiles = import.meta.glob<SceneJson>('./scenes/*.scene.json', { eager: true, import: 'default' })
const mainScene = sceneFiles['./scenes/main.scene.json']
if (!mainScene) throw new Error('indoor-room: src/scenes/main.scene.json is missing')

export const ROOM_SCENE: SceneJson = mainScene

const artFiles = import.meta.glob<string>('./art/*.glb', { eager: true, query: '?url', import: 'default' })
/** A Model's src stores the project path: './art/urn.glb' -> 'src/art/urn.glb'. */
const artUrls: Record<string, string> = Object.fromEntries(
  Object.entries(artFiles).map(([path, url]) => [`src/${path.slice('./'.length)}`, url]),
)

/** The archetype's components, the room's own art and the archetype's `waica:tp-*` pieces. */
export const ROOM_REGISTRY: SceneRegistry = {
  components: ARCHETYPE.registry.components,
  resolveAsset: (uri) => artUrls[uri] ?? ARCHETYPE.registry.resolveAsset?.(uri) ?? uri,
}
